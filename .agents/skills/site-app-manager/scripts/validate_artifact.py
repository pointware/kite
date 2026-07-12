#!/usr/bin/env python3
"""Validate a Site App static artifact directory or ZIP using only stdlib."""

from __future__ import annotations

import argparse
import json
import os
import re
import stat
import sys
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Iterable, Iterator


ALLOWED_EXTENSIONS = {
    ".avif", ".css", ".eot", ".gif", ".htm", ".html", ".ico", ".jpeg",
    ".jpg", ".js", ".json", ".map", ".md", ".mjs", ".otf", ".png",
    ".svg", ".ttf", ".txt", ".webmanifest", ".webp", ".woff", ".woff2",
    ".xml",
}
FORBIDDEN_NAMES = {
    ".env", ".env.local", "dockerfile", "package.json", "package-lock.json",
    "pnpm-lock.yaml", "yarn.lock", "requirements.txt", "pyproject.toml",
}
TEXT_EXTENSIONS = {".css", ".htm", ".html", ".js", ".json", ".md", ".mjs", ".svg", ".txt", ".xml"}
EXTERNAL_PATTERNS = {
    ".html": re.compile(
        r"<(?:script|img|iframe|source)\b[^>]*\b(?:src|srcset)\s*=\s*['\"]\s*(?:https?:)?//"
        r"|<link\b[^>]*\bhref\s*=\s*['\"]\s*(?:https?:)?//",
        re.IGNORECASE,
    ),
    ".htm": re.compile(
        r"<(?:script|img|iframe|source)\b[^>]*\b(?:src|srcset)\s*=\s*['\"]\s*(?:https?:)?//"
        r"|<link\b[^>]*\bhref\s*=\s*['\"]\s*(?:https?:)?//",
        re.IGNORECASE,
    ),
    ".css": re.compile(r"(?:@import\s+|url\(\s*['\"]?)\s*(?:https?:)?//", re.IGNORECASE),
    ".js": re.compile(r"(?:fetch\s*\(|import\s*\(|\bfrom\s*)\s*['\"](?:https?:)?//", re.IGNORECASE),
    ".mjs": re.compile(r"(?:fetch\s*\(|import\s*\(|\bfrom\s*)\s*['\"](?:https?:)?//", re.IGNORECASE),
}


@dataclass
class ArtifactEntry:
    name: str
    size: int
    data: bytes


@dataclass
class ValidationResult:
    source: str
    files: int = 0
    total_bytes: int = 0
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def valid(self) -> bool:
        return not self.errors

    def as_dict(self) -> dict[str, object]:
        return {
            "valid": self.valid,
            "source": self.source,
            "summary": {"files": self.files, "totalBytes": self.total_bytes},
            "errors": self.errors,
            "warnings": self.warnings,
        }


def _validate_name(raw_name: str) -> str | None:
    if "\\" in raw_name:
        return "uses a backslash"
    if raw_name.startswith("/"):
        return "is absolute"
    segments = raw_name.split("/")
    if any(segment in {"", ".", ".."} for segment in segments):
        return "contains an empty, dot, or parent segment"
    normalized = PurePosixPath(raw_name)
    if normalized.is_absolute():
        return "is absolute"
    return None


def _directory_entries(root: Path) -> Iterator[ArtifactEntry]:
    for current_root, dirs, files in os.walk(root, followlinks=False):
        current = Path(current_root)
        for dirname in list(dirs):
            candidate = current / dirname
            if candidate.is_symlink():
                relative = candidate.relative_to(root).as_posix()
                raise ValueError(f"symbolic link is not allowed: {relative}")
        for filename in files:
            candidate = current / filename
            relative = candidate.relative_to(root).as_posix()
            if candidate.is_symlink():
                raise ValueError(f"symbolic link is not allowed: {relative}")
            yield ArtifactEntry(relative, candidate.stat().st_size, candidate.read_bytes())


def _zip_entries(archive: Path) -> Iterator[ArtifactEntry]:
    seen: set[str] = set()
    with zipfile.ZipFile(archive) as handle:
        for info in handle.infolist():
            if info.is_dir():
                continue
            if info.filename in seen:
                raise ValueError(f"duplicate ZIP entry: {info.filename}")
            seen.add(info.filename)
            unix_mode = info.external_attr >> 16
            if unix_mode and stat.S_ISLNK(unix_mode):
                raise ValueError(f"symbolic link is not allowed: {info.filename}")
            yield ArtifactEntry(info.filename, info.file_size, handle.read(info))


def _entries(source: Path) -> Iterable[ArtifactEntry]:
    if source.is_dir():
        return _directory_entries(source)
    if source.is_file() and zipfile.is_zipfile(source):
        return _zip_entries(source)
    raise ValueError("artifact must be a directory or ZIP archive")


def validate_artifact(
    source: Path,
    *,
    max_file_bytes: int = 10 * 1024 * 1024,
    max_total_bytes: int = 8 * 1024 * 1024,
    max_files: int = 500,
) -> ValidationResult:
    result = ValidationResult(str(source))
    names: set[str] = set()

    try:
        for entry in _entries(source):
            result.files += 1
            result.total_bytes += entry.size
            names.add(entry.name)

            name_error = _validate_name(entry.name)
            if name_error:
                result.errors.append(f"{entry.name}: {name_error}")
                continue

            path = PurePosixPath(entry.name)
            suffix = path.suffix.lower()
            if suffix not in ALLOWED_EXTENSIONS:
                result.errors.append(f"{entry.name}: file type is not allowed")
            if path.name.lower() in FORBIDDEN_NAMES or path.name.lower().startswith(".env."):
                result.errors.append(f"{entry.name}: source or configuration file is not allowed")
            if entry.size > max_file_bytes:
                result.errors.append(f"{entry.name}: exceeds maximum file size of {max_file_bytes} bytes")

            if suffix in TEXT_EXTENSIONS:
                try:
                    text = entry.data.decode("utf-8")
                except UnicodeDecodeError:
                    result.errors.append(f"{entry.name}: text file is not valid UTF-8")
                    continue
                pattern = EXTERNAL_PATTERNS.get(suffix)
                if pattern and pattern.search(text):
                    result.errors.append(f"{entry.name}: contains an external runtime dependency")
                if suffix == ".json":
                    try:
                        json.loads(text)
                    except json.JSONDecodeError as error:
                        result.errors.append(f"{entry.name}: invalid JSON at line {error.lineno}, column {error.colno}")
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        result.errors.append(str(error))

    if "index.html" not in names:
        result.errors.append("artifact root must contain index.html")
    if result.files > max_files:
        result.errors.append(f"artifact contains more than {max_files} files")
    if result.total_bytes > max_total_bytes:
        result.errors.append(f"artifact exceeds total size of {max_total_bytes} bytes")
    if result.files == 0:
        result.errors.append("artifact contains no files")
    return result


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Validate a Site App static artifact directory or ZIP")
    parser.add_argument("artifact", type=Path)
    parser.add_argument("--max-file-bytes", type=int, default=10 * 1024 * 1024)
    parser.add_argument("--max-total-bytes", type=int, default=8 * 1024 * 1024)
    parser.add_argument("--max-files", type=int, default=500)
    return parser


def main() -> int:
    args = _parser().parse_args()
    result = validate_artifact(
        args.artifact,
        max_file_bytes=args.max_file_bytes,
        max_total_bytes=args.max_total_bytes,
        max_files=args.max_files,
    )
    print(json.dumps(result.as_dict(), ensure_ascii=False, indent=2))
    return 0 if result.valid else 1


if __name__ == "__main__":
    sys.exit(main())

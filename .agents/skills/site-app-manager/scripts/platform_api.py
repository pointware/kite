#!/usr/bin/env python3
"""Call the Site App platform API using only the Python standard library."""

from __future__ import annotations

import argparse
import base64
import csv
import json
import mimetypes
import os
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

from validate_artifact import validate_artifact


@dataclass
class Response:
    status: int
    headers: dict[str, str]
    body: bytes


class ApiError(Exception):
    def __init__(
        self,
        status: int | None,
        message: str,
        body: bytes = b"",
        *,
        method: str,
        path: str,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.body = body
        self.method = method
        self.path = path


class Client:
    def __init__(self, base_url: str, token: str | None, timeout: float) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout

    def request(
        self,
        method: str,
        path: str,
        *,
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> Response:
        request_headers = {"Accept": "application/json"}
        if self.token:
            request_headers["Authorization"] = f"Bearer {self.token}"
        request_headers.update(headers or {})
        request = Request(self.base_url + path, data=body, headers=request_headers, method=method)
        try:
            with urlopen(request, timeout=self.timeout) as raw:
                return Response(raw.status, {key.lower(): value for key, value in raw.headers.items()}, raw.read())
        except HTTPError as error:
            error_body = error.read()
            raise ApiError(
                error.code,
                f"platform returned HTTP {error.code}",
                error_body,
                method=method,
                path=path,
            ) from error
        except URLError as error:
            raise ApiError(
                None,
                f"could not reach platform: {error.reason}",
                method=method,
                path=path,
            ) from error

    def json_request(self, method: str, path: str, payload: Any | None = None, headers: dict[str, str] | None = None) -> Response:
        body = None
        request_headers = dict(headers or {})
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            request_headers["Content-Type"] = "application/json"
        return self.request(method, path, body=body, headers=request_headers)


def _resource_path(app_id: str, resource_path: str) -> str:
    _validate_resource_path(resource_path)
    return f"/v1/apps/{quote(app_id, safe='')}/resources/{quote(resource_path, safe='')}"


def _validate_resource_path(value: str) -> None:
    if "\\" in value or value.startswith("/"):
        raise ValueError("resource path must be a relative POSIX path")
    parts = value.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise ValueError("resource path contains an empty, dot, or parent segment")
    if PurePosixPath(value).suffix.lower() not in {".json", ".md"}:
        raise ValueError("resource path must end in .json or .md")


def _read_resource(path: Path, target_path: str) -> tuple[bytes, str]:
    _validate_resource_path(target_path)
    content = path.read_bytes()
    if len(content) > 1024 * 1024:
        raise ValueError("resource exceeds 1 MiB")
    try:
        text = content.decode("utf-8")
    except UnicodeDecodeError as error:
        raise ValueError("resource must be UTF-8") from error
    if target_path.endswith(".json"):
        try:
            json.loads(text)
        except json.JSONDecodeError as error:
            raise ValueError(f"invalid JSON at line {error.lineno}, column {error.colno}") from error
        return content, "application/json"
    return content, "text/markdown; charset=utf-8"


def _artifact_files(source: Path) -> list[dict[str, str]]:
    files: list[tuple[str, bytes]] = []
    if source.is_dir():
        for path in sorted(item for item in source.rglob("*") if item.is_file()):
            files.append((path.relative_to(source).as_posix(), path.read_bytes()))
    elif source.is_file() and zipfile.is_zipfile(source):
        with zipfile.ZipFile(source) as archive:
            for info in archive.infolist():
                if not info.is_dir():
                    files.append((info.filename, archive.read(info)))
    else:
        raise ValueError("artifact must be a directory or ZIP archive")
    return [
        {
            "path": path,
            "contentBase64": base64.b64encode(content).decode("ascii"),
            "contentType": mimetypes.guess_type(path)[0] or "application/octet-stream",
        }
        for path, content in files
    ]


def _read_csv(path: Path) -> str:
    content = path.read_bytes()
    if len(content) > 10 * 1024 * 1024:
        raise ValueError("CSV exceeds 10 MiB")
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError("CSV must be UTF-8 or UTF-8 BOM") from error
    try:
        rows = list(csv.reader(text.splitlines(), strict=True))
    except csv.Error as error:
        raise ValueError(f"invalid CSV: {error}") from error
    if not rows:
        raise ValueError("CSV must contain a header row")
    header = rows[0]
    if not header or len(header) > 100:
        raise ValueError("CSV must contain between 1 and 100 columns")
    if any(not column.strip() for column in header):
        raise ValueError("CSV headers must not be blank")
    if len(set(header)) != len(header):
        raise ValueError("CSV headers must be unique")
    if len(rows) - 1 > 10_000:
        raise ValueError("CSV exceeds 10,000 data rows")
    for line_number, row in enumerate(rows[1:], start=2):
        if len(row) != len(header):
            raise ValueError(f"CSV row {line_number} has {len(row)} columns; expected {len(header)}")
    return text


def _body_value(response: Response) -> Any:
    if not response.body:
        return None
    content_type = response.headers.get("content-type", "").lower()
    if "json" in content_type:
        try:
            return json.loads(response.body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            pass
    return response.body.decode("utf-8", errors="replace")


def _emit(response: Response) -> None:
    result: dict[str, Any] = {"status": response.status, "body": _body_value(response)}
    etag = response.headers.get("etag")
    if etag:
        result["etag"] = etag
    print(json.dumps(result, ensure_ascii=False, indent=2))


def _client(args: argparse.Namespace) -> Client:
    base_url = args.base_url or os.environ.get("SITE_APP_API_BASE_URL")
    if not base_url:
        raise ValueError("set SITE_APP_API_BASE_URL or pass --base-url")
    timeout = args.timeout
    return Client(base_url, os.environ.get("SITE_APP_API_TOKEN"), timeout)


def _execute(args: argparse.Namespace) -> Response:
    client = _client(args)
    app_id = quote(getattr(args, "app_id", ""), safe="")

    if args.command == "create":
        capabilities = {
            "records": {"enabled": "records" in args.capability},
            "resources": {"enabled": "resources" in args.capability},
            "files": {"enabled": "files" in args.capability},
        }
        payload: dict[str, Any] = {"name": args.name, "slug": args.slug, "capabilities": capabilities}
        if args.record_schema:
            payload["recordSchema"] = json.loads(args.record_schema.read_text(encoding="utf-8"))
        if capabilities["records"]["enabled"] and "recordSchema" not in payload:
            raise ValueError("--record-schema is required when records capability is enabled")
        return client.json_request("POST", "/v1/apps", payload)

    if args.command == "upload":
        manifest_bytes = args.manifest.read_bytes()
        try:
            json.loads(manifest_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ValueError(f"manifest must be valid UTF-8 JSON: {error}") from error
        manifest = json.loads(manifest_bytes.decode("utf-8"))
        validation = validate_artifact(args.artifact)
        if not validation.valid:
            raise ValueError("artifact validation failed: " + "; ".join(validation.errors))
        files = _artifact_files(args.artifact)
        declared = manifest.get("files")
        actual = [file["path"] for file in files]
        if not isinstance(declared, list) or set(declared) != set(actual) or len(declared) != len(actual):
            raise ValueError("manifest files must exactly match the validated artifact")
        if manifest.get("entrypoint", "index.html") not in declared:
            raise ValueError("manifest entrypoint must be included in manifest files")
        return client.json_request("POST", f"/v1/apps/{app_id}/versions", {"manifest": manifest, "files": files})

    if args.command == "versions":
        return client.request("GET", f"/v1/apps/{app_id}/versions")
    if args.command == "publish":
        version_id = quote(args.version_id, safe="")
        return client.json_request("POST", f"/v1/apps/{app_id}/versions/{version_id}/publish", {})
    if args.command == "rollback":
        return client.json_request("POST", f"/v1/apps/{app_id}/rollback", {"versionId": args.version_id})
    if args.command == "records-import":
        return client.json_request(
            "POST",
            f"/v1/apps/{app_id}/records/import",
            {"csv": _read_csv(args.csv)},
        )
    if args.command == "resource-list":
        return client.request("GET", f"/v1/apps/{app_id}/resources")
    if args.command == "resource-get":
        response = client.request("GET", _resource_path(args.app_id, args.path))
        if args.output:
            args.output.write_bytes(response.body)
            response = Response(
                response.status,
                response.headers,
                json.dumps({"savedTo": str(args.output), "bytes": len(response.body)}).encode("utf-8"),
            )
            response.headers["content-type"] = "application/json"
        return response
    if args.command == "resource-put":
        body, content_type = _read_resource(args.file, args.path)
        precondition = {"If-None-Match": "*"} if args.create else {"If-Match": args.etag}
        precondition["Content-Type"] = content_type
        return client.request("PUT", _resource_path(args.app_id, args.path), body=body, headers=precondition)
    if args.command == "resource-revisions":
        return client.request("GET", _resource_path(args.app_id, args.path) + "/revisions")
    if args.command == "resource-restore":
        revision_id = quote(args.revision_id, safe="")
        path = _resource_path(args.app_id, args.path) + f"/revisions/{revision_id}/restore"
        return client.json_request("POST", path, {}, {"If-Match": args.etag})
    raise ValueError(f"unsupported command: {args.command}")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Call Site App platform lifecycle and resource APIs")
    parser.add_argument("--base-url", help="override SITE_APP_API_BASE_URL")
    parser.add_argument("--timeout", type=float, default=float(os.environ.get("SITE_APP_API_TIMEOUT", "30")))
    subparsers = parser.add_subparsers(dest="command", required=True)

    create = subparsers.add_parser("create", help="create an app")
    create.add_argument("--name", required=True)
    create.add_argument("--slug", required=True)
    create.add_argument("--capability", choices=["records", "resources", "files"], action="append", default=[])
    create.add_argument("--record-schema", type=Path)

    upload = subparsers.add_parser("upload", help="upload an immutable app version")
    upload.add_argument("--app-id", required=True)
    upload.add_argument("--artifact", type=Path, required=True)
    upload.add_argument("--manifest", type=Path, required=True)

    versions = subparsers.add_parser("versions", help="list app versions")
    versions.add_argument("--app-id", required=True)

    publish = subparsers.add_parser("publish", help="publish a version")
    publish.add_argument("--app-id", required=True)
    publish.add_argument("--version-id", required=True)

    rollback = subparsers.add_parser("rollback", help="roll back to a previous version")
    rollback.add_argument("--app-id", required=True)
    rollback.add_argument("--version-id", required=True)

    records_import = subparsers.add_parser("records-import", help="validate and transactionally import initial CSV records")
    records_import.add_argument("--app-id", required=True)
    records_import.add_argument("--csv", type=Path, required=True)

    resource_list = subparsers.add_parser("resource-list", help="list runtime resources")
    resource_list.add_argument("--app-id", required=True)

    resource_get = subparsers.add_parser("resource-get", help="get a runtime resource and ETag")
    resource_get.add_argument("--app-id", required=True)
    resource_get.add_argument("--path", required=True)
    resource_get.add_argument("--output", type=Path)

    resource_put = subparsers.add_parser("resource-put", help="create or update a runtime resource")
    resource_put.add_argument("--app-id", required=True)
    resource_put.add_argument("--path", required=True)
    resource_put.add_argument("--file", type=Path, required=True)
    condition = resource_put.add_mutually_exclusive_group(required=True)
    condition.add_argument("--etag", help="current strong ETag for If-Match")
    condition.add_argument("--create", action="store_true", help="use If-None-Match: *")

    revisions = subparsers.add_parser("resource-revisions", help="list resource revisions")
    revisions.add_argument("--app-id", required=True)
    revisions.add_argument("--path", required=True)

    restore = subparsers.add_parser("resource-restore", help="restore a prior resource revision")
    restore.add_argument("--app-id", required=True)
    restore.add_argument("--path", required=True)
    restore.add_argument("--revision-id", required=True)
    restore.add_argument("--etag", required=True, help="current strong ETag for If-Match")
    return parser


def main() -> int:
    try:
        response = _execute(_parser().parse_args())
        _emit(response)
        return 0
    except (ApiError, OSError, ValueError) as error:
        payload: dict[str, Any] = {"error": {"message": str(error)}}
        if isinstance(error, ApiError):
            payload["error"]["status"] = error.status
            payload["error"]["method"] = error.method
            payload["error"]["path"] = error.path
            if error.body:
                try:
                    platform_error = json.loads(error.body.decode("utf-8"))
                    if isinstance(platform_error, dict):
                        payload["error"].update(
                            {key: platform_error[key] for key in ("code", "message", "details") if key in platform_error}
                        )
                    else:
                        payload["error"]["body"] = platform_error
                except (UnicodeDecodeError, json.JSONDecodeError):
                    payload["error"]["body"] = error.body.decode("utf-8", errors="replace")
            hints = {
                412: "fetch the latest resource and ETag, resolve the conflict, then retry",
                428: "use --create for a new resource or --etag with the current ETag for an update",
            }
            if error.status in hints:
                payload["error"]["hint"] = hints[error.status]
        print(json.dumps(payload, ensure_ascii=False, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

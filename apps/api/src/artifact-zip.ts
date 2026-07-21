import { posix } from "node:path";
import { zipSync } from "fflate";
import { fromBufferPromise } from "yauzl";
import { ApiProblem } from "./errors.js";
import { MAX_ARTIFACT_FILE_BYTES, assertSafePath } from "./validation.js";

const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;
const MAX_ARTIFACT_FILES = 500;
const ALLOWED_EXTENSIONS = new Set([
  ".avif", ".css", ".eot", ".gif", ".htm", ".html", ".ico", ".jpeg",
  ".jpg", ".js", ".json", ".map", ".md", ".mjs", ".otf", ".png",
  ".svg", ".ttf", ".txt", ".webmanifest", ".webp", ".woff", ".woff2",
  ".xml"
]);
const FORBIDDEN_NAMES = new Set([
  ".env", ".env.local", "dockerfile", "package.json", "package-lock.json",
  "pnpm-lock.yaml", "yarn.lock", "requirements.txt", "pyproject.toml"
]);
const TEXT_EXTENSIONS = new Set([".css", ".htm", ".html", ".js", ".json", ".md", ".mjs", ".svg", ".txt", ".xml"]);
const EXTERNAL_PATTERNS: Partial<Record<string, RegExp>> = {
  ".html": /<(?:script|img|iframe|source)\b[^>]*\b(?:src|srcset)\s*=\s*['"]\s*(?:https?:)?\/\/|<link\b[^>]*\bhref\s*=\s*['"]\s*(?:https?:)?\/\//i,
  ".htm": /<(?:script|img|iframe|source)\b[^>]*\b(?:src|srcset)\s*=\s*['"]\s*(?:https?:)?\/\/|<link\b[^>]*\bhref\s*=\s*['"]\s*(?:https?:)?\/\//i,
  ".css": /(?:@import\s+|url\(\s*['"]?)\s*(?:https?:)?\/\//i,
  ".js": /(?:fetch\s*\(|import\s*\(|\bfrom\s*)\s*['"](?:https?:)?\/\//i,
  ".mjs": /(?:fetch\s*\(|import\s*\(|\bfrom\s*)\s*['"](?:https?:)?\/\//i
};

export type ArtifactFile = {
  path: string;
  bytes: Buffer;
  contentType: string;
};

export async function readArtifactZip(archive: Buffer): Promise<ArtifactFile[]> {
  let zipFile;
  try {
    zipFile = await fromBufferPromise(archive, {
      lazyEntries: true,
      strictFileNames: true,
      validateEntrySizes: true
    });
  } catch {
    throw invalidArtifact("유효한 ZIP archive가 아님");
  }

  const files: ArtifactFile[] = [];
  const names = new Set<string>();
  let totalBytes = 0;

  try {
    for await (const entry of zipFile.eachEntry()) {
      const unixMode = entry.externalFileAttributes >>> 16;
      const fileType = unixMode & 0o170000;
      if (fileType === 0o120000) throw invalidArtifact(`${entry.fileName}: symbolic link는 허용되지 않음`);
      if (entry.fileName.endsWith("/") || fileType === 0o040000) continue;

      const path = validateArtifactPath(entry.fileName);
      if (names.has(path)) throw invalidArtifact(`${path}: 중복 ZIP entry`);
      names.add(path);
      if (names.size > MAX_ARTIFACT_FILES) throw invalidArtifact(`파일 수는 ${MAX_ARTIFACT_FILES}개 이하여야 함`);
      if (entry.uncompressedSize > MAX_ARTIFACT_FILE_BYTES) throw invalidArtifact(`${path}: 파일 크기는 10MB 이하여야 함`);
      totalBytes += entry.uncompressedSize;
      if (totalBytes > MAX_ARTIFACT_BYTES) throw invalidArtifact("artifact 전체 크기는 8MB 이하여야 함");

      const stream = await zipFile.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const bytes = Buffer.concat(chunks);
      validateArtifactContent(path, bytes);
      files.push({ path, bytes, contentType: contentTypeFor(path) });
    }
  } catch (error) {
    if (error instanceof ApiProblem) throw error;
    throw invalidArtifact(error instanceof Error ? error.message : "ZIP archive를 읽을 수 없음");
  } finally {
    if (zipFile.isOpen) zipFile.close();
  }

  if (files.length === 0) throw invalidArtifact("artifact에 파일이 없음");
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

export function createArtifactZip(files: ArtifactFile[]): Buffer {
  const entries: Record<string, Uint8Array> = {};
  for (const file of [...files].sort((left, right) => left.path.localeCompare(right.path))) {
    entries[assertSafePath(file.path)] = file.bytes;
  }
  return Buffer.from(zipSync(entries, { level: 6, mtime: new Date("1980-01-01T00:00:00.000Z") }));
}

export function contentTypeFor(path: string): string {
  const extension = posix.extname(path).toLowerCase();
  const contentTypes: Record<string, string> = {
    ".avif": "image/avif", ".css": "text/css; charset=utf-8", ".gif": "image/gif",
    ".htm": "text/html; charset=utf-8", ".html": "text/html; charset=utf-8", ".ico": "image/x-icon",
    ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".js": "text/javascript; charset=utf-8",
    ".json": "application/json", ".md": "text/markdown; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8",
    ".webmanifest": "application/manifest+json", ".webp": "image/webp", ".xml": "application/xml",
    ".woff": "font/woff", ".woff2": "font/woff2"
  };
  return contentTypes[extension] ?? "application/octet-stream";
}

function validateArtifactPath(rawPath: string): string {
  const path = assertSafePath(rawPath);
  if (path.split("/").some((segment) => segment === ".")) throw invalidArtifact(`${path}: dot segment는 허용되지 않음`);
  const extension = posix.extname(path).toLowerCase();
  const name = posix.basename(path).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) throw invalidArtifact(`${path}: 허용되지 않는 파일 형식`);
  if (FORBIDDEN_NAMES.has(name) || name.startsWith(".env.")) throw invalidArtifact(`${path}: source 또는 configuration 파일은 허용되지 않음`);
  return path;
}

function validateArtifactContent(path: string, bytes: Buffer) {
  const extension = posix.extname(path).toLowerCase();
  if (!TEXT_EXTENSIONS.has(extension)) return;

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw invalidArtifact(`${path}: UTF-8 text 파일이 아님`);
  }
  if (EXTERNAL_PATTERNS[extension]?.test(text)) throw invalidArtifact(`${path}: 외부 runtime dependency가 포함됨`);
  if (extension === ".json") {
    try {
      JSON.parse(text);
    } catch {
      throw invalidArtifact(`${path}: 유효한 JSON 파일이 아님`);
    }
  }
}

const invalidArtifact = (message: string) => new ApiProblem(422, "INVALID_ARTIFACT", message);

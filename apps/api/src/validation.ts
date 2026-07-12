import { createHash } from "node:crypto";
import { ApiProblem } from "./errors.js";

export const MAX_RESOURCE_BYTES = 1024 * 1024;
export const MAX_ARTIFACT_FILE_BYTES = 10 * 1024 * 1024;

export function assertSafePath(value: string, allowedExtensions?: string[]): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    throw new ApiProblem(400, "INVALID_PATH", "경로 인코딩이 올바르지 않음");
  }
  if (!decoded || decoded.startsWith("/") || decoded.includes("\\") || decoded.split("/").some((p) => p === ".." || p === "")) {
    throw new ApiProblem(400, "INVALID_PATH", "상대 POSIX 경로만 허용됨");
  }
  if (allowedExtensions && !allowedExtensions.some((ext) => decoded.toLowerCase().endsWith(ext))) {
    throw new ApiProblem(415, "UNSUPPORTED_RESOURCE_TYPE", `허용 확장자: ${allowedExtensions.join(", ")}`);
  }
  return decoded;
}

export function validateResource(contentType: string | undefined, body: Buffer): "application/json" | "text/markdown; charset=utf-8" {
  if (body.byteLength > MAX_RESOURCE_BYTES) {
    throw new ApiProblem(413, "RESOURCE_TOO_LARGE", "리소스 크기는 1MB 이하여야 함");
  }
  const normalized = contentType?.split(";")[0]?.trim().toLowerCase();
  if (normalized === "application/json") {
    try {
      JSON.parse(body.toString("utf8"));
    } catch {
      throw new ApiProblem(422, "INVALID_JSON", "유효한 JSON 문서가 아님");
    }
    return "application/json";
  }
  if (normalized === "text/markdown") return "text/markdown; charset=utf-8";
  throw new ApiProblem(415, "UNSUPPORTED_RESOURCE_TYPE", "application/json 또는 text/markdown만 허용됨");
}

export const strongEtag = (body: Buffer): string => `"${createHash("sha256").update(body).digest("hex")}"`;

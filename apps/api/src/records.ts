import { Ajv } from "ajv";
import { parse } from "csv-parse/sync";
import { ApiProblem } from "./errors.js";

const ajv = new Ajv({ allErrors: true, strict: false });

export function validateRecord(schema: unknown, value: unknown): Record<string, unknown> {
  if (!schema) throw new ApiProblem(409, "RECORD_SCHEMA_REQUIRED", "레코드 스키마가 정의되지 않음");
  const validate = ajv.compile(schema as object);
  if (!validate(value)) throw new ApiProblem(422, "INVALID_RECORD", "레코드가 스키마와 일치하지 않음", validate.errors);
  return value as Record<string, unknown>;
}

export function parseCsv(csv: string, schema: unknown): Record<string, unknown>[] {
  if (Buffer.byteLength(csv, "utf8") > 10 * 1024 * 1024) throw new ApiProblem(413, "CSV_TOO_LARGE", "CSV 크기는 10MB 이하여야 함");
  let rows: Record<string, string>[];
  let headers: string[] | undefined;
  try {
    rows = parse(csv.replace(/^\uFEFF/, ""), {
      columns: (values: string[]) => {
        headers = values;
        return values;
      },
      skip_empty_lines: true,
      bom: true,
      relax_column_count: false,
      trim: true
    });
  } catch (error) {
    throw new ApiProblem(422, "INVALID_CSV", "CSV 형식이 올바르지 않음", error instanceof Error ? error.message : undefined);
  }
  if (!headers?.length) throw new ApiProblem(422, "INVALID_CSV_HEADER", "CSV 헤더 행이 필요함");
  if (headers.some((header) => header.length === 0)) throw new ApiProblem(422, "INVALID_CSV_HEADER", "CSV 헤더는 비어 있을 수 없음");
  if (new Set(headers).size !== headers.length) throw new ApiProblem(422, "DUPLICATE_CSV_HEADER", "CSV 헤더는 중복될 수 없음");
  if (rows.length > 10_000) throw new ApiProblem(413, "CSV_TOO_MANY_ROWS", "CSV는 10,000행 이하여야 함");
  const properties = (schema as { properties?: Record<string, { type?: string | string[] }> } | undefined)?.properties ?? {};
  if (headers.length > 100) throw new ApiProblem(413, "CSV_TOO_MANY_COLUMNS", "CSV는 100열 이하여야 함");
  return rows.map((row) => {
    const value: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(row)) {
      const type = Array.isArray(properties[key]?.type) ? properties[key]?.type?.find((item) => item !== "null") : properties[key]?.type;
      if (raw === "" && (Array.isArray(properties[key]?.type) && properties[key]?.type?.includes("null"))) value[key] = null;
      else if (type === "number" || type === "integer") value[key] = Number(raw);
      else if (type === "boolean") {
        const normalized = raw.toLowerCase();
        if (normalized !== "true" && normalized !== "false") {
          throw new ApiProblem(422, "INVALID_CSV_BOOLEAN", `${key} 열의 boolean 값은 true 또는 false여야 함`);
        }
        value[key] = normalized === "true";
      }
      else value[key] = raw;
    }
    return validateRecord(schema, value);
  });
}

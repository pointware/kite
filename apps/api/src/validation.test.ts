import { describe, expect, it } from "vitest";
import { ApiProblem } from "./errors.js";
import { assertSafePath, strongEtag, validateResource } from "./validation.js";

describe("resource validation", () => {
  it("accepts nested json and markdown paths", () => {
    expect(assertSafePath("catalog/items.json", [".json", ".md"])).toBe("catalog/items.json");
    expect(assertSafePath("docs%2Fguide.md", [".json", ".md"])).toBe("docs/guide.md");
  });

  it.each(["/secret.json", "../secret.json", "a//b.json", "a\\b.json"])("rejects unsafe path %s", (path) => {
    expect(() => assertSafePath(path, [".json", ".md"])).toThrow(ApiProblem);
  });

  it("validates JSON and produces a stable strong ETag", () => {
    const body = Buffer.from('{"ok":true}');
    expect(validateResource("application/json", body)).toBe("application/json");
    expect(strongEtag(body)).toMatch(/^"[a-f0-9]{64}"$/);
    expect(strongEtag(body)).toBe(strongEtag(Buffer.from('{"ok":true}')));
  });

  it("rejects invalid JSON", () => {
    expect(() => validateResource("application/json", Buffer.from("{"))).toThrowError(/JSON/);
  });
});

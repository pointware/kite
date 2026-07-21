import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readArtifactZip } from "./artifact-zip.js";

describe("artifact ZIP validation", () => {
  it("returns validated browser files in stable path order", async () => {
    const archive = zipSync({
      "index.html": strToU8("<h1>Catalog</h1>"),
      "assets/styles.css": strToU8("h1 { color: red; }")
    });

    const files = await readArtifactZip(Buffer.from(archive));

    expect(files.map((file) => file.path)).toEqual(["assets/styles.css", "index.html"]);
    expect(files.map((file) => file.contentType)).toEqual(["text/css; charset=utf-8", "text/html; charset=utf-8"]);
  });

  it("rejects symbolic links", async () => {
    const archive = zipSync({
      "index.html": strToU8("<h1>Catalog</h1>"),
      "linked.js": [strToU8("assets/app.js"), { os: 3, attrs: (0o120777 << 16) >>> 0 }]
    });

    await expect(readArtifactZip(Buffer.from(archive))).rejects.toMatchObject({ code: "INVALID_ARTIFACT" });
  });

  it("rejects external runtime dependencies", async () => {
    const archive = zipSync({
      "index.html": strToU8('<script src="https://example.com/app.js"></script>')
    });

    await expect(readArtifactZip(Buffer.from(archive))).rejects.toMatchObject({ code: "INVALID_ARTIFACT" });
  });
});

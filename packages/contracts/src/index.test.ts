import { describe, expect, it } from "vitest";
import { uploadVersionSchema } from "./index.js";

const manifest = {
  contractVersion: "1" as const,
  name: "Request Tracker",
  slug: "request-tracker",
  entrypoint: "index.html",
  files: ["index.html"],
  capabilities: {
    records: { enabled: true },
    resources: { enabled: false }
  },
  runtime: { sdkVersion: "1.0.0" as const }
};

describe("uploadVersionSchema", () => {
  it("rejects duplicate declared or uploaded paths", () => {
    expect(() => uploadVersionSchema.parse({
      manifest: { ...manifest, files: ["index.html", "index.html"] },
      files: [{ path: "index.html", contentBase64: "", contentType: "text/html" }]
    })).toThrow();

    expect(() => uploadVersionSchema.parse({
      manifest,
      files: [
        { path: "index.html", contentBase64: "", contentType: "text/html" },
        { path: "index.html", contentBase64: "", contentType: "text/html" }
      ]
    })).toThrow();
  });

  it("rejects malformed base64 content", () => {
    expect(() => uploadVersionSchema.parse({
      manifest,
      files: [{ path: "index.html", contentBase64: "not-base64!", contentType: "text/html" }]
    })).toThrow();
  });

  it("requires the pinned runtime SDK when a runtime capability is enabled", () => {
    const { runtime: _runtime, ...withoutRuntime } = manifest;
    expect(() => uploadVersionSchema.parse({
      manifest: withoutRuntime,
      files: [{ path: "index.html", contentBase64: "", contentType: "text/html" }]
    })).toThrow(/runtime SDK is required/);
  });
});

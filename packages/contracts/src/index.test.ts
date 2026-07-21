import { describe, expect, it } from "vitest";
import { runtimeSchema, uploadVersionSchema } from "./index.js";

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
  it("defaults the user file capability to disabled", () => {
    const parsed = uploadVersionSchema.parse({
      manifest,
      files: [{ path: "index.html", contentBase64: "", contentType: "text/html" }]
    });

    expect(parsed.manifest.capabilities.files).toEqual({
      enabled: false,
      maxFileBytes: 5 * 1024 * 1024,
      allowedContentTypes: ["image/png", "image/jpeg", "application/pdf", "text/plain"]
    });
  });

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

  it("requires the pinned runtime SDK when user files are enabled", () => {
    expect(() => uploadVersionSchema.parse({
      manifest: {
        ...manifest,
        capabilities: {
          records: { enabled: false },
          resources: { enabled: false },
          files: { enabled: true }
        },
        runtime: undefined
      },
      files: [{ path: "index.html", contentBase64: "", contentType: "text/html" }]
    })).toThrow(/runtime SDK is required/);
  });
});

describe("runtimeSchema", () => {
  it("accepts the immutable 1.0.0 SDK and the additive 1.1.0 SDK", () => {
    expect(runtimeSchema.parse({ sdkVersion: "1.0.0" })).toEqual({ sdkVersion: "1.0.0" });
    expect(runtimeSchema.parse({ sdkVersion: "1.1.0" })).toEqual({ sdkVersion: "1.1.0" });
  });

  it("rejects an unsupported SDK version", () => {
    expect(() => runtimeSchema.parse({ sdkVersion: "1.2.0" })).toThrow();
  });
});

import { z } from "zod";

const uniquePaths = (paths: string[]) => new Set(paths).size === paths.length;
const base64Pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export const capabilitySchema = z.object({
  records: z.object({ enabled: z.boolean() }).default({ enabled: false }),
  resources: z.object({ enabled: z.boolean() }).default({ enabled: false }),
  files: z.object({
    enabled: z.boolean(),
    maxFileBytes: z.number().int().positive().max(5 * 1024 * 1024).default(5 * 1024 * 1024),
    allowedContentTypes: z.array(z.string().min(1).max(120)).min(1).max(20)
      .default(["image/png", "image/jpeg", "application/pdf", "text/plain"])
  }).default({
    enabled: false,
    maxFileBytes: 5 * 1024 * 1024,
    allowedContentTypes: ["image/png", "image/jpeg", "application/pdf", "text/plain"]
  })
});

export const runtimeSchema = z.object({
  sdkVersion: z.enum(["1.0.0", "1.1.0"])
});

export const appManifestSchema = z.object({
  contractVersion: z.literal("1"),
  name: z.string().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  entrypoint: z.string().default("index.html"),
  files: z.array(z.string()).min(1).refine(uniquePaths, "duplicate manifest file path"),
  capabilities: capabilitySchema,
  runtime: runtimeSchema.optional(),
  recordSchema: z.record(z.unknown()).optional()
}).superRefine((manifest, context) => {
  if ((manifest.capabilities.records.enabled || manifest.capabilities.resources.enabled || manifest.capabilities.files.enabled) && !manifest.runtime) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["runtime"], message: "runtime SDK is required for runtime capabilities" });
  }
});

export const createAppSchema = z.object({
  name: z.string().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  capabilities: capabilitySchema,
  recordSchema: z.record(z.unknown()).optional()
});

export const artifactFileSchema = z.object({
  path: z.string().min(1),
  contentBase64: z.string().regex(base64Pattern, "invalid base64 content"),
  contentType: z.string().min(1).max(120)
});

export const uploadVersionSchema = z.object({
  manifest: appManifestSchema,
  files: z.array(artifactFileSchema).min(1).max(500)
    .refine((files) => uniquePaths(files.map((file) => file.path)), "duplicate uploaded file path")
});

export const runtimeFileUploadSchema = z.object({
  name: z.string().min(1).max(255).refine((name) => !/[\r\n]/.test(name), "invalid file name"),
  contentType: z.string().min(1).max(120),
  contentBase64: z.string().min(1).regex(base64Pattern, "invalid base64 content")
});

export type AppManifestV1 = z.infer<typeof appManifestSchema>;
export type CreateAppInput = z.infer<typeof createAppSchema>;
export type UploadVersionInput = z.infer<typeof uploadVersionSchema>;
export type RuntimeFileUploadInput = z.infer<typeof runtimeFileUploadSchema>;

export type ApiError = {
  code: string;
  message: string;
  details?: unknown;
};

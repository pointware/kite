export type CapabilitySet = {
  records: { enabled: boolean };
  resources: { enabled: boolean };
  files?: { enabled: boolean; maxFileBytes?: number; allowedContentTypes?: string[] };
};

export type SiteApp = {
  id: string;
  name: string;
  slug: string;
  capabilities: CapabilitySet;
  currentVersionId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AppVersion = {
  id: string;
  appId: string;
  status: "draft" | "published" | string;
  manifest?: { name?: string; files?: string[] };
  createdAt: string;
  publishedAt: string | null;
};

export type ContentResource = {
  path: string;
  contentType: string;
  etag: string;
  sizeBytes: number;
  revisionId: string;
  updatedAt: string;
};

export type ResourceDocument = ContentResource & {
  content: string;
};

export type ResourceRevision = {
  id: string;
  resourcePath: string;
  etag: string;
  sizeBytes: number;
  createdAt: string;
  isCurrent: boolean;
};

export type ActionState = {
  type: "publish" | "rollback" | "restore" | "upload";
  id: string;
} | null;

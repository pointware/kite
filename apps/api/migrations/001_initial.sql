CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS apps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  capabilities jsonb NOT NULL,
  record_schema jsonb,
  current_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  manifest jsonb NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

ALTER TABLE apps DROP CONSTRAINT IF EXISTS apps_current_version_fk;
ALTER TABLE apps ADD CONSTRAINT apps_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES app_versions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS app_versions_app_created_idx ON app_versions(app_id, created_at DESC);

CREATE TABLE IF NOT EXISTS resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  path text NOT NULL,
  current_revision_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, path)
);

CREATE TABLE IF NOT EXISTS resource_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  object_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  etag text NOT NULL,
  size_bytes integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE resources DROP CONSTRAINT IF EXISTS resources_current_revision_fk;
ALTER TABLE resources ADD CONSTRAINT resources_current_revision_fk
  FOREIGN KEY (current_revision_id) REFERENCES resource_revisions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS resource_revisions_resource_created_idx ON resource_revisions(resource_id, created_at DESC);

CREATE TABLE IF NOT EXISTS records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id uuid NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS records_app_created_idx ON records(app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS records_data_gin_idx ON records USING gin(data);

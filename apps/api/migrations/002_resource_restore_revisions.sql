ALTER TABLE resource_revisions DROP CONSTRAINT IF EXISTS resource_revisions_object_key_key;
CREATE INDEX IF NOT EXISTS resource_revisions_object_key_idx ON resource_revisions(object_key);

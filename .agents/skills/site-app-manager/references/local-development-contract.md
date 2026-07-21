# Upload-free local development contract

## Purpose

- Run and inspect a built Site App before creating or uploading a platform app.
- Serve the manifest-declared production runtime SDK path and the same public `Platform.connect()` records/resources/files/LLM API from one local origin.
- Keep local test data outside the upload artifact and outside every remote app namespace.

## Start

Run from the application project directory after building and validating `dist`:

```bash
python3 /path/to/site-app-manager/scripts/dev_server.py \
  --artifact dist \
  --manifest manifest.json \
  --seed-csv initial.csv
```

Map read-only runtime resources explicitly when needed:

```bash
python3 /path/to/site-app-manager/scripts/dev_server.py \
  --artifact dist \
  --manifest manifest.json \
  --resource content/catalog.json=content/catalog.json \
  --resource docs/help.md=docs/help.md
```

Open the returned `/sites/{slug}/` URL. No app creation, version upload, PostgreSQL, or MinIO is required.

For an LLM app, keep a deterministic fixture beside the project rather than inside `dist`:

```bash
python3 /path/to/site-app-manager/scripts/dev_server.py \
  --artifact dist \
  --manifest manifest.json \
  --llm-fixture llm-fixture.json
```

## Local data

- Record CRUD persists to `.site-app/{slug}.json` beside the artifact directory by default.
- User-file metadata and base64 content persist in the same local state file and never enter the artifact.
- `--seed-csv` is applied only when that local data file does not exist.
- Use `--reset` to discard local record mutations and re-import the current seed CSV.
- Use `--data-file PATH` when the default location is unsuitable.
- Resource mappings are read from their local files on every request, so editing a mapped JSON or Markdown file and refreshing shows the new content.
- Keep `.site-app/` out of source control and never place it inside `dist`.
- Keep `llm-fixture.json` outside `dist`. Model listing does not consume its response queue; only Responses calls consume one entry at a time.
- Fixture consumption is lock-protected, resets to the first response when the server restarts, and returns `LLM_MOCK_EXHAUSTED` after the last response.

Local data is never included by `platform_api.py upload`. Remote seed import and resource creation remain explicit management operations.

## Parity boundary

- The local server provides immutable SDK `1.0.0` or `1.1.0` according to the manifest, deployment context, record list/get/create/update/delete, read-only resource get, file list/upload/get, fixture-backed model list/Responses, same-origin serving, and platform-like response shapes.
- It validates the common POC record-schema subset used by the examples: required fields, additional properties, primitive types, enum, string length, numeric range, and ISO date.
- Authentication, authorization, gateway credentials, provider availability, connectors, resource writes, schema migration, publish, and rollback remain remote-platform concerns.
- Treat the remote draft smoke test as the final contract check before publication.

## Promotion

1. Build and validate the artifact.
2. Run the upload-free local server and exercise every enabled data and LLM operation.
3. Stop the local server without copying `.site-app` data or LLM fixtures.
4. Create the remote app, explicitly import approved seed data/resources, and upload the artifact.
5. Smoke-test the returned remote draft before explicit publication.

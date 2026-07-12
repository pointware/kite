# Record and CSV contract

## Capability model

- Enable `capabilities.records.enabled` only for row-oriented CRUD data.
- Store record payloads as validated JSONB while keeping platform UUID and created/updated timestamps outside the user payload.
- Connect with `const platform = await Platform.connect()` and use `platform.records.list/get/create/update/delete` in browser code.
- Treat the underlying `/v1/runtime/apps/{appId}/records` routes as SDK implementation details rather than application contracts.
- Import the confirmed initial CSV with `POST /v1/apps/{appId}/records/import` and JSON body `{ "csv": "<UTF-8 CSV text>" }` after app creation.

Use the deterministic client after creating an app with a record schema:

```bash
python3 scripts/platform_api.py records-import --app-id APP_ID --csv initial.csv
```

## Initial CSV

- Accept one UTF-8 or UTF-8 BOM CSV with a header row.
- Enforce the platform POC limits: 10 MiB, 10,000 data rows, and 100 columns.
- Reject blank or duplicate headers and malformed rows.
- Infer string, number, boolean, date, and nullable fields, then show the inferred schema for confirmation before upload.
- Import all rows in one transaction. Treat partial import as failure.

## Schema evolution

- Allow an optional column addition.
- Allow a required column addition only with a default value that backfills existing rows.
- Reject column removal, rename, type change, and relationship modeling in this POC.

## UI and verification

- Provide pagination, search, sorting, create, edit, and delete confirmation when CRUD UI is requested.
- Test schema rejection, empty values, non-ASCII headers, quoted commas, and CRUD persistence.
- Verify records remain unchanged across app-version publish and rollback operations.

---
name: site-app-manager
description: Build, validate, run locally without upload, upload, preview, publish, and roll back static sites or browser-only web apps on the internal Site App platform; optionally create CSV-backed CRUD apps, manage mutable JSON or Markdown resources, store app-scoped user files, and use the OpenAI-compatible LLM gateway. Use for internal site or web-app generation, local runtime testing, deployment lifecycle operations, runtime records, resources, user files, or LLM features.
---

# Site App Manager

Create the smallest browser-only application that satisfies the request, then use the platform's versioned deployment and runtime-data APIs safely.

## Choose the workflow

- For a new or changed site bundle, read [references/artifact-contract.md](references/artifact-contract.md) and [references/deployment-contract.md](references/deployment-contract.md).
- For CSV import or CRUD records, also read [references/records-contract.md](references/records-contract.md).
- For mutable JSON or Markdown data, read [references/resources-contract.md](references/resources-contract.md).
- For browser-uploaded files, read [references/files-contract.md](references/files-contract.md).
- For an LLM-powered app, read [references/llm-runtime-contract.md](references/llm-runtime-contract.md).
- For any records, resources, files, or LLM use, also read [references/runtime-sdk-contract.md](references/runtime-sdk-contract.md).
- For local development before app creation or upload, read [references/local-development-contract.md](references/local-development-contract.md).
- Combine records, resources, files, and LLM calls only when the requested app needs them.

## Build and deploy an app

1. Confirm the app name, slug, requested screens, and required capabilities. Do not add unrequested backends or integrations.
2. Build a static browser application. Keep source code locally; package only the built artifact.
3. If the app uses LLM calls, declare runtime SDK `1.1.0`; otherwise an existing data-only app may remain on `1.0.0`. Embed the exact same-origin path for the manifest-declared version before application JavaScript.
4. If records are enabled, define the record schema, create the app with `--record-schema`, and import the confirmed CSV with `records-import` according to the records contract.
5. If resources are enabled, prepare valid UTF-8 `.json` or `.md` content. Sanitize rendered Markdown in the browser.
6. If files are enabled, declare the smallest practical MIME allowlist and per-file size limit.
7. For LLM behavior, write `llm-fixture.json` outside the artifact and cover text, tool-call continuation, and error UI states. Never add gateway credentials or fixture data to browser code.
8. Validate the artifact before upload:

   ```bash
   python3 scripts/validate_artifact.py dist
   ```

9. Run `scripts/dev_server.py` against the built artifact, adding `--llm-fixture llm-fixture.json` for LLM apps, and exercise navigation plus every enabled operation without creating or uploading an app.
10. Keep local `.site-app` state and LLM fixtures separate. Import only explicitly approved seed data and resources into the remote app.
11. Create the app when it does not exist, upload a version, and open the returned draft URL.
12. Re-run a smoke test against the remote draft. For an LLM app, use one allowlisted real model and verify the complete function-call loop. Publish only after explicit user approval.
13. Return the app ID, immutable version ID, draft URL, production URL after publication, and verification summary.

Use `SITE_APP_API_BASE_URL` for the platform origin. Set `SITE_APP_API_TOKEN` only when the environment requires a bearer token. Run `python3 scripts/platform_api.py --help` for operation syntax. Treat CLI `error.status`, `error.code`, `error.path`, and `error.hint` as the diagnostic contract.

## Modify an existing artifact locally

1. Download the selected immutable version as an artifact-only ZIP from the console or `GET /v1/apps/{appId}/versions/{versionId}/artifact`.
2. Extract and modify the browser files locally. Keep the base manifest entrypoint at the ZIP root.
3. Repackage only the artifact files. Do not add source manifests, dependencies, environment files, records, resources, or app-scoped user files.
4. Re-upload the ZIP from the same version row or with `POST /v1/apps/{appId}/versions?baseVersionId={versionId}` and `Content-Type: application/zip`.
5. Open the returned draft URL and verify the modification. Publish only after explicit approval.

The platform reuses the base version manifest, derives its `files` list from the validated ZIP, and creates a new immutable draft. It never mutates the downloaded version or the production pointer.

## Update runtime resources

1. Fetch the current resource and retain its ETag.
2. Parse JSON before modification or treat Markdown as UTF-8 source.
3. Apply the smallest requested content change locally.
4. Update an existing resource with `If-Match`; create a new one with `If-None-Match: *`.
5. On `412`, fetch the newest revision, compare changes, and retry only after a safe merge. Ask the user when intent conflicts.
6. Verify the resource immediately through the runtime app without creating a new app version.

Never overwrite or restore a mutable resource without the latest ETag precondition. Restore a prior resource revision instead of copying historical content into a blind update.

## Roll back

- Roll back application code by moving the production pointer to a prior immutable app version.
- Restore JSON or Markdown independently by creating a new current revision from a prior resource revision.
- Verify that application rollback leaves current runtime resources and records unchanged.

## Guardrails

- Keep the frontend same-origin and compatible with the platform CSP.
- Use `Platform.connect()` for browser runtime communication. Do not expose management API discovery or construct raw platform API URLs in app code.
- Use `platform.llm` for model discovery and Responses calls. Never put a provider or gateway credential in the artifact.
- Never copy `.site-app` local development data into an artifact or remote app implicitly.
- Do not upload server code, containers, source maps containing secrets, credentials, or local configuration.
- Do not treat JSON or Markdown as app code. Use the resource API for immediate content changes.
- Do not rename, delete, or change record-column types unless the platform contract explicitly expands beyond the additive POC rules.
- Stop on artifact validation, schema, JSON syntax, ETag, upload, or smoke-test failure. Report the exact failing stage and preserve the last known-good production pointer.

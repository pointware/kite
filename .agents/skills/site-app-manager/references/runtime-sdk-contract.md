# Platform runtime SDK contract

## Boundary

- Keep app creation, version upload, publish, rollback, CSV import, resource writes, revision listing, and restore in the management API used by the agent CLI and console.
- Use the browser runtime SDK for deployed-app context, record CRUD, read-only JSON or Markdown resource access, and app-scoped user files.
- Do not call `/v1/apps` or construct `/v1/runtime/apps/{appId}` URLs in application code.
- Treat the SDK as a transport adapter, not a security boundary. Enforce capabilities, schemas, authorization, quotas, and rate limits on the server.

## Version and embedding

- Current immutable version: `1.0.0`.
- Same-origin path: `/__platform/sdk/1.0.0/platform-runtime.js`.
- Add `"runtime": { "sdkVersion": "1.0.0" }` to the manifest when records, resources, or files are enabled.
- Embed the exact versioned script before application JavaScript:

  ```html
  <script src="/__platform/sdk/1.0.0/platform-runtime.js" defer></script>
  ```

- Never use an unversioned or `latest` SDK URL.

## Context and API

Connect once during application startup:

```javascript
const platform = await Platform.connect();
```

The SDK resolves draft and production context from the deployment URL and exposes:

- `platform.context`: app ID, slug, environment, version ID, capabilities, and record schema.
- `platform.records.list(query)`
- `platform.records.get(recordId)`
- `platform.records.create(data)`
- `platform.records.update(recordId, patch)`
- `platform.records.delete(recordId)`
- `platform.resources.get(path)`: returns `{ value, etag, contentType }`.
- `platform.files.list()`
- `platform.files.upload({ name, contentType, contentBase64 })`
- `platform.files.get(fileId)`: returns `{ value, name, contentType }` with a `Blob` value.

Resource mutation remains an administrative operation through `platform_api.py` until a runtime authorization model is defined.

## Runtime behavior

- Send same-origin requests with a request ID, a 10-second default timeout, and normalized `PlatformError` failures.
- Do not retry writes automatically.
- Preserve ETag and content type metadata on resource reads.
- For upload-free local development, use `scripts/dev_server.py`. It serves this exact SDK path and emulates the public runtime contract, so application code must not add a local-data branch.

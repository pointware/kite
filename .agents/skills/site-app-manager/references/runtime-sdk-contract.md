# Platform runtime SDK contract

## Boundary

- Keep app creation, version upload, publish, rollback, CSV import, resource writes, revision listing, and restore in the management API used by the agent CLI and console.
- Use the browser runtime SDK for deployed-app context, record CRUD, read-only JSON or Markdown resource access, app-scoped user files, and server-credentialed LLM calls.
- Do not call `/v1/apps` or construct `/v1/runtime/apps/{appId}` URLs in application code.
- Treat the SDK as a transport adapter, not a security boundary. Enforce capabilities, schemas, authorization, and provider policies on the server.

## Version and embedding

- Immutable versions: `1.0.0` for the existing data API and additive `1.1.0` for the LLM API.
- Use `/__platform/sdk/1.1.0/platform-runtime.js` for every LLM app. Existing data-only artifacts may remain pinned to `/__platform/sdk/1.0.0/platform-runtime.js`.
- Add the exact selected version to the manifest whenever the app uses records, resources, files, or LLM calls.
- Embed the exact versioned script before application JavaScript:

  ```html
  <script src="/__platform/sdk/1.1.0/platform-runtime.js" defer></script>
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
- `platform.llm.models.list()`
- `platform.llm.responses.create(request)`

Resource mutation remains an administrative operation through `platform_api.py` until a runtime authorization model is defined.

## Runtime behavior

- Send same-origin requests with a request ID and normalized `PlatformError` failures.
- Keep the 10-second default timeout for non-LLM SDK calls. LLM calls have no SDK timeout and retain only the `AbortSignal` explicitly passed to `Platform.connect({ signal })`.
- Do not retry writes automatically.
- Do not retry LLM network, 429, or 5xx failures automatically.
- Preserve ETag and content type metadata on resource reads.
- For upload-free local development, use `scripts/dev_server.py`. It serves the manifest-declared SDK path and emulates the public runtime contract, so application code must not add a local-data or local-LLM branch.

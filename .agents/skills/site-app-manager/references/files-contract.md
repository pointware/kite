# User file storage contract

## Capability

Declare browser-uploaded file storage separately from immutable artifact files and mutable JSON/Markdown resources:

```json
{
  "files": {
    "enabled": true,
    "maxFileBytes": 5242880,
    "allowedContentTypes": ["image/png", "image/jpeg", "application/pdf", "text/plain"]
  }
}
```

- The platform hard limit is 5 MiB per file. An app may declare a smaller positive limit.
- Keep the MIME allowlist narrow and specific to the product behavior.
- File IDs are UUIDs and every metadata lookup is scoped by app ID.
- Stored object keys use `runtime-files/{appId}/{fileId}` and are never accepted from browser input.
- A failed metadata write removes the newly stored object before returning the original error.
- File deletion and total per-app storage quota are not part of the current POC contract.

## Runtime SDK

Use `Platform.connect()` and never construct runtime URLs directly:

```javascript
const platform = await Platform.connect();
const uploaded = await platform.files.upload({
  name: "avatar.png",
  contentType: "image/png",
  contentBase64: encodedBytes
});
const files = await platform.files.list();
const downloaded = await platform.files.get(uploaded.id);
```

- `upload` returns file metadata without object keys.
- `list` returns app-scoped metadata ordered newest first.
- `get` returns `{ value, name, contentType }`, where `value` is a browser `Blob`.
- Direct download responses use attachment disposition and `nosniff` headers.
- Do not put credentials, tokens, or secrets in uploaded files.

## API mapping

| Operation | Method and path |
|---|---|
| List files | `GET /v1/runtime/apps/{appId}/files` |
| Upload file | `POST /v1/runtime/apps/{appId}/files` |
| Download file | `GET /v1/runtime/apps/{appId}/files/{fileId}` |

The upload body is JSON: `{ "name", "contentType", "contentBase64" }`.

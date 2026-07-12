# JSON and Markdown resource contract

## Resource rules

- Use relative POSIX paths ending in `.json` or `.md`.
- Pass paths to the CLI unescaped, for example `runbooks/sev-1.md`; the client percent-encodes the complete path so nested resources occupy one route parameter.
- Reject absolute paths, backslashes, empty segments, `.` and `..` segments.
- Encode content as UTF-8 and keep each resource at or below 1 MiB.
- Validate JSON syntax before every PUT.
- Store and serve Markdown source without server-side HTML conversion. Sanitize any rendered HTML in the app.
- Read deployed resources with `platform.resources.get(path)` after `Platform.connect()`; do not discover apps through the management API.
- Keep browser resource access read-only until runtime authorization is defined. Use the agent CLI or console for writes and restores.

## Revision and concurrency model

- Treat every successful PUT or restore as a new immutable revision.
- Read the strong ETag from `GET`.
- Send `If-None-Match: *` when creating a resource.
- Send `If-Match: <etag>` when updating an existing resource.
- Handle `412 Precondition Failed` by fetching the latest content and resolving the conflict before retrying.
- Expect immediate visibility through revalidation with `Cache-Control: no-cache, must-revalidate`.
- Treat restore as an explicit administrative action. The current POC restore route does not accept an ETag precondition; list revisions immediately before restore and verify the returned current revision.

## CLI operations

```bash
python3 scripts/platform_api.py resource-list --app-id APP_ID
python3 scripts/platform_api.py resource-get --app-id APP_ID --path content/catalog.json --output catalog.json
python3 scripts/platform_api.py resource-put --app-id APP_ID --path content/catalog.json --file catalog.json --etag '"CURRENT_ETAG"'
python3 scripts/platform_api.py resource-put --app-id APP_ID --path docs/help.md --file help.md --create
python3 scripts/platform_api.py resource-revisions --app-id APP_ID --path docs/help.md
python3 scripts/platform_api.py resource-restore --app-id APP_ID --path docs/help.md --revision-id REVISION_ID
```

## API mapping

| Operation | Method and path |
|---|---|
| List resources | `GET /v1/apps/{appId}/resources` |
| Get current resource | `GET /v1/apps/{appId}/resources/{path}` |
| Put resource | `PUT /v1/apps/{appId}/resources/{path}` |
| List revisions | `GET /v1/apps/{appId}/resources/{path}/revisions` |
| Restore revision | `POST /v1/apps/{appId}/resources/{path}/revisions/{revisionId}/restore` |

The browser SDK reads through `GET /v1/runtime/apps/{appId}/resources/{path}`. Application code must not construct this internal route directly.

Use `application/json` for `.json` and `text/markdown; charset=utf-8` for `.md`.

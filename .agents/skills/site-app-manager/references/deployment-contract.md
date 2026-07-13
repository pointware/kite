# App and deployment contract

## Environment

- `SITE_APP_API_BASE_URL`: required API origin, for example `https://sites.internal.example`
- `SITE_APP_API_TOKEN`: optional bearer token
- `SITE_APP_API_TIMEOUT`: optional request timeout in seconds; default `30`

## Lifecycle

1. Create an app with a stable name, slug, and capability flags.
2. Upload a validated artifact plus `AppManifestV1` as the API JSON file array.
3. Treat the returned version and draft URL as immutable.
4. Test the draft.
5. Publish the selected version only after explicit approval.
6. Roll back by selecting a previous version; never modify an existing version.

## Manifest minimum

```json
{
  "contractVersion": "1",
  "name": "Team Catalog",
  "slug": "team-catalog",
  "entrypoint": "index.html",
  "files": ["index.html", "assets/app.js"],
  "capabilities": {
    "records": {"enabled": false},
    "resources": {"enabled": true},
    "files": {"enabled": false}
  },
  "runtime": {"sdkVersion": "1.0.0"}
}
```

When records, resources, or files are enabled, declare the pinned runtime SDK and embed its exact versioned script in the entrypoint. When records are enabled, add the record JSON Schema defined in the records contract. Create runtime `.json` and `.md` resources separately through the resource API; they are not manifest files. Configure user-file MIME and size limits in the files capability.

## CLI operations

```bash
python3 scripts/platform_api.py create --name "Team Catalog" --slug team-catalog --capability resources
python3 scripts/platform_api.py upload --app-id APP_ID --artifact dist.zip --manifest manifest.json
python3 scripts/platform_api.py publish --app-id APP_ID --version-id VERSION_ID
python3 scripts/platform_api.py rollback --app-id APP_ID --version-id PREVIOUS_VERSION_ID
```

The client emits JSON on success and a structured error on stderr with a nonzero exit status on failure.

## API mapping

| Operation | Method and path |
|---|---|
| Create app | `POST /v1/apps` |
| Upload version | `POST /v1/apps/{appId}/versions` JSON body |
| List versions | `GET /v1/apps/{appId}/versions` |
| Publish | `POST /v1/apps/{appId}/versions/{versionId}/publish` |
| Roll back | `POST /v1/apps/{appId}/rollback` |

The upload request is JSON: `{ "manifest": AppManifestV1, "files": [{ "path", "contentBase64", "contentType" }] }`. The CLI converts a directory or ZIP into this shape.

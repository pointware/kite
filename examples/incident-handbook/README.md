# Incident Field Handbook

A browser-standard, Markdown-resource-driven internal incident handbook created with `$site-app-manager`. The visual system uses a field-manual/editorial direction: controlled-copy markings, dense operational typography, paper texture, severity stamps, and asymmetric briefing rails.

## Included behavior

- table of contents for SEV-1, SEV-2, and SEV-3 runbooks
- full-text search across runbook metadata and Markdown source
- severity filtering and keyboard `/` search focus
- responsive browser-only HTML, CSS, and JavaScript
- safe Markdown rendering through DOM construction and `textContent`; no Markdown is assigned through `innerHTML`
- runtime-resource refresh through the version-pinned Platform Runtime SDK

## Build and local preview

```bash
python3 build.py
python3 -m http.server 8080
```

Open `http://localhost:8080/dist/`. Local preview reads seed Markdown from `resources/runbooks/`.

Validate the production artifact:

```bash
python3 ../../.agents/skills/site-app-manager/scripts/validate_artifact.py dist
```

## Platform setup

Set the API origin and create the resource-enabled app:

```bash
export SITE_APP_API_BASE_URL=http://localhost:3000
python3 ../../.agents/skills/site-app-manager/scripts/platform_api.py create \
  --name "Incident Field Handbook" \
  --slug incident-field-handbook \
  --capability resources
```

Capture the returned `appId`, then create the three runtime resources:

```bash
python3 ../../.agents/skills/site-app-manager/scripts/platform_api.py resource-put --app-id APP_ID --path runbooks/sev-1.md --file resources/runbooks/sev-1.md --create
python3 ../../.agents/skills/site-app-manager/scripts/platform_api.py resource-put --app-id APP_ID --path runbooks/sev-2.md --file resources/runbooks/sev-2.md --create
python3 ../../.agents/skills/site-app-manager/scripts/platform_api.py resource-put --app-id APP_ID --path runbooks/sev-3.md --file resources/runbooks/sev-3.md --create
python3 ../../.agents/skills/site-app-manager/scripts/platform_api.py upload --app-id APP_ID --artifact dist --manifest manifest.json
```

Open the returned draft URL directly. `Platform.connect()` resolves its deployment context without query parameters or management API discovery. Test every runbook and search before explicitly publishing the returned version.

## Immediate Markdown update

Fetch the current source and ETag:

```bash
python3 ../../.agents/skills/site-app-manager/scripts/platform_api.py resource-get \
  --app-id APP_ID \
  --path runbooks/sev-2.md \
  --output /tmp/sev-2.md
```

Edit the fetched file, then use the returned ETag as the update precondition:

```bash
python3 ../../.agents/skills/site-app-manager/scripts/platform_api.py resource-put \
  --app-id APP_ID \
  --path runbooks/sev-2.md \
  --file /tmp/sev-2.md \
  --etag '"CURRENT_ETAG"'
```

Select **Refresh** in the handbook. The updated runbook appears immediately without rebuilding or publishing the application bundle. A `412` response means another revision won; fetch the latest resource and ETag, merge deliberately, and retry.

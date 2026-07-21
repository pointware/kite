# Static artifact contract

## Package shape

- Supply a directory or ZIP archive whose root contains `index.html`.
- Use relative POSIX paths. Reject absolute paths, `..` segments, backslashes, symbolic links, and duplicate ZIP entries.
- Include browser-consumable files only: HTML, CSS, JavaScript, JSON, Markdown, images, icons, fonts, source maps, and plain text.
- Exclude source-only manifests, dependency folders, server code, executables, archives nested inside the artifact, environment files, and credentials.

## Runtime constraints

- Resolve assets and navigation relative to the deployed origin.
- Embed the exact SDK path declared by the manifest when runtime APIs are used. Use `1.1.0` for LLM apps; existing data-only artifacts may remain on `1.0.0`.
- Do not call management APIs or construct raw runtime API URLs in application code.
- Do not include LLM gateway URLs, credentials, local fixtures, or `.site-app` state in the artifact.
- Avoid external scripts, styles, fonts, frames, and network dependencies so the bundle operates under the platform CSP.
- Keep mutable business content in the resource API. Bundled `.json` and `.md` files are immutable with the app version.
- Sanitize Markdown-generated HTML before inserting it into the DOM.

## Validation

Run:

```bash
python3 scripts/validate_artifact.py <directory-or-zip>
```

Defaults:

- maximum single file: 10 MiB
- maximum total uncompressed size: 8 MiB for the POC JSON upload transport
- maximum files: 500

Override these only to match an explicit platform limit. Treat any reported error as upload-blocking.

## Download and re-upload

- A downloaded version ZIP contains only the immutable artifact files. It does not contain the app manifest, records, runtime resources, or app-scoped user files.
- Keep the entrypoint at the ZIP root while editing locally.
- Re-upload the ZIP against the version it was downloaded from. The platform reuses that base version's manifest and replaces only its `files` list with the validated ZIP entries.
- A successful re-upload always creates a new immutable draft version. It never changes the downloaded version or the production pointer.

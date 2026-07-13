from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


SKILL_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = SKILL_ROOT / "scripts"
sys.path.insert(0, str(SCRIPTS))

from validate_artifact import validate_artifact  # noqa: E402


class ArtifactValidationTest(unittest.TestCase):
    def test_valid_directory_and_zip(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / "dist"
            root.mkdir()
            (root / "index.html").write_text("<main>안녕하세요</main>", encoding="utf-8")
            (root / "app.js").write_text("console.log('ok')", encoding="utf-8")
            self.assertTrue(validate_artifact(root).valid)

            archive = Path(temporary) / "dist.zip"
            with zipfile.ZipFile(archive, "w") as handle:
                handle.write(root / "index.html", "index.html")
                handle.write(root / "app.js", "app.js")
            self.assertTrue(validate_artifact(archive).valid)

    def test_rejects_invalid_json_and_external_dependency(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "index.html").write_text(
                '<script src="https://cdn.example/app.js"></script>', encoding="utf-8"
            )
            (root / "data.json").write_text("{broken", encoding="utf-8")
            result = validate_artifact(root)
            self.assertFalse(result.valid)
            self.assertTrue(any("external runtime dependency" in error for error in result.errors))
            self.assertTrue(any("invalid JSON" in error for error in result.errors))


class ApiHandler(BaseHTTPRequestHandler):
    seen: list[dict[str, object]] = []

    def _capture(self) -> bytes:
        content_length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(content_length)
        self.__class__.seen.append(
            {"method": self.command, "path": self.path, "headers": dict(self.headers), "body": body}
        )
        return body

    def _json(self, status: int, payload: dict[str, object], *, etag: str | None = None) -> None:
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        if etag:
            self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802
        self._capture()
        if self.path.endswith("/records/import"):
            self._json(201, {"imported": 2})
        else:
            self._json(201, {"appId": "app-1"})

    def do_GET(self) -> None:  # noqa: N802
        self._capture()
        self._json(200, {"title": "catalog"}, etag='"rev-1"')

    def do_PUT(self) -> None:  # noqa: N802
        self._capture()
        if self.headers.get("If-Match") == '"stale"':
            self._json(
                412,
                {"code": "ETAG_MISMATCH", "message": "resource changed", "details": {"currentEtag": '"rev-1"'}},
            )
        else:
            self._json(200, {"revisionId": "rev-2"}, etag='"rev-2"')

    def log_message(self, _format: str, *_args: object) -> None:
        pass


class ApiCliTest(unittest.TestCase):
    def setUp(self) -> None:
        ApiHandler.seen = []
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), ApiHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def _run(self, *arguments: str) -> dict[str, object]:
        completed = subprocess.run(
            [sys.executable, str(SCRIPTS / "platform_api.py"), "--base-url", self.base_url, *arguments],
            check=True,
            capture_output=True,
            text=True,
        )
        return json.loads(completed.stdout)

    def _run_failure(self, *arguments: str) -> dict[str, object]:
        completed = subprocess.run(
            [sys.executable, str(SCRIPTS / "platform_api.py"), "--base-url", self.base_url, *arguments],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(0, completed.returncode)
        self.assertEqual("", completed.stdout)
        return json.loads(completed.stderr)

    def test_create_app(self) -> None:
        result = self._run(
            "create", "--name", "Catalog", "--slug", "catalog", "--capability", "resources"
        )
        self.assertEqual(201, result["status"])
        request = ApiHandler.seen[-1]
        self.assertEqual("POST", request["method"])
        self.assertEqual("/v1/apps", request["path"])
        payload = json.loads(request["body"])
        self.assertTrue(payload["capabilities"]["resources"]["enabled"])

    def test_resource_get_and_etag_put(self) -> None:
        fetched = self._run("resource-get", "--app-id", "app-1", "--path", "content/catalog.json")
        self.assertEqual('"rev-1"', fetched["etag"])

        with tempfile.TemporaryDirectory() as temporary:
            resource = Path(temporary) / "catalog.json"
            resource.write_text('{"title":"updated"}', encoding="utf-8")
            updated = self._run(
                "resource-put",
                "--app-id", "app-1",
                "--path", "content/catalog.json",
                "--file", str(resource),
                "--etag", fetched["etag"],
            )
        self.assertEqual('"rev-2"', updated["etag"])
        request = ApiHandler.seen[-1]
        self.assertEqual("PUT", request["method"])
        self.assertEqual('"rev-1"', request["headers"]["If-Match"])
        self.assertEqual("application/json", request["headers"]["Content-Type"])

    def test_etag_conflict_has_actionable_error(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            resource = Path(temporary) / "catalog.json"
            resource.write_text('{"title":"updated"}', encoding="utf-8")
            failed = self._run_failure(
                "resource-put",
                "--app-id", "app-1",
                "--path", "content/catalog.json",
                "--file", str(resource),
                "--etag", '"stale"',
            )
        error = failed["error"]
        self.assertEqual(412, error["status"])
        self.assertEqual("ETAG_MISMATCH", error["code"])
        self.assertIn("fetch the latest resource", error["hint"])
        self.assertEqual("/v1/apps/app-1/resources/content%2Fcatalog.json", error["path"])

    def test_records_import_validates_and_posts_csv(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            csv_path = Path(temporary) / "records.csv"
            csv_path.write_text("\ufeffname,severity\n\"API, Gateway\",SEV-1\nWorker,SEV-2\n", encoding="utf-8")
            result = self._run("records-import", "--app-id", "app-1", "--csv", str(csv_path))
        self.assertEqual(2, result["body"]["imported"])
        request = ApiHandler.seen[-1]
        self.assertEqual("/v1/apps/app-1/records/import", request["path"])
        payload = json.loads(request["body"])
        self.assertTrue(payload["csv"].startswith("name,severity"))

    def test_upload_publish_and_restore(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            artifact = root / "dist"
            artifact.mkdir()
            (artifact / "index.html").write_text("<main>ok</main>", encoding="utf-8")
            manifest = root / "manifest.json"
            manifest.write_text(
                json.dumps(
                    {
                        "contractVersion": "1",
                        "name": "Catalog",
                        "slug": "catalog",
                        "entrypoint": "index.html",
                        "files": ["index.html"],
                        "capabilities": {
                            "records": {"enabled": False},
                            "resources": {"enabled": True},
                        },
                    }
                ),
                encoding="utf-8",
            )
            self._run(
                "upload", "--app-id", "app-1", "--artifact", str(artifact), "--manifest", str(manifest)
            )
        upload_request = ApiHandler.seen[-1]
        upload_payload = json.loads(upload_request["body"])
        self.assertEqual("index.html", upload_payload["files"][0]["path"])
        self.assertIn("contentBase64", upload_payload["files"][0])

        self._run("publish", "--app-id", "app-1", "--version-id", "version-1")
        self.assertEqual("/v1/apps/app-1/versions/version-1/publish", ApiHandler.seen[-1]["path"])

        self._run(
            "resource-restore",
            "--app-id", "app-1",
            "--path", "docs/help.md",
            "--revision-id", "revision-1",
            "--etag", '"rev-1"',
        )
        self.assertEqual(
            "/v1/apps/app-1/resources/docs%2Fhelp.md/revisions/revision-1/restore",
            ApiHandler.seen[-1]["path"],
        )
        self.assertEqual('"rev-1"', ApiHandler.seen[-1]["headers"]["If-Match"])

    def test_upload_rejects_manifest_artifact_mismatch_locally(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            artifact = root / "dist"
            artifact.mkdir()
            (artifact / "index.html").write_text("<main>ok</main>", encoding="utf-8")
            manifest = root / "manifest.json"
            manifest.write_text(
                json.dumps(
                    {
                        "contractVersion": "1",
                        "name": "Catalog",
                        "slug": "catalog",
                        "entrypoint": "index.html",
                        "files": ["index.html", "missing.js"],
                        "capabilities": {
                            "records": {"enabled": False},
                            "resources": {"enabled": True},
                        },
                    }
                ),
                encoding="utf-8",
            )
            failed = self._run_failure(
                "upload", "--app-id", "app-1", "--artifact", str(artifact), "--manifest", str(manifest)
            )
        self.assertIn("manifest files must exactly match", failed["error"]["message"])


if __name__ == "__main__":
    unittest.main()

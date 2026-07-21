from __future__ import annotations

import base64
import json
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

SKILL_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = SKILL_ROOT / "scripts"
sys.path.insert(0, str(SCRIPTS))

from dev_server import create_server  # noqa: E402


class LocalDevServerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.artifact = self.root / "dist"
        self.artifact.mkdir()
        (self.artifact / "index.html").write_text(
            '<script src="/__platform/sdk/1.0.0/platform-runtime.js" defer></script>'
            '<script src="app.js" defer></script><main>Local app</main>',
            encoding="utf-8",
        )
        (self.artifact / "app.js").write_text("Platform.connect();", encoding="utf-8")
        self.manifest = self.root / "manifest.json"
        self.manifest.write_text(
            json.dumps(
                {
                    "contractVersion": "1",
                    "name": "Local Inventory",
                    "slug": "local-inventory",
                    "entrypoint": "index.html",
                    "files": ["index.html", "app.js"],
                    "capabilities": {
                        "records": {"enabled": True},
                        "resources": {"enabled": True},
                        "files": {
                            "enabled": True,
                            "maxFileBytes": 1024,
                            "allowedContentTypes": ["text/plain"],
                        },
                    },
                    "runtime": {"sdkVersion": "1.0.0"},
                    "recordSchema": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["name", "quantity", "active"],
                        "properties": {
                            "name": {"type": "string", "minLength": 1},
                            "quantity": {"type": "integer", "minimum": 0},
                            "active": {"type": "boolean"},
                        },
                    },
                }
            ),
            encoding="utf-8",
        )
        self.seed = self.root / "seed.csv"
        self.seed.write_text("name,quantity,active\nKeyboard,2,true\n", encoding="utf-8")
        self.resource = self.root / "catalog.json"
        self.resource.write_text('{"title":"Local catalog"}\n', encoding="utf-8")
        self.data_file = self.root / "local-records.json"
        self.llm_fixture = None
        self.server = None
        self.thread = None

    def tearDown(self) -> None:
        self._stop()
        self.temporary.cleanup()

    def _start(self, *, reset: bool = False) -> None:
        self.server = create_server(
            self.artifact,
            self.manifest,
            "127.0.0.1",
            0,
            self.data_file,
            self.seed,
            [f"content/catalog.json={self.resource}"],
            reset,
            self.llm_fixture,
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def _stop(self) -> None:
        if self.server is not None:
            self.server.shutdown()
            self.server.server_close()
            self.thread.join()
            self.server = None
            self.thread = None

    def _request(self, method: str, path: str, payload: object | None = None):
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        request = Request(
            self.base_url + path,
            data=body,
            method=method,
            headers={"Content-Type": "application/json"} if body is not None else {},
        )
        return urlopen(request)

    def test_serves_platform_context_sdk_static_files_and_resources(self) -> None:
        self._start()
        with self._request("GET", "/sites/local-inventory/__platform/context") as response:
            context = json.load(response)
        self.assertEqual("local", context["environment"])
        self.assertTrue(context["capabilities"]["records"]["enabled"])

        with self._request("GET", "/__platform/sdk/1.0.0/platform-runtime.js") as response:
            self.assertIn("global.Platform", response.read().decode("utf-8"))
        with self._request("GET", "/sites/local-inventory/") as response:
            self.assertIn("Local app", response.read().decode("utf-8"))
            self.assertIn("default-src 'self'", response.headers["Content-Security-Policy"])
        with self._request("GET", f"/v1/runtime/apps/{context['appId']}/resources/content/catalog.json") as response:
            self.assertEqual({"title": "Local catalog"}, json.load(response))
            self.assertTrue(response.headers["ETag"].startswith('"'))

    def test_persists_record_crud_without_upload(self) -> None:
        self._start()
        with self._request("GET", "/sites/local-inventory/__platform/context") as response:
            app_id = json.load(response)["appId"]
        records_path = f"/v1/runtime/apps/{app_id}/records"
        with self._request("GET", records_path) as response:
            self.assertEqual(1, json.load(response)["total"])
        with self._request("POST", records_path, {"name": "Mouse", "quantity": 5, "active": True}) as response:
            created = json.load(response)
        with self._request("PATCH", f"{records_path}/{created['id']}", {"quantity": 8}) as response:
            self.assertEqual(8, json.load(response)["data"]["quantity"])

        self._stop()
        self._start()
        with self._request("GET", records_path) as response:
            persisted = json.load(response)
        self.assertEqual(2, persisted["total"])
        self.assertTrue(any(row["data"]["quantity"] == 8 for row in persisted["items"]))

        with self.assertRaises(HTTPError) as caught:
            self._request("POST", records_path, {"name": "Broken", "quantity": -1, "active": True})
        self.assertEqual(422, caught.exception.code)

    def test_persists_user_files_without_upload(self) -> None:
        self._start()
        with self._request("GET", "/sites/local-inventory/__platform/context") as response:
            app_id = json.load(response)["appId"]
        files_path = f"/v1/runtime/apps/{app_id}/files"
        with self._request(
            "POST",
            files_path,
            {"name": "note.txt", "contentType": "text/plain", "contentBase64": base64.b64encode(b"hello").decode("ascii")},
        ) as response:
            created = json.load(response)

        self._stop()
        self._start()
        with self._request("GET", files_path) as response:
            files = json.load(response)
        self.assertEqual([created["id"]], [file["id"] for file in files])
        with self._request("GET", f"{files_path}/{created['id']}") as response:
            self.assertEqual(b"hello", response.read())
            self.assertEqual("note.txt", response.headers["X-File-Name"])

    def test_rejects_manifest_without_the_runtime_sdk_contract(self) -> None:
        manifest = json.loads(self.manifest.read_text(encoding="utf-8"))
        manifest.pop("runtime")
        self.manifest.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "runtime SDK 1.0.0"):
            create_server(self.artifact, self.manifest, "127.0.0.1", 0)

    def test_bundled_sdk_matches_the_platform_runtime(self) -> None:
        repository_root = SKILL_ROOT.parents[2]
        platform_source = (repository_root / "apps/api/src/platform-runtime.ts").read_text(encoding="utf-8")
        expected = platform_source.split("String.raw`", 1)[1].rsplit("`;", 1)[0]
        bundled = (SCRIPTS / "platform-runtime.js").read_text(encoding="utf-8")
        self.assertEqual(expected, bundled)

        platform_source_v1_1 = (repository_root / "apps/api/src/platform-runtime-v1-1.ts").read_text(encoding="utf-8")
        expected_v1_1 = platform_source_v1_1.split("String.raw`", 1)[1].rsplit("`;", 1)[0]
        bundled_v1_1 = (SCRIPTS / "platform-runtime-1.1.0.js").read_text(encoding="utf-8")
        self.assertEqual(expected_v1_1, bundled_v1_1)

    def test_serves_the_sdk_version_declared_by_the_manifest(self) -> None:
        manifest = json.loads(self.manifest.read_text(encoding="utf-8"))
        manifest["runtime"]["sdkVersion"] = "1.1.0"
        self.manifest.write_text(json.dumps(manifest), encoding="utf-8")
        (self.artifact / "index.html").write_text(
            '<script src="/__platform/sdk/1.1.0/platform-runtime.js" defer></script>'
            '<script src="app.js" defer></script><main>Local app</main>',
            encoding="utf-8",
        )

        self._start()

        with self._request("GET", "/__platform/sdk/1.1.0/platform-runtime.js") as response:
            source = response.read().decode("utf-8")
        self.assertIn('var VERSION = "1.1.0"', source)
        self.assertIn("llm: Object.freeze", source)

    def test_llm_fixture_lists_models_and_consumes_responses_once_in_order(self) -> None:
        self._use_llm_runtime([
            {"status": 200, "body": {"id": "resp_1", "object": "response", "output": []}},
            {"status": 200, "body": {"id": "resp_2", "object": "response", "output": []}},
            {"status": 429, "error": {"type": "rate_limit_error", "code": "rate_limit_exceeded", "message": "mock limit"}},
        ])
        self._start()
        with self._request("GET", "/sites/local-inventory/__platform/context") as response:
            app_id = json.load(response)["appId"]
        models_path = f"/v1/runtime/apps/{app_id}/llm/models"
        responses_path = f"/v1/runtime/apps/{app_id}/llm/responses"

        for _ in range(2):
            with self._request("GET", models_path) as response:
                self.assertEqual(["mock-model"], [model["id"] for model in json.load(response)["data"]])
        with self._request("POST", responses_path, {"model": "mock-model", "input": "first"}) as response:
            self.assertEqual("resp_1", json.load(response)["id"])
        with self._request("POST", responses_path, {"model": "mock-model", "input": "second"}) as response:
            self.assertEqual("resp_2", json.load(response)["id"])
        with self.assertRaises(HTTPError) as upstream_error:
            self._request("POST", responses_path, {"model": "mock-model", "input": "third"})
        self.assertEqual(429, upstream_error.exception.code)
        self.assertEqual("LLM_GATEWAY_ERROR", json.load(upstream_error.exception)["code"])
        with self.assertRaises(HTTPError) as exhausted:
            self._request("POST", responses_path, {"model": "mock-model", "input": "fourth"})
        self.assertEqual(409, exhausted.exception.code)
        self.assertEqual("LLM_MOCK_EXHAUSTED", json.load(exhausted.exception)["code"])

        self._stop()
        self._start()
        with self._request("POST", responses_path, {"model": "mock-model", "input": "after restart"}) as response:
            self.assertEqual("resp_1", json.load(response)["id"])

    def test_llm_fixture_consumption_is_thread_safe(self) -> None:
        self._use_llm_runtime([
            {"status": 200, "body": {"id": f"resp_{index}", "object": "response", "output": []}}
            for index in range(8)
        ])
        self._start()
        app_id = self.server.state.app_id
        path = f"/v1/runtime/apps/{app_id}/llm/responses"

        def consume(index: int) -> str:
            with self._request("POST", path, {"model": "mock-model", "input": str(index)}) as response:
                return json.load(response)["id"]

        with ThreadPoolExecutor(max_workers=8) as executor:
            consumed = list(executor.map(consume, range(8)))
        self.assertEqual({f"resp_{index}" for index in range(8)}, set(consumed))

    def _use_llm_runtime(self, responses: list[dict[str, object]]) -> None:
        manifest = json.loads(self.manifest.read_text(encoding="utf-8"))
        manifest["runtime"]["sdkVersion"] = "1.1.0"
        self.manifest.write_text(json.dumps(manifest), encoding="utf-8")
        (self.artifact / "index.html").write_text(
            '<script src="/__platform/sdk/1.1.0/platform-runtime.js" defer></script>'
            '<script src="app.js" defer></script><main>Local app</main>',
            encoding="utf-8",
        )
        self.llm_fixture = self.root / "llm-fixture.json"
        self.llm_fixture.write_text(
            json.dumps({"models": ["mock-model"], "responses": responses}),
            encoding="utf-8",
        )


if __name__ == "__main__":
    unittest.main()

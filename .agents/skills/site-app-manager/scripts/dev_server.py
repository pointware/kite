#!/usr/bin/env python3
"""Serve a Site App locally with persistent data and deterministic LLM fixtures."""

from __future__ import annotations

import argparse
import base64
import binascii
import csv
import hashlib
import json
import mimetypes
import os
import re
import threading
from datetime import date, datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlparse
from uuid import NAMESPACE_URL, uuid4, uuid5

from validate_artifact import validate_artifact

RUNTIME_SOURCES = {
    "1.0.0": Path(__file__).with_name("platform-runtime.js"),
    "1.1.0": Path(__file__).with_name("platform-runtime-1.1.0.js"),
}
SLUG_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
MAX_BODY_BYTES = 1024 * 1024
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_REQUEST_BYTES = 7 * 1024 * 1024
CSP = (
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
    "script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'"
)


class LocalDevError(Exception):
    def __init__(self, status: int, code: str, message: str, details: object | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details


class LlmFixture:
    def __init__(self, path: Path):
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("LLM fixture must be a JSON object")
        models = payload.get("models")
        responses = payload.get("responses")
        if not isinstance(models, list) or not models or not all(isinstance(model, str) and model for model in models):
            raise ValueError("LLM fixture models must be a non-empty string array")
        if not isinstance(responses, list):
            raise ValueError("LLM fixture responses must be an array")
        for index, response in enumerate(responses):
            if not isinstance(response, dict):
                raise ValueError(f"LLM fixture response {index} must be an object")
            status = response.get("status", 200)
            if not isinstance(status, int) or not 200 <= status <= 599:
                raise ValueError(f"LLM fixture response {index} has an invalid status")
            if ("body" in response) == ("error" in response):
                raise ValueError(f"LLM fixture response {index} requires exactly one of body or error")
            if "error" in response and not isinstance(response["error"], dict):
                raise ValueError(f"LLM fixture response {index} error must be an object")
        self.models = list(dict.fromkeys(models))
        self.responses = responses
        self.index = 0
        self.lock = threading.Lock()

    def list_models(self) -> dict[str, Any]:
        return {"object": "list", "data": [{"id": model, "object": "model"} for model in self.models]}

    def consume(self) -> tuple[int, object]:
        with self.lock:
            if self.index >= len(self.responses):
                raise LocalDevError(409, "LLM_MOCK_EXHAUSTED", "LLM fixture responses are exhausted; add the expected call")
            response = _json_copy(self.responses[self.index])
            self.index += 1
        status = response.get("status", 200)
        if "body" in response:
            return status, response["body"]
        error = response["error"]
        upstream = {
            key: error[key]
            for key in ("type", "code", "param")
            if isinstance(error.get(key), str) or error.get(key) is None and key in error
        }
        return status, {
            "code": "LLM_GATEWAY_ERROR",
            "message": "LLM gateway 요청에 실패함",
            "details": {"upstream": upstream},
        }


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _json_copy(value: Any) -> Any:
    return json.loads(json.dumps(value, ensure_ascii=False))


def _safe_resource_path(value: str) -> str:
    if "\\" in value or value.startswith("/"):
        raise ValueError("resource path must be a relative POSIX path")
    parts = value.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise ValueError("resource path contains an empty, dot, or parent segment")
    if not value.endswith((".json", ".md")):
        raise ValueError("resource path must end in .json or .md")
    return value


def _load_manifest(path: Path, artifact: Path) -> dict[str, Any]:
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise ValueError("manifest must be a JSON object")
    slug = manifest.get("slug")
    if not isinstance(slug, str) or not SLUG_PATTERN.fullmatch(slug):
        raise ValueError("manifest slug must use lowercase letters, numbers, and hyphens")
    entrypoint = manifest.get("entrypoint")
    files = manifest.get("files")
    if not isinstance(entrypoint, str) or not isinstance(files, list) or not all(isinstance(item, str) for item in files):
        raise ValueError("manifest entrypoint and files are required")
    actual = {
        candidate.relative_to(artifact).as_posix()
        for candidate in artifact.rglob("*")
        if candidate.is_file()
    }
    if set(files) != actual or entrypoint not in actual:
        raise ValueError("manifest files must exactly match the local artifact")
    capabilities = manifest.get("capabilities")
    if not isinstance(capabilities, dict):
        raise ValueError("manifest capabilities are required")
    data_enabled = any(
        isinstance(capabilities.get(name), dict) and capabilities[name].get("enabled") is True
        for name in ("records", "resources", "files")
    )
    runtime = manifest.get("runtime")
    if data_enabled and not isinstance(runtime, dict):
        raise ValueError("data capabilities require runtime SDK 1.0.0 or 1.1.0")
    if runtime is not None and not isinstance(runtime, dict):
        raise ValueError("manifest runtime must be an object")
    if isinstance(runtime, dict):
        runtime_version = runtime.get("sdkVersion")
        if runtime_version not in RUNTIME_SOURCES:
            raise ValueError("runtime sdkVersion must be 1.0.0 or 1.1.0")
        runtime_path = f"/__platform/sdk/{runtime_version}/platform-runtime.js"
        if runtime_path not in (artifact / entrypoint).read_text(encoding="utf-8"):
            raise ValueError(f"entrypoint must embed {runtime_path}")
    if capabilities.get("records", {}).get("enabled") is True and not isinstance(manifest.get("recordSchema"), dict):
        raise ValueError("records capability requires recordSchema")
    return manifest


def _allowed_types(rule: dict[str, Any]) -> list[str]:
    value = rule.get("type")
    if isinstance(value, str):
        return [value]
    if isinstance(value, list) and all(isinstance(item, str) for item in value):
        return value
    return []


def _matches_type(value: Any, expected: str) -> bool:
    return {
        "null": value is None,
        "string": isinstance(value, str),
        "number": isinstance(value, (int, float)) and not isinstance(value, bool),
        "integer": isinstance(value, int) and not isinstance(value, bool),
        "boolean": isinstance(value, bool),
        "object": isinstance(value, dict),
        "array": isinstance(value, list),
    }.get(expected, True)


def validate_record(schema: dict[str, Any], value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise LocalDevError(422, "INVALID_RECORD", "record must be a JSON object")
    properties = schema.get("properties", {})
    required = schema.get("required", [])
    if not isinstance(properties, dict) or not isinstance(required, list):
        raise LocalDevError(422, "INVALID_RECORD_SCHEMA", "record schema properties and required must be valid")
    missing = [name for name in required if name not in value]
    if missing:
        raise LocalDevError(422, "INVALID_RECORD", "record is missing required fields", {"fields": missing})
    if schema.get("additionalProperties") is False:
        extra = [name for name in value if name not in properties]
        if extra:
            raise LocalDevError(422, "INVALID_RECORD", "record contains unknown fields", {"fields": extra})
    for name, item in value.items():
        rule = properties.get(name)
        if not isinstance(rule, dict):
            continue
        types = _allowed_types(rule)
        if types and not any(_matches_type(item, expected) for expected in types):
            raise LocalDevError(422, "INVALID_RECORD", f"record field {name} has the wrong type", {"field": name})
        if "enum" in rule and item not in rule["enum"]:
            raise LocalDevError(422, "INVALID_RECORD", f"record field {name} is not an allowed value", {"field": name})
        if isinstance(item, str):
            if isinstance(rule.get("minLength"), int) and len(item) < rule["minLength"]:
                raise LocalDevError(422, "INVALID_RECORD", f"record field {name} is too short", {"field": name})
            if isinstance(rule.get("maxLength"), int) and len(item) > rule["maxLength"]:
                raise LocalDevError(422, "INVALID_RECORD", f"record field {name} is too long", {"field": name})
            if rule.get("format") == "date":
                try:
                    date.fromisoformat(item)
                except ValueError as error:
                    raise LocalDevError(422, "INVALID_RECORD", f"record field {name} must be an ISO date", {"field": name}) from error
        if isinstance(item, (int, float)) and not isinstance(item, bool):
            if isinstance(rule.get("minimum"), (int, float)) and item < rule["minimum"]:
                raise LocalDevError(422, "INVALID_RECORD", f"record field {name} is below minimum", {"field": name})
            if isinstance(rule.get("maximum"), (int, float)) and item > rule["maximum"]:
                raise LocalDevError(422, "INVALID_RECORD", f"record field {name} is above maximum", {"field": name})
    return _json_copy(value)


def _coerce_csv_value(raw: str, rule: dict[str, Any]) -> Any:
    types = _allowed_types(rule)
    if raw == "" and "null" in types:
        return None
    target = next((item for item in types if item != "null"), "string")
    if target == "integer":
        return int(raw)
    if target == "number":
        return float(raw)
    if target == "boolean":
        lowered = raw.lower()
        if lowered not in {"true", "false"}:
            raise ValueError(f"boolean CSV value must be true or false: {raw}")
        return lowered == "true"
    return raw


def _load_seed_records(path: Path | None, schema: dict[str, Any]) -> list[dict[str, Any]]:
    if path is None:
        return []
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        headers = reader.fieldnames or []
        if not headers or any(not header for header in headers) or len(headers) != len(set(headers)):
            raise ValueError("seed CSV requires unique non-empty headers")
        properties = schema.get("properties", {})
        records = []
        for number, row in enumerate(reader, start=2):
            try:
                value = {
                    key: _coerce_csv_value(raw or "", properties.get(key, {}))
                    for key, raw in row.items()
                    if key is not None
                }
                records.append(validate_record(schema, value))
            except (ValueError, LocalDevError) as error:
                raise ValueError(f"invalid seed CSV row {number}: {error}") from error
        return records


class LocalState:
    def __init__(self, manifest: dict[str, Any], data_file: Path, seeds: list[dict[str, Any]], reset: bool):
        self.manifest = manifest
        self.data_file = data_file
        self.app_id = str(uuid5(NAMESPACE_URL, f"site-app-local:{manifest['slug']}"))
        self.lock = threading.RLock()
        if reset and data_file.exists():
            data_file.unlink()
        if data_file.exists():
            payload = json.loads(data_file.read_text(encoding="utf-8"))
            if payload.get("slug") != manifest["slug"] or payload.get("appId") != self.app_id:
                raise ValueError("local data file belongs to a different app; use --reset or --data-file")
            self.records = payload.get("records", [])
            self.files = payload.get("files", [])
        else:
            self.records = []
            self.files = []
            for data in seeds:
                timestamp = _now()
                self.records.append({"id": str(uuid4()), "data": data, "createdAt": timestamp, "updatedAt": timestamp})
            self._persist()

    def _persist(self) -> None:
        self.data_file.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.data_file.with_suffix(self.data_file.suffix + ".tmp")
        temporary.write_text(
            json.dumps({"version": 1, "appId": self.app_id, "slug": self.manifest["slug"], "records": self.records, "files": self.files}, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        os.replace(temporary, self.data_file)

    def list_records(self, query: dict[str, list[str]]) -> dict[str, Any]:
        with self.lock:
            page = max(1, int(query.get("page", ["1"])[0]))
            page_size = min(100, max(1, int(query.get("pageSize", ["20"])[0])))
            search = query.get("q", [""])[0].casefold()
            rows = [row for row in self.records if not search or search in json.dumps(row["data"], ensure_ascii=False).casefold()]
            sort = query.get("sort", [""])[0]
            allowed = self.manifest.get("recordSchema", {}).get("properties", {})
            if sort in allowed:
                rows.sort(key=lambda row: (row["data"].get(sort) is None, str(row["data"].get(sort, "")).casefold()), reverse=query.get("direction", ["asc"])[0] == "desc")
            else:
                rows = list(reversed(rows))
            start = (page - 1) * page_size
            return {"items": _json_copy(rows[start:start + page_size]), "page": page, "pageSize": page_size, "total": len(rows)}

    def get_record(self, record_id: str) -> dict[str, Any]:
        with self.lock:
            for row in self.records:
                if row["id"] == record_id:
                    return _json_copy(row)
        raise LocalDevError(404, "NOT_FOUND", "record was not found")

    def create_record(self, data: Any) -> dict[str, Any]:
        checked = validate_record(self.manifest["recordSchema"], data)
        with self.lock:
            timestamp = _now()
            row = {"id": str(uuid4()), "data": checked, "createdAt": timestamp, "updatedAt": timestamp}
            self.records.append(row)
            self._persist()
            return _json_copy(row)

    def update_record(self, record_id: str, patch: Any) -> dict[str, Any]:
        if not isinstance(patch, dict):
            raise LocalDevError(422, "INVALID_RECORD", "record patch must be a JSON object")
        with self.lock:
            for row in self.records:
                if row["id"] == record_id:
                    row["data"] = validate_record(self.manifest["recordSchema"], {**row["data"], **patch})
                    row["updatedAt"] = _now()
                    self._persist()
                    return _json_copy(row)
        raise LocalDevError(404, "NOT_FOUND", "record was not found")

    def delete_record(self, record_id: str) -> None:
        with self.lock:
            for index, row in enumerate(self.records):
                if row["id"] == record_id:
                    self.records.pop(index)
                    self._persist()
                    return
        raise LocalDevError(404, "NOT_FOUND", "record was not found")

    def list_files(self) -> list[dict[str, Any]]:
        with self.lock:
            return [
                {key: value for key, value in file.items() if key != "contentBase64"}
                for file in reversed(self.files)
            ]

    def create_file(self, payload: Any) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise LocalDevError(422, "INVALID_FILE", "file upload must be a JSON object")
        name = payload.get("name")
        content_type = payload.get("contentType")
        encoded = payload.get("contentBase64")
        if not isinstance(name, str) or not name or len(name) > 255 or "\n" in name or "\r" in name:
            raise LocalDevError(422, "INVALID_FILE", "file name is invalid")
        if not isinstance(content_type, str) or not isinstance(encoded, str):
            raise LocalDevError(422, "INVALID_FILE", "contentType and contentBase64 are required")
        capability = self.manifest["capabilities"].get("files", {})
        normalized_type = content_type.split(";", 1)[0].strip().lower()
        allowed = capability.get("allowedContentTypes", ["image/png", "image/jpeg", "application/pdf", "text/plain"])
        if normalized_type not in allowed:
            raise LocalDevError(415, "UNSUPPORTED_FILE_TYPE", "file MIME type is not allowed")
        try:
            content = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as error:
            raise LocalDevError(422, "INVALID_FILE", "contentBase64 is invalid") from error
        maximum = min(int(capability.get("maxFileBytes", MAX_FILE_BYTES)), MAX_FILE_BYTES)
        if len(content) > maximum:
            raise LocalDevError(413, "FILE_TOO_LARGE", f"file exceeds {maximum} bytes")
        with self.lock:
            file = {
                "id": str(uuid4()),
                "name": name,
                "contentType": normalized_type,
                "sizeBytes": len(content),
                "createdAt": _now(),
                "contentBase64": base64.b64encode(content).decode("ascii"),
            }
            self.files.append(file)
            self._persist()
            return {key: value for key, value in file.items() if key != "contentBase64"}

    def get_file(self, file_id: str) -> tuple[dict[str, Any], bytes]:
        with self.lock:
            for file in self.files:
                if file["id"] == file_id:
                    metadata = {key: value for key, value in file.items() if key != "contentBase64"}
                    return _json_copy(metadata), base64.b64decode(file["contentBase64"])
        raise LocalDevError(404, "NOT_FOUND", "file was not found")


class LocalDevServer(ThreadingHTTPServer):
    def __init__(
        self,
        address: tuple[str, int],
        artifact: Path,
        manifest: dict[str, Any],
        state: LocalState,
        resources: dict[str, Path],
        llm_fixture: LlmFixture | None,
    ):
        super().__init__(address, LocalDevHandler)
        self.artifact = artifact.resolve()
        self.manifest = manifest
        self.state = state
        self.resources = resources
        runtime_version = manifest.get("runtime", {}).get("sdkVersion", "1.0.0")
        self.runtime_path = f"/__platform/sdk/{runtime_version}/platform-runtime.js"
        self.runtime_source = RUNTIME_SOURCES[runtime_version].read_bytes()
        self.llm_fixture = llm_fixture


class LocalDevHandler(BaseHTTPRequestHandler):
    server: LocalDevServer

    def do_GET(self) -> None:  # noqa: N802
        self._dispatch("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._dispatch("POST")

    def do_PATCH(self) -> None:  # noqa: N802
        self._dispatch("PATCH")

    def do_DELETE(self) -> None:  # noqa: N802
        self._dispatch("DELETE")

    def _dispatch(self, method: str) -> None:
        try:
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            if method == "GET" and path == "/":
                self.send_response(302)
                self.send_header("Location", f"/sites/{self.server.manifest['slug']}/")
                self.end_headers()
                return
            if method == "GET" and path == self.server.runtime_path:
                self._bytes(200, self.server.runtime_source, "text/javascript; charset=utf-8", {"Cache-Control": "public, max-age=31536000, immutable"})
                return
            context_path = f"/sites/{self.server.manifest['slug']}/__platform/context"
            if method == "GET" and path in {context_path, f"/v1/runtime/sites/{self.server.manifest['slug']}"}:
                self._json(200, self._context())
                return
            prefix = f"/v1/runtime/apps/{self.server.state.app_id}"
            if path == f"{prefix}/records" or path.startswith(f"{prefix}/records/"):
                self._records(method, path, parsed.query, prefix)
                return
            if method == "GET" and path.startswith(f"{prefix}/resources/"):
                self._resource(path[len(f"{prefix}/resources/"):])
                return
            if path == f"{prefix}/files" or path.startswith(f"{prefix}/files/"):
                self._files(method, path, prefix)
                return
            if path == f"{prefix}/llm/models" or path == f"{prefix}/llm/responses":
                self._llm(method, path, prefix)
                return
            site_prefix = f"/sites/{self.server.manifest['slug']}"
            if method == "GET" and (path == site_prefix or path.startswith(site_prefix + "/")):
                relative = path[len(site_prefix):].lstrip("/") or self.server.manifest["entrypoint"]
                self._static(relative)
                return
            raise LocalDevError(404, "NOT_FOUND", "local development route was not found")
        except LocalDevError as error:
            self._json(error.status, {"code": error.code, "message": error.message, "details": error.details})
        except (ValueError, json.JSONDecodeError) as error:
            self._json(400, {"code": "INVALID_REQUEST", "message": str(error)})

    def _context(self) -> dict[str, Any]:
        return {
            "appId": self.server.state.app_id,
            "slug": self.server.manifest["slug"],
            "environment": "local",
            "versionId": "local",
            "capabilities": self.server.manifest["capabilities"],
            "recordSchema": self.server.manifest.get("recordSchema"),
        }

    def _records(self, method: str, path: str, query: str, prefix: str) -> None:
        if self.server.manifest["capabilities"].get("records", {}).get("enabled") is not True:
            raise LocalDevError(409, "CAPABILITY_DISABLED", "records capability is disabled")
        collection = f"{prefix}/records"
        record_id = path[len(collection):].lstrip("/")
        if method == "GET" and not record_id:
            self._json(200, self.server.state.list_records(parse_qs(query)))
        elif method == "GET" and record_id:
            self._json(200, self.server.state.get_record(record_id))
        elif method == "POST" and not record_id:
            self._json(201, self.server.state.create_record(self._request_json()))
        elif method == "PATCH" and record_id:
            self._json(200, self.server.state.update_record(record_id, self._request_json()))
        elif method == "DELETE" and record_id:
            self.server.state.delete_record(record_id)
            self.send_response(204)
            self.end_headers()
        else:
            raise LocalDevError(405, "METHOD_NOT_ALLOWED", "record method is not supported")

    def _resource(self, raw_path: str) -> None:
        if self.server.manifest["capabilities"].get("resources", {}).get("enabled") is not True:
            raise LocalDevError(409, "CAPABILITY_DISABLED", "resources capability is disabled")
        path = _safe_resource_path(raw_path)
        source = self.server.resources.get(path)
        if source is None or not source.is_file():
            raise LocalDevError(404, "NOT_FOUND", "resource was not found")
        body = source.read_bytes()
        if len(body) > MAX_BODY_BYTES:
            raise LocalDevError(413, "RESOURCE_TOO_LARGE", "resource exceeds 1 MiB")
        if path.endswith(".json"):
            json.loads(body.decode("utf-8"))
            content_type = "application/json"
        else:
            body.decode("utf-8")
            content_type = "text/markdown; charset=utf-8"
        etag = '"' + hashlib.sha256(body).hexdigest() + '"'
        self._bytes(200, body, content_type, {"ETag": etag, "Cache-Control": "no-cache, must-revalidate"})

    def _files(self, method: str, path: str, prefix: str) -> None:
        if self.server.manifest["capabilities"].get("files", {}).get("enabled") is not True:
            raise LocalDevError(409, "CAPABILITY_DISABLED", "files capability is disabled")
        collection = f"{prefix}/files"
        file_id = path[len(collection):].lstrip("/")
        if method == "GET" and not file_id:
            self._json(200, self.server.state.list_files())
        elif method == "POST" and not file_id:
            self._json(201, self.server.state.create_file(self._request_json()))
        elif method == "GET" and file_id:
            file, body = self.server.state.get_file(file_id)
            encoded_name = quote(file["name"], safe="")
            self._bytes(200, body, file["contentType"], {
                "Cache-Control": "private, no-store",
                "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}",
                "X-Content-Type-Options": "nosniff",
                "X-File-Name": encoded_name,
            })
        else:
            raise LocalDevError(405, "METHOD_NOT_ALLOWED", "file method is not supported")

    def _llm(self, method: str, path: str, prefix: str) -> None:
        fixture = self.server.llm_fixture
        if method == "GET" and path == f"{prefix}/llm/models":
            self._json(200, fixture.list_models() if fixture else {"object": "list", "data": []})
            return
        if method != "POST" or path != f"{prefix}/llm/responses":
            raise LocalDevError(405, "METHOD_NOT_ALLOWED", "LLM method is not supported")
        if fixture is None:
            raise LocalDevError(503, "LLM_GATEWAY_UNAVAILABLE", "LLM fixture is not configured")
        payload = self._request_json(max_bytes=None)
        if not isinstance(payload, dict):
            raise LocalDevError(400, "INVALID_LLM_REQUEST", "LLM request must be a JSON object")
        model = payload.get("model")
        if model not in fixture.models:
            raise LocalDevError(403, "LLM_MODEL_NOT_ALLOWED", "LLM model is not allowed", {"model": model})
        status, response = fixture.consume()
        self._json(status, response)

    def _static(self, relative: str) -> None:
        pure = PurePosixPath(relative)
        if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
            raise LocalDevError(404, "NOT_FOUND", "static file was not found")
        source = (self.server.artifact / Path(*pure.parts)).resolve()
        try:
            source.relative_to(self.server.artifact)
        except ValueError as error:
            raise LocalDevError(404, "NOT_FOUND", "static file was not found") from error
        if not source.is_file() or relative not in self.server.manifest["files"]:
            raise LocalDevError(404, "NOT_FOUND", "static file was not found")
        content_type = mimetypes.guess_type(source.name)[0] or "application/octet-stream"
        if source.suffix in {".js", ".mjs"}:
            content_type = "text/javascript; charset=utf-8"
        elif source.suffix in {".html", ".css"}:
            content_type += "; charset=utf-8"
        self._bytes(200, source.read_bytes(), content_type, {"Content-Security-Policy": CSP, "Cache-Control": "no-cache"})

    def _request_json(self, max_bytes: int | None = MAX_REQUEST_BYTES) -> Any:
        size = int(self.headers.get("Content-Length", "0"))
        if max_bytes is not None and size > max_bytes:
            raise LocalDevError(413, "REQUEST_TOO_LARGE", f"request body exceeds {max_bytes} bytes")
        return json.loads(self.rfile.read(size).decode("utf-8"))

    def _json(self, status: int, value: object) -> None:
        self._bytes(status, json.dumps(value, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _bytes(self, status: int, body: bytes, content_type: str, headers: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Request-ID", self.headers.get("X-Request-ID", str(uuid4())))
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        print(f"[{self.log_date_time_string()}] {format % args}")


def create_server(
    artifact: Path,
    manifest_path: Path,
    host: str,
    port: int,
    data_file: Path | None = None,
    seed_csv: Path | None = None,
    resource_values: list[str] | None = None,
    reset: bool = False,
    llm_fixture_path: Path | None = None,
) -> LocalDevServer:
    result = validate_artifact(artifact)
    if not result.valid:
        raise ValueError("artifact validation failed: " + "; ".join(result.errors))
    if not artifact.is_dir():
        raise ValueError("local development requires an artifact directory")
    manifest = _load_manifest(manifest_path, artifact)
    schema = manifest.get("recordSchema", {})
    seeds = _load_seed_records(seed_csv, schema)
    if data_file is None:
        data_file = artifact.parent / ".site-app" / f"{manifest['slug']}.json"
    resources: dict[str, Path] = {}
    for value in resource_values or []:
        if "=" not in value:
            raise ValueError("--resource must use RESOURCE_PATH=LOCAL_FILE")
        resource_path, local_file = value.split("=", 1)
        resource_path = _safe_resource_path(resource_path)
        if resource_path in resources:
            raise ValueError(f"duplicate resource path: {resource_path}")
        source = Path(local_file).resolve()
        if not source.is_file():
            raise ValueError(f"resource file does not exist: {source}")
        resources[resource_path] = source
    state = LocalState(manifest, data_file.resolve(), seeds, reset)
    llm_fixture = LlmFixture(llm_fixture_path.resolve()) if llm_fixture_path else None
    return LocalDevServer((host, port), artifact, manifest, state, resources, llm_fixture)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run a Site App locally without creating or uploading a platform app")
    parser.add_argument("--artifact", type=Path, required=True, help="built artifact directory")
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4173)
    parser.add_argument("--data-file", type=Path, help="persistent local record file")
    parser.add_argument("--seed-csv", type=Path, help="initial records used only when the local data file does not exist")
    parser.add_argument("--resource", action="append", default=[], metavar="PATH=FILE", help="map a read-only JSON or Markdown resource")
    parser.add_argument("--llm-fixture", type=Path, help="sequential local LLM response fixture kept outside the artifact")
    parser.add_argument("--reset", action="store_true", help="replace local records with the current seed data")
    return parser


def main() -> int:
    args = _parser().parse_args()
    try:
        server = create_server(
            args.artifact,
            args.manifest,
            args.host,
            args.port,
            args.data_file,
            args.seed_csv,
            args.resource,
            args.reset,
            args.llm_fixture,
        )
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(json.dumps({"error": {"code": "LOCAL_DEV_START_FAILED", "message": str(error)}}, ensure_ascii=False))
        return 1
    url = f"http://{args.host}:{server.server_port}/sites/{server.manifest['slug']}/"
    print(json.dumps({"status": "ready", "url": url, "dataFile": str(server.state.data_file)}, ensure_ascii=False), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

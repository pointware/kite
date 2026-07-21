export const PLATFORM_RUNTIME_V1_1_VERSION = "1.1.0";
export const PLATFORM_RUNTIME_V1_1_PATH = `/__platform/sdk/${PLATFORM_RUNTIME_V1_1_VERSION}/platform-runtime.js`;

export const PLATFORM_RUNTIME_V1_1_SOURCE = String.raw`(function (global) {
  "use strict";

  var VERSION = "1.1.0";
  var DEFAULT_TIMEOUT_MS = 10000;

  class PlatformError extends Error {
    constructor(message, options) {
      super(message);
      this.name = "PlatformError";
      this.status = options.status;
      this.code = options.code;
      this.details = options.details;
      this.requestId = options.requestId;
    }
  }

  function requestId() {
    return global.crypto && typeof global.crypto.randomUUID === "function"
      ? global.crypto.randomUUID()
      : "platform-" + Date.now() + "-" + Math.random().toString(16).slice(2);
  }

  function encodedPath(path) {
    if (typeof path !== "string" || !path || path.startsWith("/") || path.includes("\\\\")) {
      throw new TypeError("resource path must be a relative POSIX path");
    }
    var segments = path.split("/");
    if (segments.some(function (segment) { return !segment || segment === "." || segment === ".."; })) {
      throw new TypeError("resource path contains an empty, dot, or parent segment");
    }
    if (!path.endsWith(".json") && !path.endsWith(".md")) {
      throw new TypeError("resource path must end in .json or .md");
    }
    return segments.map(encodeURIComponent).join("/");
  }

  function contextUrl(pathname) {
    var draft = pathname.match(/^\/drafts\/([0-9a-f-]{36})\/([0-9a-f-]{36})(?:\/|$)/i);
    if (draft) return "/drafts/" + draft[1] + "/" + draft[2] + "/__platform/context";
    var site = pathname.match(/^\/sites\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/|$)/);
    if (site) return "/sites/" + site[1] + "/__platform/context";
    return null;
  }

  async function send(path, options) {
    options = options || {};
    var controller = new AbortController();
    var timeoutMs = options.timeoutMs === 0 ? 0 : (options.timeoutMs || DEFAULT_TIMEOUT_MS);
    var timeout = timeoutMs
      ? global.setTimeout(function () { controller.abort(); }, timeoutMs)
      : null;
    var externalSignal = options.signal;
    var abort = function () { controller.abort(); };
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener("abort", abort, { once: true });
    }

    var headers = new Headers(options.headers || {});
    headers.set("Accept", options.accept || "application/json");
    if (!headers.has("X-Request-ID")) headers.set("X-Request-ID", requestId());
    var body;
    if (options.body !== undefined) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(options.body);
    }

    try {
      var response = await fetch(path, {
        method: options.method || "GET",
        headers: headers,
        body: body,
        cache: options.cache || "no-store",
        credentials: "same-origin",
        signal: controller.signal
      });
      var contentType = response.headers.get("content-type") || "";
      var data = null;
      if (response.status !== 204) {
        data = options.responseType === "blob"
          ? await response.blob()
          : contentType.includes("application/json")
          ? await response.json().catch(function () { return {}; })
          : await response.text();
      }
      if (!response.ok) {
        var problem = data && typeof data === "object" ? data : {};
        throw new PlatformError(problem.message || "platform request failed (HTTP " + response.status + ")", {
          status: response.status,
          code: problem.code || "PLATFORM_REQUEST_FAILED",
          details: problem.details,
          requestId: response.headers.get("x-request-id") || headers.get("X-Request-ID")
        });
      }
      return { data: data, response: response };
    } catch (error) {
      if (error instanceof PlatformError) throw error;
      if (controller.signal.aborted) {
        throw new PlatformError("platform request timed out or was cancelled", {
          status: 0,
          code: "PLATFORM_REQUEST_ABORTED",
          requestId: headers.get("X-Request-ID")
        });
      }
      throw error;
    } finally {
      if (timeout) global.clearTimeout(timeout);
      if (externalSignal) externalSignal.removeEventListener("abort", abort);
    }
  }

  async function discoverContext(options) {
    if (options.context) return options.context;
    var url = contextUrl(global.location.pathname);
    if (url) return (await send(url, options)).data;
    if (options.slug) return (await send("/v1/runtime/sites/" + encodeURIComponent(options.slug), options)).data;
    throw new PlatformError("platform deployment context was not found", {
      status: 0,
      code: "PLATFORM_CONTEXT_UNAVAILABLE"
    });
  }

  function queryString(query) {
    var params = new URLSearchParams();
    Object.entries(query || {}).forEach(function (entry) {
      if (entry[1] !== undefined && entry[1] !== null && entry[1] !== "") params.set(entry[0], String(entry[1]));
    });
    var value = params.toString();
    return value ? "?" + value : "";
  }

  async function connect(options) {
    options = options || {};
    var context = await discoverContext(options);
    var appId = encodeURIComponent(context.appId || context.id);
    if (!appId) throw new PlatformError("platform context is missing appId", { status: 0, code: "INVALID_PLATFORM_CONTEXT" });
    var base = "/v1/runtime/apps/" + appId;
    var requestOptions = { timeoutMs: options.timeoutMs, signal: options.signal };
    var llmRequestOptions = { timeoutMs: 0, signal: options.signal };

    return Object.freeze({
      context: Object.freeze(Object.assign({}, context, { appId: context.appId || context.id })),
      records: Object.freeze({
        list: async function (query) { return (await send(base + "/records" + queryString(query), requestOptions)).data; },
        get: async function (id) { return (await send(base + "/records/" + encodeURIComponent(id), requestOptions)).data; },
        create: async function (data) { return (await send(base + "/records", Object.assign({}, requestOptions, { method: "POST", body: data }))).data; },
        update: async function (id, patch) { return (await send(base + "/records/" + encodeURIComponent(id), Object.assign({}, requestOptions, { method: "PATCH", body: patch }))).data; },
        delete: async function (id) { return (await send(base + "/records/" + encodeURIComponent(id), Object.assign({}, requestOptions, { method: "DELETE" }))).data; }
      }),
      resources: Object.freeze({
        get: async function (path) {
          var result = await send(base + "/resources/" + encodedPath(path), Object.assign({}, requestOptions, { accept: "application/json, text/markdown" }));
          return {
            value: result.data,
            etag: result.response.headers.get("etag"),
            contentType: result.response.headers.get("content-type")
          };
        }
      }),
      files: Object.freeze({
        list: async function () { return (await send(base + "/files", requestOptions)).data; },
        upload: async function (file) { return (await send(base + "/files", Object.assign({}, requestOptions, { method: "POST", body: file }))).data; },
        get: async function (id) {
          var result = await send(base + "/files/" + encodeURIComponent(id), Object.assign({}, requestOptions, { accept: "*/*", responseType: "blob" }));
          var encodedName = result.response.headers.get("x-file-name") || "";
          return {
            value: result.data,
            name: encodedName ? decodeURIComponent(encodedName) : null,
            contentType: result.response.headers.get("content-type")
          };
        }
      }),
      llm: Object.freeze({
        models: Object.freeze({
          list: async function () { return (await send(base + "/llm/models", llmRequestOptions)).data; }
        }),
        responses: Object.freeze({
          create: async function (body) {
            return (await send(base + "/llm/responses", Object.assign({}, llmRequestOptions, { method: "POST", body: body }))).data;
          }
        })
      })
    });
  }

  global.Platform = Object.freeze({ version: VERSION, connect: connect, PlatformError: PlatformError });
})(window);
`;

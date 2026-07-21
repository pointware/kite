# LLM runtime contract

## Boundary

- Use runtime SDK `1.1.0` and call `platform.llm`; never construct the runtime route or upstream gateway URL in application code.
- Keep the gateway Bearer token on the platform server. Never place provider credentials, gateway credentials, or model secrets in HTML, JavaScript, fixtures, or artifacts.
- The platform exposes non-streaming, stateless OpenAI-compatible Responses calls with text input and JSON Schema function tools.
- The application owns function execution, user confirmation, rendering, and the follow-up request.

## SDK API

```javascript
const platform = await Platform.connect();
const models = await platform.llm.models.list();

const response = await platform.llm.responses.create({
  model: models.data[0].id,
  input: "배송 상태를 요약해줘",
  max_output_tokens: 800
});
```

Supported top-level request fields are `model`, `input`, `instructions`, `max_output_tokens`, `temperature`, `tools`, and `tool_choice`. The server forces `store: false`, `stream: false`, and `parallel_tool_calls: true`.

`max_output_tokens` must be a positive integer but has no platform maximum. LLM requests have no route-specific body limit, concurrency limit, server timeout, SDK timeout, or automatic retry. An explicit `AbortSignal` passed to `Platform.connect({ signal })` remains effective.

## Function-call loop

1. Send the user's text and function tool definitions.
2. Inspect every `function_call` in `response.output` and execute each approved local function.
3. Preserve the complete `response.output` array in the next request, including reasoning items and any `encrypted_content` returned for stateless reasoning.
4. Append one `{ "type": "function_call_output", "call_id": call.call_id, "output": JSON.stringify(result) }` item for each call.
5. Call `platform.llm.responses.create()` again with the combined input and render the final message.

This stateless replay follows the [OpenAI function calling contract](https://developers.openai.com/api/docs/guides/function-calling). Do not keep only the function call or discard a reasoning item from the prior output.

## Local fixture

Keep `llm-fixture.json` outside the artifact:

```json
{
  "models": ["mock-model"],
  "responses": [
    {"status": 200, "body": {"id": "resp_text", "object": "response", "output": []}},
    {"status": 200, "body": {"id": "resp_tools", "object": "response", "output": []}},
    {"status": 429, "error": {"code": "rate_limit_exceeded", "message": "mock limit"}}
  ]
}
```

Run `dev_server.py --llm-fixture llm-fixture.json`. Cover a text response, multiple function calls, follow-up outputs, gateway errors, loading state, and retry UI. Model-list calls do not consume the queue. Response calls consume it in array order, concurrent consumers are serialized, restart resets it, and exhaustion returns `409 LLM_MOCK_EXHAUSTED`.

## Promotion

1. Validate that neither the artifact nor `.site-app` contains the fixture or credentials.
2. Upload without the fixture.
3. Open the remote draft and fetch the allowlisted model list.
4. Run one real-model text and function-call smoke test.
5. Publish only after explicit approval.

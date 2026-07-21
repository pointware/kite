# Feature: Runtime SDK LLM Gateway 연동

> 배포 브라우저 앱이 provider credential 없이 동일 출처 Runtime SDK를 통해 OpenAI 호환 Responses API를 사용하는 기능

## Summary

플랫폼이 제공하는 OpenAI 호환 LLM gateway를 Site App Runtime SDK `1.1.0`에 연결하는 기능임. 배포 앱은 `Platform.connect()` 이후 `platform.llm.responses.create()`와 `platform.llm.models.list()`만 사용하며, gateway URL과 Bearer token은 API 서버 환경변수에만 존재하는 구조임. 성공 응답은 OpenAI Responses JSON 형태를 유지하고, 실패는 기존 `PlatformError`로 정규화하는 방향임.

v1 범위는 non-stream, text input, stateless Responses, JSON Schema function tools에 한정함. 모든 앱에 별도 manifest capability 없이 기본 허용하며 내부망 방문자를 신뢰 경계로 삼는 POC 범위임. 환경변수 모델 allowlist만 플랫폼에서 검증하고 요청 크기·출력 token·동시성·timeout의 LLM 전용 상한은 두지 않는 구조임. 기존 플랫폼 공통 HTTP 제한과 upstream gateway·모델의 자체 제한은 그대로 적용되는 상태임.

coding agent가 이 기능을 실제 앱 개발에 사용할 수 있도록 `site-app-manager` Agent Skill도 같은 변경 단위에 포함함. Skill은 LLM 앱 생성 시 SDK `1.1.0`을 선택하고, 업로드 전 `--llm-fixture` 순차 응답 큐로 텍스트·병렬 function call·오류를 검증한 뒤 원격 draft에서 실제 gateway 계약을 최종 확인하도록 안내하는 역할임.

## Assumptions

- upstream gateway의 OpenAI 호환 경로가 `<LLM_GATEWAY_BASE_URL>/responses`인 전제임.
- upstream 인증이 `Authorization: Bearer <token>` 형식인 전제임.
- 플랫폼이 내부망에서만 접근 가능하며 v1에서 별도 사용자 인증을 추가하지 않는 전제임.
- 모델 목록은 gateway 자동 탐색이 아니라 `LLM_GATEWAY_ALLOWED_MODELS` 환경변수가 authoritative source인 전제임.
- 실제 gateway URL·token·허용 모델 ID는 배포 환경에서 별도 주입하는 전제임.
- 현재 worktree의 기존 수정은 사용자 작업이므로 구현 시 겹치는 파일의 현재 내용을 보존하는 전제임.

## Success Criteria

- 기존 `/__platform/sdk/1.0.0/platform-runtime.js` 응답 body와 동작의 무변경 상태
- 신규 `/__platform/sdk/1.1.0/platform-runtime.js`의 immutable 제공 상태
- 배포 앱에서 `platform.llm.models.list()`와 `platform.llm.responses.create()` 호출 가능 상태
- gateway URL·Bearer token의 HTML, JavaScript, context 응답, 오류 details 비노출 상태
- 허용하지 않은 모델·필드·입력 modality·built-in tool의 gateway 도달 전 거부 상태
- `store: false`, `stream: false`, `parallel_tool_calls: true`의 서버 강제 상태
- LLM 전용 body·output token·동시성·timeout 상한과 자동 재시도의 부재 상태
- prompt·output 로그의 부재 상태
- 로컬 fixture를 통한 모델 목록, 텍스트 응답, 병렬 function call, 오류, fixture 소진 재현 가능 상태
- 기존 앱, 기존 SDK `1.0.0`, records/resources/files 기능의 회귀 없음

## Requirements

### Must Have

- [ ] `platform.llm.responses.create(request)` 공개 API
- [ ] `platform.llm.models.list()` 공개 API
- [ ] `model`, `input`, `instructions`, `max_output_tokens`, `temperature`, `tools`, `tool_choice`만 허용하는 strict top-level request schema
- [ ] 문자열 및 텍스트 message input 지원
- [ ] `function_call`, `function_call_output`, reasoning item을 포함하는 stateless function loop 지원
- [ ] JSON Schema 기반 `type: "function"` tool만 지원
- [ ] 복수 function call 응답 허용
- [ ] 환경변수 모델 allowlist 검증
- [ ] server-side Bearer token 주입과 browser credential 비노출
- [ ] `PlatformError` status·code·request ID 유지와 upstream code/type/param의 `details` 보존
- [ ] metadata-only 로그
- [ ] SDK `1.0.0` 보존과 `1.1.0` 추가
- [ ] Agent Skill의 LLM workflow, SDK 버전, fixture, 원격 draft smoke test 안내
- [ ] 순차 fixture queue 기반 upload-free local development

### Should Have

- [ ] fixture의 성공 응답과 구조화된 오류 응답 지원
- [ ] fixture queue 소진 시 `LLM_MOCK_EXHAUSTED` 구조화 오류
- [ ] 모델별 stateless function-loop 실제 gateway contract smoke test 절차
- [ ] SDK 성공 응답을 가공하지 않는 passthrough 회귀 테스트

### Out of Scope

- Chat Completions API
- SSE·WebSocket streaming
- `previous_response_id`, response 저장·조회·삭제, background/resume
- 이미지·파일·오디오 입력
- web search, file search, computer use 등 built-in tools
- structured output과 reasoning effort 설정
- SDK의 tool handler map 또는 자동 tool runner
- 앱별 capability, 사용자별 권한, 앱별 quota, 과금 UI
- 플랫폼의 LLM 전용 요청 크기·출력 token·동시성·timeout·rate limit
- 로컬 개발 서버의 실제 gateway 연결
- prompt·output 본문 저장 또는 로깅
- 기존 예제 앱의 `1.1.0` 일괄 마이그레이션

## Technical Design

### Architecture

```text
배포 앱
  -> Platform.connect()
  -> platform.llm.responses.create(request)
  -> POST /v1/runtime/apps/{appId}/llm/responses
  -> request/model validation
  -> Authorization: Bearer <server token>
  -> <LLM_GATEWAY_BASE_URL>/responses
  -> OpenAI형 JSON success / PlatformError failure

로컬 앱
  -> 동일 Runtime SDK 1.1.0
  -> 동일 runtime endpoint
  -> dev_server.py의 순차 fixture queue
  -> 외부 네트워크 호출 없음
```

### Public SDK Contract

```javascript
const platform = await Platform.connect();
const models = await platform.llm.models.list();

const response = await platform.llm.responses.create({
  model: models.data[0].id,
  input: "배송 상태를 요약해줘",
  max_output_tokens: 800
});
```

function call 실행 책임은 앱에 존재함. 첫 응답의 `response.output` 전체를 다음 `input`에 보존하고, 실행 결과를 `{ type: "function_call_output", call_id, output }`로 추가해 재호출하는 방식임. reasoning 모델의 tool-call 응답에 포함된 reasoning item도 함께 전달해야 한다는 [OpenAI Function calling 공식 계약](https://developers.openai.com/api/docs/guides/function-calling)에 맞춘 validator 필요 상태임.

### Server Routes

| Method | Path | 동작 |
| --- | --- | --- |
| `GET` | `/v1/runtime/apps/:appId/llm/models` | 설정된 allowlist를 OpenAI list 형태로 반환 |
| `POST` | `/v1/runtime/apps/:appId/llm/responses` | 검증된 요청을 upstream `/responses`로 전달 |

두 route 모두 `repository.getApp(appId)`로 app 존재 여부만 확인하는 방식임. manifest capability 검사는 없는 구조임.

### Request Enforcement

- Zod `.strict()` 기반 top-level 미허용 필드 거부
- `input`의 사용자 콘텐츠를 text로 제한
- 이전 응답 재입력을 위한 `message`, `function_call`, `reasoning`, `function_call_output` item만 허용
- tool을 `type: "function"`과 JSON Schema parameters로 제한
- app 요청값과 무관하게 `store: false`, `stream: false`, `parallel_tool_calls: true` 덮어쓰기
- `max_output_tokens`를 양의 정수로만 검증하고 플랫폼 상한 없이 upstream으로 전달
- LLM route별 body limit, in-process semaphore, AbortController timeout을 추가하지 않는 구조
- SDK의 일반 요청용 기본 10초 timeout을 LLM 호출에는 적용하지 않는 구조
- 앱이 전달한 AbortSignal 기반 명시적 취소만 유지하는 구조
- 네트워크·429·5xx 자동 재시도 없음

### Configuration

| 환경변수 | 의미 | 기본값 |
| --- | --- | --- |
| `LLM_GATEWAY_BASE_URL` | OpenAI 호환 gateway base URL | 미설정 |
| `LLM_GATEWAY_API_TOKEN` | server-side Bearer token | 미설정 |
| `LLM_GATEWAY_ALLOWED_MODELS` | 쉼표 구분 모델 ID allowlist | 빈 목록 |

URL, token, allowlist 중 하나라도 없으면 모델 목록은 빈 목록, Responses 호출은 `503 LLM_GATEWAY_UNAVAILABLE`을 반환하는 fail-closed 방식임.

### Error Contract

| Scenario | HTTP | Platform code | 처리 |
| --- | ---: | --- | --- |
| 미허용 요청 필드·item | 400 | `INVALID_LLM_REQUEST` | gateway 호출 전 거부 |
| 미허용 모델 | 403 | `LLM_MODEL_NOT_ALLOWED` | allowlist details만 반환 |
| gateway 설정 누락 | 503 | `LLM_GATEWAY_UNAVAILABLE` | credential detail 비노출 |
| upstream 연결 실패 | 502 | `LLM_GATEWAY_ERROR` | 자동 재시도 없음 |
| upstream OpenAI 오류 | upstream status 또는 502 | `LLM_GATEWAY_ERROR` | code/type/param만 details에 보존 |
| local fixture 소진 | 409 | `LLM_MOCK_EXHAUSTED` | 예상 호출 수 수정 안내 |

### Observability

- 기록 허용 필드: app ID, model, HTTP status, duration, input/output/total token usage, request ID
- 기록 금지 필드: instructions, input text, tool arguments, function output, model output, Bearer token
- 성공·실패 모두 동일 request ID로 SDK와 server 로그 연결

### Agent Skill Contract

LLM 앱 요청 시 `site-app-manager`의 필수 동작은 다음과 같음.

1. `references/llm-runtime-contract.md`, `runtime-sdk-contract.md`, `local-development-contract.md` 선택적 로드
2. 신규 앱 manifest에 `runtime.sdkVersion: "1.1.0"` 선언
3. entrypoint에 `/__platform/sdk/1.1.0/platform-runtime.js` 삽입
4. 앱 코드에서 raw runtime URL이나 credential 대신 `Platform.connect()` 사용
5. artifact 밖에 `llm-fixture.json` 작성
6. `dev_server.py --llm-fixture llm-fixture.json` 실행
7. 모델 목록, 텍스트 응답, 복수 function call, function output 후속 요청, 오류 UI 검증
8. fixture와 local state를 artifact에 포함하지 않은 상태로 upload
9. remote draft에서 allowlisted 실제 모델로 1회 smoke test
10. 명시적 승인 전 publish 금지

### Local Fixture Shape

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

- `GET models`는 queue를 소비하지 않는 동작
- `POST responses`만 배열 순서대로 한 항목씩 소비하는 동작
- concurrent local requests에서도 lock으로 소비 순서를 보장하는 동작
- server 재시작 시 첫 항목으로 초기화되는 동작
- fixture 파일의 artifact 및 `.site-app` state 비포함 원칙

## Key Components

### Platform API 및 계약

- `packages/contracts/src/index.ts`: runtime SDK version을 `1.0.0 | 1.1.0`으로 확장
- `packages/contracts/src/index.test.ts`: 두 버전 허용과 미지원 버전 거부
- `apps/api/src/config.ts`: LLM gateway 환경변수 parsing
- 신규 `apps/api/src/routes/llm.ts`: models/Responses route, strict validation, upstream proxy, error·metadata log
- `apps/api/src/server.ts`: 두 SDK route와 LLM route 등록
- `apps/api/src/server.test.ts`: proxy 및 immutable SDK 통합 검증

### Runtime SDK

- `apps/api/src/platform-runtime.ts`: 기존 `1.0.0` source의 무변경 보존
- 신규 `apps/api/src/platform-runtime-v1-1.ts`: `platform.llm.*`를 포함한 `1.1.0` source
- 신규 SDK registry 또는 최소 route map: 버전별 path/source 제공
- `apps/api/src/routes/apps.ts`: manifest 선언 버전에 대응하는 exact embed path 검증

### Agent Skill

- `.agents/skills/site-app-manager/SKILL.md`: description, workflow routing, LLM build/verify 단계
- `.agents/skills/site-app-manager/agents/openai.yaml`: LLM 앱 발견성 문구
- 신규 `.agents/skills/site-app-manager/references/llm-runtime-contract.md`: LLM 전용 progressive-disclosure 문서
- `.agents/skills/site-app-manager/references/runtime-sdk-contract.md`: `1.0.0` 호환성과 latest `1.1.0` 계약
- `.agents/skills/site-app-manager/references/local-development-contract.md`: fixture 실행·promotion 계약
- `.agents/skills/site-app-manager/references/artifact-contract.md`: LLM 앱 `1.1.0` embedding 규칙
- `.agents/skills/site-app-manager/references/deployment-contract.md`: manifest version 선택 규칙
- `.agents/skills/site-app-manager/scripts/platform-runtime.js`: 기존 `1.0.0` mirror의 무변경 보존
- 신규 `.agents/skills/site-app-manager/scripts/platform-runtime-1.1.0.js`: production `1.1.0` exact mirror
- `.agents/skills/site-app-manager/scripts/dev_server.py`: 버전별 SDK serving과 fixture queue
- `.agents/skills/site-app-manager/tests/test_dev_server.py`: local LLM parity와 두 SDK mirror 검증

### 변경 불필요 구성요소

- `.agents/skills/site-app-manager/scripts/platform_api.py`: 신규 management API 부재
- `.agents/skills/site-app-manager/scripts/validate_artifact.py`: manifest·SDK version 비검사 도구
- records/resources/files reference 문서: 해당 capability 계약 무변경
- 기존 example app: `1.0.0` compatibility fixture 역할 유지
- database migration과 repository schema: LLM response 비저장 정책
- console UI: quota·configuration UI의 범위 제외

## Data Model

database와 지속 runtime state 변경 없음. 모델 ID set은 process configuration에서 파생하며, LLM request와 response를 저장하지 않는 구조임.

로컬 개발 state는 fixture response index만 메모리에 유지하는 방식임. 서버 재시작 시 index `0`으로 초기화하며 `.site-app` 파일에 저장하지 않는 구조임.

## Implementation Plan

### Phase 0: Baseline 및 변경 격리

1. 현재 dirty worktree와 겹치는 파일의 기존 diff 확인
2. 관련 package test·typecheck와 Agent Skill unittest baseline 실행
3. 기존 SDK `1.0.0` source hash 또는 exact body regression fixture 고정

검증: 기존 실패와 신규 실패의 구분 가능 상태, 사용자 수정 보존 상태

### Phase 1: 계약과 설정

1. contracts에 SDK `1.1.0` 추가와 기존 `1.0.0` 유지 테스트 작성
2. gateway URL·token·allowlist 환경변수 schema 테스트 작성
3. strict Responses request schema를 route 내부 최소 schema로 작성
4. 허용·거부 item과 function tool schema 테스트 작성

검증: 미허용 top-level 필드, image/file input, built-in tool, 미허용 model의 gateway 전 차단 상태

### Phase 2: Gateway Proxy

1. 실패하는 route test부터 작성
2. models route를 환경변수 allowlist 기반으로 구현
3. Responses route에 app 존재 확인과 request/model 검증 구현
4. Bearer token과 강제 필드 적용 후 timeout 없는 upstream fetch 구현
5. 성공 passthrough, PlatformError mapping, metadata-only log 구현
6. LLM 전용 상한과 retry가 없음을 검증하는 test 추가

검증: fake upstream이 수신한 header/body와 앱이 수신한 JSON·오류의 일치 상태

### Phase 3: Immutable Runtime SDK `1.1.0`

1. 기존 `1.0.0` source를 수정하지 않는 regression test 작성
2. 별도 `1.1.0` source에 `llm.models.list`와 `llm.responses.create` 추가
3. LLM 호출에서 SDK 기본 timeout을 비활성화하고 AbortSignal 지원 유지
4. server에서 두 immutable SDK path 제공
5. manifest version별 exact script embed 검증 확장

검증: `1.0.0` body 무변경, `1.1.0` 공개 API 동작, credential 비노출 상태

### Phase 4: Agent Skill 및 Local Fixture

1. production `1.1.0` source와 exact-match인 Skill mirror 추가
2. `dev_server.py`의 manifest SDK version 선택과 두 route serving 구현
3. `--llm-fixture` parser와 lock-protected 순차 queue 구현
4. models, text response, parallel function calls, error, exhaustion test 작성
5. Skill description·openai metadata·LLM reference·runtime/local/artifact/deployment 계약 동기화

검증: 앱 코드 변경 없이 local과 remote가 같은 SDK method/path/response shape를 사용하는 상태

### Phase 5: 문서 및 최종 검증

1. `README.md`와 `docs/feature-list.md`에 LLM Runtime SDK 범위·제외 항목 추가
2. 공식 function-loop 예제에 맞춘 stateless 도구 호출 코드 예제 추가
3. fake upstream 전체 test, package test, typecheck, Agent Skill unittest 실행
4. 실제 gateway 설정이 제공된 경우 허용 모델 1개로 remote draft smoke test 실행
5. publish는 별도 명시적 승인 전 미수행

검증: 아래 Verification Matrix 전 항목 통과 상태

## Edge Cases & Error Handling

| Scenario | Handling |
| --- | --- |
| `model` 누락 또는 빈 값 | 400 `INVALID_LLM_REQUEST` |
| allowlist에 없는 모델 | 403 `LLM_MODEL_NOT_ALLOWED` |
| `stream`, `store`, `previous_response_id` 전달 | strict schema 400 |
| image/file content item | 400 `INVALID_LLM_REQUEST` |
| function이 아닌 tool | 400 `INVALID_LLM_REQUEST` |
| 복수 function call | response 원형 유지, 앱의 모든 call 처리 책임 |
| reasoning item 누락 후속 요청 | upstream 오류를 `PlatformError`로 보존, 문서에서 전체 output 보존 안내 |
| 매우 큰 `max_output_tokens` | 플랫폼 clamp 없이 upstream 판단 적용 |
| 장기 실행 request | 플랫폼 timeout 없이 gateway·연결 종료까지 대기 |
| 앱의 AbortSignal 취소 | browser 요청 취소, server/upstream 취소 전파는 구현 가능 범위에서 처리 |
| upstream invalid JSON | 502 `LLM_GATEWAY_ERROR` |
| upstream 429/5xx | 구조화 오류 반환, 자동 재시도 없음 |
| token 설정 누락 | 503, token 문자열 비노출 |
| fixture models에 없는 model | local 403 parity 오류 |
| fixture queue 소진 | local 409 `LLM_MOCK_EXHAUSTED` |
| 기존 `1.0.0` 앱 | 기존 path/source/runtime 기능 유지 |

## Testing Strategy

### Unit Tests

- config 환경변수 parsing
- request/item/tool strict schema
- model allowlist
- upstream body/header 강제값
- error mapping과 secret redaction
- LLM 전용 token·body·동시성·timeout 제한의 부재
- fixture parser와 순차 소비

### Integration Tests

- fake OpenAI-compatible upstream을 통한 models/Responses route
- `Platform.connect()` 후 `llm.models.list()`와 `llm.responses.create()` 호출
- 두 immutable SDK path와 cache header
- manifest declared version과 embedded script 불일치 거부
- local dev server의 text/tool/error/exhaustion 흐름

### Regression Tests

- 기존 `1.0.0` Runtime SDK exact source
- records/resources/files route와 local emulator
- 기존 example manifest validation
- artifact ZIP, upload, draft, publish 관련 기존 테스트

### Verification Commands

```bash
rtk pnpm --filter @site-platform/contracts test
rtk pnpm --filter @site-platform/api test
rtk pnpm --filter @site-platform/api typecheck
rtk python3 -m unittest discover .agents/skills/site-app-manager/tests
rtk pnpm test
rtk pnpm typecheck
rtk git diff --check -- apps/api packages/contracts .agents/skills/site-app-manager README.md docs/feature-list.md
```

### Manual Smoke Test

1. `1.1.0` script를 embed한 최소 artifact와 manifest 준비
2. text response와 복수 function call을 담은 fixture 준비
3. local server 실행과 SDK-only 호출 검증
4. fixture 파일의 artifact 비포함 확인
5. remote draft upload 후 `models.list()` 확인
6. 허용 모델로 text response 1회 확인
7. function call과 function output 후속 요청 1회 확인
8. server 로그에 prompt/output/token이 없는지 확인

## Verification Matrix

| Area | Required evidence |
| --- | --- |
| Backward compatibility | `1.0.0` exact source test와 기존 suite 통과 |
| SDK | `1.1.0` methods의 browser-like fetch test |
| Security | Authorization header server-only test와 secret redaction test |
| Contract | 허용/거부 request table test |
| Limits | LLM 전용 body·token·동시성·timeout 제한 미추가 확인 |
| Function tools | 병렬 calls와 reasoning item 재입력 test |
| Local parity | fixture models/text/tools/error/exhaustion test |
| Agent Skill | mirror exact-match, 문서 route, local command test |
| Operations | metadata-only log assertion 또는 검토 증거 |

## Open Questions

- [ ] 실제 `LLM_GATEWAY_BASE_URL`의 `/v1` 포함 여부와 최종 URL 결합 규칙 확인 필요
- [ ] upstream gateway가 `store: false` 상태에서 허용 모델별 reasoning item stateless 재입력을 지원하는지 contract test 필요
- [ ] upstream 오류 status를 그대로 유지할 범위와 502로 정규화할 범위 확정 필요
- [ ] 실제 gateway credential과 smoke-test용 허용 모델 ID 제공 필요
- [ ] 플랫폼 상한 부재에 따른 비용·폭주 보호를 gateway가 제공한다는 운영 전제 확인 필요

## Design Decisions Log

| Decision | Rationale | Alternatives Considered |
| --- | --- | --- |
| 배포 앱이 호출 주체 | coding agent가 생성한 앱의 runtime 기능이라는 제품 목적 | coding agent 자체 호출, 양쪽 모두 |
| `platform.llm.*` wrapper | 기존 same-origin SDK 및 credential 비노출 패턴과 일치 | 공식 OpenAI SDK에 base URL 주입 |
| Responses API only | 신규 표면의 최소화 | Chat Completions 병행 |
| non-stream only | v1 proxy·SDK·테스트 범위 제한 | Promise+async iterable 병행 |
| 모든 앱 기본 허용 | manifest capability 추가 회피 | `llm.enabled`, console opt-in |
| 환경변수 모델 allowlist | 명시적이고 POC에 충분한 운영 제어 | gateway 모델 전체, 설정 파일 |
| 플랫폼 요청 상한 없음 | upstream gateway 제한을 authoritative policy로 사용 | 보수적 상한, 완화된 상한 |
| stateless | response 저장·권한·수명 관리 제거 | `previous_response_id`, background |
| function tool 지원 | 앱의 agentic workflow 지원 | 텍스트 생성만 |
| 병렬 function call 허용 | OpenAI형 output 보존과 앱 책임 유지 | server에서 1개로 강제 |
| 앱이 tool 실행 | SDK 자동 runner 복잡도 회피 | handler map helper |
| 자동 재시도 없음 | 중복 비용과 예측 불가 지연 방지 | 1회 재시도, 지수 백오프 |
| 내부망 방문자 전체 | 현재 POC의 인증 생략과 일치 | draft only, 로그인 사용자 only |
| metadata-only 로그 | prompt·output 민감정보 비저장 | 본문 개발 로그, 오류만 기록 |
| SDK `1.1.0` 추가 | additive API와 `1.0.0` immutable 보존 | `2.0.0`, `1.0.0` 덮어쓰기 |
| 순차 fixture queue | production request shape 오염 없는 최소 결정론 | scenario field, prompt pattern |
| Agent Skill 동시 변경 | coding agent의 SDK 선택·로컬 검증 가능성 보장 | 플랫폼 코드만 변경 |


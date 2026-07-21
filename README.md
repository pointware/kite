# Site App Platform POC

Coding agent가 정적 웹앱을 업로드·배포하고 앱별 JSON/Markdown 리소스, JSONB 레코드, 사용자 파일, OpenAI 호환 LLM gateway를 활용하는 사내 POC임.

## 통신 경계

- Coding agent와 관리 콘솔은 앱 생성·업로드·배포·롤백·리소스 변경용 관리 API 사용 구조임.
- 배포된 웹앱은 manifest에 고정된 Runtime SDK를 통해 Runtime API만 사용하는 구조이며, LLM 앱은 `/__platform/sdk/1.1.0/platform-runtime.js` 사용 구조임.
- Runtime SDK가 배포 컨텍스트, app ID, 요청 오류, request ID를 일관되게 처리하는 구조임. 일반 데이터 요청은 기본 10초 timeout, LLM 요청은 명시적 `AbortSignal` 외 timeout 없음.
- LLM gateway Bearer token은 API 서버에만 존재하며 브라우저에는 허용 모델 목록과 non-stream Responses 인터페이스만 노출하는 구조임.
- SDK는 보안 경계가 아니며 capability·schema·권한 검증은 서버 책임임.

## 업로드 없는 로컬 개발

Agent Skill의 `dev_server.py`가 정적 산출물, Runtime SDK, records CRUD, JSON/Markdown 조회, 사용자 파일 업로드·목록·다운로드, 순차 LLM fixture를 하나의 로컬 origin으로 제공하는 구조임. 앱 생성·버전 업로드·PostgreSQL·MinIO·외부 LLM 호출 없이 플랫폼용 프론트엔드 코드를 그대로 실행 가능함.

```bash
python3 .agents/skills/site-app-manager/scripts/dev_server.py \
  --artifact examples/request-tracker/dist \
  --manifest examples/request-tracker/manifest.json \
  --seed-csv examples/request-tracker/sample-requests.csv
```

로컬 records와 사용자 파일은 `examples/request-tracker/.site-app/`에만 저장되며 원격 업로드 대상이 아님. 구현 확인 후 승인된 초기 데이터만 관리 API로 명시적으로 가져오고, 원격 draft를 최종 검증하는 흐름임.

LLM 앱은 artifact 밖의 fixture를 `--llm-fixture llm-fixture.json`으로 지정하는 방식임. fixture와 gateway credential은 업로드 대상이 아님.

## 실행

```bash
cp .env.example .env
pnpm install
docker compose up -d postgres minio
pnpm db:migrate
pnpm dev
```

위 명령은 API(`http://localhost:3000`)와 관리 콘솔(`http://localhost:5173`)을 함께 실행함.

PostgreSQL·MinIO·API를 컨테이너로 실행하는 방법은 다음과 같음. 관리 콘솔은 별도로 `pnpm --filter @site-platform/console dev` 실행 필요함.

```bash
docker compose up --build
```

상태 확인 주소는 `http://localhost:3000/health`임. MinIO 관리 화면은 `http://localhost:9001`임.

## 검증

```bash
pnpm typecheck
pnpm test
pnpm build
```

앱 버전 업로드는 manifest와 base64 파일 목록을 담은 JSON 방식 또는 기존 버전 manifest를 재사용하는 ZIP 방식임. 관리 콘솔의 버전 대장에서 artifact ZIP 다운로드, 로컬 수정본 재업로드, 새 draft 검증 흐름을 제공함. runtime API 사용 manifest에는 `runtime.sdkVersion` 선언과 동일 버전 SDK embedding이 필수임. JSON/Markdown 리소스 갱신과 복원은 최신 `ETag` 기반 사전조건이 필수임. 사용자 파일은 manifest의 MIME allowlist와 최대 5MiB 제한 안에서 Runtime SDK로 업로드·목록·다운로드 가능함. LLM 요청에는 플랫폼 자체 출력 토큰·동시성·timeout 상한과 자동 재시도 없음.

## 샘플 앱

- [`examples/csv-inventory-lab`](examples/csv-inventory-lab/README.md): CSV 스키마·초기 데이터 적재와 웹 CRUD를 한 흐름으로 검증하는 재고관리 앱
- [`examples/request-tracker`](examples/request-tracker/README.md): CSV를 최초 가져와 PostgreSQL JSONB CRUD로 운영하는 프로젝트 요청관리 앱
- [`examples/service-catalog`](examples/service-catalog/README.md): MinIO의 JSON 리소스를 즉시 갱신하는 사내 서비스 카탈로그
- [`examples/incident-handbook`](examples/incident-handbook/README.md): Markdown 리소스를 안전하게 렌더링하는 장애 대응 핸드북

각 샘플은 소스, 배포용 `dist`, manifest, 샘플 데이터와 독립 실행·배포 절차를 포함함.

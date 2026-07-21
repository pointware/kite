# Site App Platform POC Feature List

## 문서 목적

현재 저장소에 구현된 코드를 기준으로 서비스 기획자가 바로 참고할 수 있는 기능 목록 정리 문서임.  
제품 요구사항 제안서가 아니라, **지금 실제로 구현되어 있는 기능 범위**를 정리한 현황 문서 성격임.

- 기준일: 2026-07-12
- 상태 판정 기준
  - `구현 완료`: 해당 기능의 실행 코드와 호출 경로가 존재하는 상태
  - `검증 완료`: 자동 테스트, 빌드 또는 artifact 검증까지 통과한 상태
  - `미구현`: 현재 저장소에 사용자 호출 경로가 없는 상태

## 검토 범위

- 포함 범위
  - `apps/api/src`
  - `apps/api/migrations`
  - `apps/console/src`
  - `packages/contracts/src`
  - `examples/*/src`
  - `examples/*/manifest.json`
  - 예제별 `README.md`, `record-schema.json`, 샘플 리소스
  - `.agents/skills/site-app-manager`의 계약 문서, CLI, 로컬 개발 서버, 검증기, 테스트
  - 루트 workspace 설정과 `docker-compose.yml`
- 제외 범위
  - `node_modules/`
  - `dist/` 산출물
  - 빌드 결과물과 `tsbuildinfo`
  - 제품 기능을 구현하지 않는 에이전트 프롬프트 파일

## 제품 한 줄 요약

정적 웹앱을 앱 단위로 등록하고, 버전 업로드와 draft/production 배포를 관리하며, 앱별 JSON/Markdown 리소스, JSONB 레코드, 사용자 파일을 런타임 API로 제공하는 내부용 배포 플랫폼 POC임.

## 주요 사용자

- 앱 제작자
  - 정적 산출물과 manifest를 업로드하는 주체
  - records/resources/files capability와 schema·MIME 제한을 정의하는 주체
- 운영 담당자
  - 운영 콘솔에서 앱 상태, 배포 버전, 리소스 리비전을 확인하고 publish/rollback/restore를 수행하는 주체
- 배포된 앱 사용자
  - 배포된 정적 앱 안에서 records/resources 데이터를 조회·수정하고 파일을 업로드하는 주체

## 기능 요약

| 영역 | 기능 | 현재 구현 상태 |
| --- | --- | --- |
| 앱 등록 | 앱 이름, slug, capability, record schema 등록 | 구현 완료 |
| 버전 관리 | 정적 artifact 업로드, draft URL 발급, 운영 publish, rollback | 구현 완료 |
| 런타임 연동 | 배포 컨텍스트 자동 발견 SDK, records/resources/files/LLM API 제공 | 구현 완료·검증 완료 |
| LLM gateway | 서버 credential 기반 모델 목록, non-stream Responses, function tool 전달 | 구현 완료·fixture 검증 완료 |
| 콘텐츠 관리 | JSON/Markdown 리소스 저장, ETag 갱신, 리비전 이력, restore | 구현 완료 |
| 데이터 관리 | JSON Schema 기반 record CRUD, 검색, 정렬, 페이지네이션 | 구현 완료 |
| 파일 관리 | 앱별 사용자 파일 업로드, 목록, 다운로드, MIME·크기 제한 | 구현 완료·검증 완료 |
| 초기 데이터 적재 | CSV 최초 1회 import, 타입 강제 변환, 헤더 검증 | 구현 완료 |
| 운영 콘솔 | 앱 목록, 버전 대장, artifact ZIP 다운로드·재업로드, 리소스 원문/리비전 확인, publish/rollback/restore | 구현 완료 |
| 제작 지원 | 로컬 런타임 서버, artifact 사전 검증, 관리 API CLI | 구현 완료·검증 완료 |
| 운영 기반 | PostgreSQL 메타데이터/레코드 저장, MinIO artifact/리소스 저장, 상태 점검 | 구현 완료 |
| 예제 앱 | 재고 관리, 요청 관리, 서비스 카탈로그, 장애 핸드북 | 구현 완료 |
| 인증/권한 | 사용자 인증, 앱별 권한, 감사 로그 | 미구현 |
| 콘솔 작성 기능 | 기존 artifact 다운로드·재업로드 구현, 앱 생성·리소스 편집 미구현 | 부분 구현 |

## 기능 이용 경로

| 사용자 작업 | 콘솔 | 관리 API | CLI | 배포 앱 SDK |
| --- | --- | --- | --- | --- |
| 앱 생성 | 미지원 | 지원 | 지원 | 해당 없음 |
| artifact 업로드와 draft 생성 | 미지원 | 지원 | 지원 | 해당 없음 |
| 버전 목록 확인 | 지원 | 지원 | 지원 | 해당 없음 |
| publish/rollback | 지원 | 지원 | 지원 | 해당 없음 |
| CSV 초기 적재 | 미지원 | 지원 | 지원 | 해당 없음 |
| record CRUD | 미지원 | runtime API 지원 | 미지원 | 지원 |
| 리소스 생성·수정 | 미지원 | 지원 | 지원 | 읽기만 지원 |
| 리소스 원문·리비전 확인 | 지원 | 지원 | 지원 | 현재 원문 읽기만 지원 |
| 리소스 restore | 지원 | 지원 | 지원 | 미지원 |
| 사용자 파일 업로드·목록·다운로드 | 미지원 | runtime API 지원 | 미지원 | 지원 |

## 상세 Feature List

### 1. 앱 등록과 계약 관리

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 앱 생성 | `name`, `slug`, capability 설정으로 앱 등록 가능 | `slug` 중복 차단 |
| capability 선언 | 앱별로 `records`, `resources`, `files` 사용 여부를 선언 가능 | 모두 비활성화 시 정적 앱으로 동작 |
| record schema 등록 | records 기능 사용 시 JSON Schema 등록 가능 | records 사용 앱은 schema 필수 |
| manifest 계약 검증 | 업로드 시 contract version, slug, entrypoint, 파일 목록 검증 | 계약 위반 시 업로드 거부 |
| runtime SDK 버전 고정 | runtime API 사용 앱은 지정된 SDK 버전과 embed 경로 필수 | LLM 앱은 1.1.0 사용 |

### 2. 정적 앱 버전 업로드와 배포

| Feature | 설명 | 비고 |
| --- | --- | --- |
| artifact 업로드 | manifest와 파일 목록을 함께 받아 버전 생성 | 파일별 base64 업로드 방식 |
| artifact 다운로드 | 선택한 immutable version의 파일을 ZIP으로 다운로드 | manifest·runtime data 제외 |
| ZIP 재업로드 | 기준 version manifest를 재사용해 수정 ZIP을 새 draft로 생성 | 기존 version과 production pointer 불변 |
| ZIP artifact 검증 | 경로, 중복, symlink, 확장자, UTF-8, JSON, 외부 dependency, 파일 수·크기 검증 | 계약 위반 시 저장 전 거부 |
| 파일 경로 안전성 검증 | 상대 POSIX 경로만 허용하고 이상 경로 차단 | `..`, 절대경로, 역슬래시 차단 |
| 파일 용량 제한 | 정적 파일당 10MB 제한 | 과대 artifact 방지 |
| 업로드 파일 수 제한 | 버전당 최대 500개 파일 허용 | 계약 검증 단계에서 차단 |
| draft URL 발급 | 업로드 직후 immutable draft URL 반환 | 운영 배포 전 검수용 |
| 버전 목록 조회 | 앱별 초안/배포 버전 이력 조회 가능 | 생성일, 배포일 포함 |
| 운영 publish | 특정 버전을 현재 운영 버전으로 승격 가능 | `/sites/{slug}/` URL 연결 |
| rollback | 이전 버전으로 운영 포인터 복귀 가능 | 재업로드 없이 포인터 변경 |
| 업로드 실패 롤백 | 저장 도중 실패 시 저장 객체와 버전 메타데이터 정리 | 부분 업로드 잔여물 최소화 |

### 3. 배포 URL과 런타임 컨텍스트

| Feature | 설명 | 비고 |
| --- | --- | --- |
| draft 서빙 | draft 버전의 정적 파일 직접 조회 가능 | 캐시 비활성화 |
| production 서빙 | 운영 중인 버전의 정적 파일 서빙 | 기본 CSP 헤더 포함 |
| 배포 컨텍스트 조회 | draft/production URL에서 앱 ID, slug, version, capability 확인 가능 | 앱 코드에서 관리 API 탐색 불필요 |
| 런타임 앱 조회 | slug 기준으로 런타임 앱 식별 가능 | 배포된 앱 전용 |
| 버전 고정 SDK 배포 | `/__platform/sdk/1.0.0/platform-runtime.js`, `/__platform/sdk/1.1.0/platform-runtime.js` 제공 | 기존 데이터 앱 호환성과 LLM 확장 분리 |

### 4. Records 데이터 기능

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 레코드 생성 | 배포 앱이 runtime API를 통해 레코드 생성 가능 | schema 검증 적용 |
| 레코드 조회 | 단건 조회 가능 | app 범위 내 조회 |
| 레코드 수정 | patch 방식으로 일부 필드 수정 가능 | 최종 저장 전 전체 schema 재검증 |
| 레코드 삭제 | 단건 삭제 가능 | 즉시 삭제 |
| 목록 조회 | 페이지, 페이지 크기, 검색어, 정렬 키, 정렬 방향 지원 | 최대 pageSize 100 |
| 전문 검색 수준 조회 | `data::text ILIKE` 기반 텍스트 검색 지원 | 단순 검색 |
| schema 기반 정렬 허용 | schema에 정의된 속성만 정렬 키로 허용 | 임의 필드 정렬 방지 |
| capability 게이트 | records 비활성화 앱은 record API 사용 불가 | 409 응답 |

### 5. CSV 초기 적재

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 최초 1회 import | 빈 앱에서만 CSV import 허용 | 재실행 시 충돌 응답 |
| 헤더 검증 | 헤더 없음, 빈 헤더, 중복 헤더 거부 | 조용한 데이터 손상 방지 |
| 타입 강제 변환 | schema 기준으로 number, integer, boolean, nullable 변환 | boolean은 `true/false`만 허용 |
| 파일 크기/행수 제한 | 10MB, 10,000행, 100열 제한 | POC 운영 범위 제어 |
| schema 적합성 검증 | CSV 각 행을 schema로 검증 후 저장 | 잘못된 초기 데이터 차단 |

### 6. JSON/Markdown 리소스 관리

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 리소스 저장 | 앱별 JSON, Markdown 파일 저장 가능 | `.json`, `.md`만 허용 |
| 리소스 조회 | 현재 활성 리소스 원문과 ETag 조회 가능 | JSON/Markdown 원문 반환 |
| 낙관적 동시성 제어 | 신규 생성은 `If-None-Match: *`, 수정은 `If-Match` 필수 | 최신성 충돌 방지 |
| 리소스 크기 제한 | 1MB 제한 | 과대 콘텐츠 방지 |
| JSON 문법 검증 | 잘못된 JSON 저장 차단 | Markdown은 MIME 기준 허용 |
| 리소스 목록 조회 | 현재 활성 리소스 목록 조회 가능 | 경로, 사이즈, ETag, 현재 리비전 포함 |
| 리비전 이력 조회 | 리소스별 변경 이력 목록 조회 가능 | 생성 시각 포함 |
| 과거 리비전 restore | 이전 리비전을 현재 버전으로 복원 가능 | 새 immutable revision 생성 방식 |
| 중첩 경로 지원 | `runbooks/sev-1.md` 같은 nested path 지원 | wildcard endpoint 제공 |
| 런타임 읽기 제공 | 배포 앱이 runtime API로 리소스를 읽을 수 있음 | 앱 코드에서 관리 API 직접 사용 불필요 |

### 6.1. 사용자 파일 저장

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 파일 업로드 | 배포 앱이 base64 본문으로 사용자 파일 저장 가능 | 앱별 UUID object key 사용 |
| 파일 목록 | 앱 범위의 파일 메타데이터를 최신순 조회 가능 | object key 비노출 |
| 파일 다운로드 | UUID 파일 ID로 원문 Blob 조회 가능 | app ID와 file ID 동시 검증 |
| MIME allowlist | manifest에서 허용 MIME 목록 선언 | 기본값은 PNG, JPEG, PDF, text |
| 파일 크기 제한 | 앱별 제한과 플랫폼 5MiB 상한 적용 | 초과 시 413 응답 |
| 저장 실패 보상 | 메타데이터 저장 실패 시 신규 MinIO 객체 삭제 | 원래 DB 오류 유지 |
| 로컬 parity | 로컬 서버에서도 업로드·목록·다운로드와 재시작 후 지속성 제공 | `.site-app`에만 저장 |
| 잔여 범위 | 파일 삭제와 앱별 총 저장량 quota | 현재 미구현 |

### 7. 운영 콘솔

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 앱 레지스터 목록 | 등록 앱 목록, slug, capability badge, 운영 여부 표시 | records/resources/files/static 구분 |
| 앱 선택 기반 상세 화면 | 선택 앱 기준으로 버전/리소스 정보를 병렬 조회 | 앱 전환 경쟁 조건 방지 처리 포함 |
| 배포 현황 보드 | live URL, latest draft URL 표시 | 새 창 열기 가능 |
| 버전 대장 | 버전 상태, 생성 시각, 배포 시각 확인 | draft/published/current 구분 |
| artifact ZIP 다운로드 | 각 버전의 정적 파일을 로컬 수정용 ZIP으로 받기 | version별 제공 |
| 수정 ZIP 재업로드 | 선택한 기준 버전 manifest로 수정본을 새 draft 생성 | 성공 후 latest draft 갱신 |
| publish 실행 | 초안 버전을 운영으로 승격 가능 | 콘솔 버튼 제공 |
| rollback 실행 | 과거 버전으로 복귀 가능 | 사용자 확인 후 실행 |
| 리소스 목록 | 리소스 경로, 타입, 크기, 수정 시각 표시 | resources capability 앱만 노출 |
| 리소스 원문 검사 | JSON pretty print, Markdown 원문 확인 가능 | inspector 패널 제공 |
| 리비전 목록 | 현재/과거 리비전 목록 확인 가능 | current 여부 표시 |
| 리비전 restore | 특정 리비전을 현재 콘텐츠로 복원 가능 | 사용자 확인 후 실행 |
| 부분 실패 처리 | 버전 조회 실패와 리소스 조회 실패를 분리 처리 | 일부 정보만 실패해도 화면 유지 |
| 패널 단위 재시도 | 앱 목록, 상세, 리소스 원문 각각 다시 시도 가능 | 운영 사용성 보강 |

### 8. 배포 앱용 Runtime SDK

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 배포 컨텍스트 자동 발견 | 현재 URL이 draft인지 production인지 보고 context endpoint 자동 호출 | 앱 코드 단순화 |
| slug 기반 연결 | 필요 시 slug로도 런타임 연결 가능 | 특수 진입 경로 대응 |
| 공통 에러 모델 | HTTP status, code, details, request ID를 포함한 오류 제공 | 앱단 예외 처리 일관화 |
| 일반 요청 타임아웃 | records/resources/files 요청에 기본 10초 타임아웃 적용 | abort signal 지원 |
| records API 래핑 | list/get/create/update/delete 제공 | 브라우저 앱용 JS 인터페이스 |
| resources API 래핑 | `get(path)` 제공 | ETag와 content-type 함께 반환 |
| files API 래핑 | `list/upload/get` 제공 | 다운로드는 Blob 반환 |
| LLM 모델 목록 | `llm.models.list()`로 서버 allowlist 조회 | credential 비노출 |
| LLM Responses | `llm.responses.create()`로 text·function tool 요청 | non-stream, stateless, 자동 retry·SDK timeout 없음 |

### 9. 제작·배포 지원 도구

| Feature | 설명 | 비고 |
| --- | --- | --- |
| artifact 사전 검증 | 디렉터리 또는 ZIP을 업로드 전에 검사 | 루트 `index.html`, 경로, 확장자, UTF-8, JSON 문법 검사 |
| artifact 패키징 제한 | 최대 500개 파일, 파일당 10MB, 전체 8MB 기본 제한 적용 | 로컬 검증기 기본값이며 API의 파일당 제한과 구분 필요 |
| 소스·설정 파일 차단 | 서버 코드, 설정 파일, 비밀정보가 포함될 가능성이 있는 파일 거부 | 정적 산출물만 업로드하는 경계 |
| 로컬 런타임 미리보기 | 업로드 없이 production URL 구조와 Runtime SDK를 로컬에서 실행 | 정적 서빙과 CSP 포함 |
| 로컬 records 저장 | 로컬 미리보기에서 record CRUD와 schema 검증 제공 | `.site-app`에 로컬 상태 저장, 원격 데이터와 자동 동기화하지 않음 |
| 로컬 resources 조회 | 로컬 미리보기에서 JSON/Markdown 리소스 읽기 제공 | 읽기 전용 |
| 로컬 LLM fixture | 모델 목록과 순차 Responses queue 제공 | 외부 호출 없음, 동시 소비 잠금, 재시작 시 초기화 |
| 관리 API CLI | 앱 생성, 업로드, 버전 조회, publish, rollback, CSV import, 리소스 조회·갱신·restore 지원 | 제작자와 자동화 에이전트용 |

### 10. 운영 데이터와 실행 기반

| Feature | 설명 | 비고 |
| --- | --- | --- |
| 관계형 메타데이터 저장 | 앱, 버전, 현재 운영 포인터, 리소스 리비전, record를 PostgreSQL에 저장 | DB는 cascade 구조이나 앱 삭제 API는 없음 |
| 객체 저장 | 정적 artifact와 JSON/Markdown 원문을 MinIO에 저장 | DB에는 object key와 메타데이터 저장 |
| 데이터베이스 migration | 초기 schema와 resource restore용 revision 정책 변경 제공 | SQL migration 2개 제공 |
| 서비스 상태 점검 | PostgreSQL과 객체 저장소 연결 상태 확인 | `/health` 제공 |
| 로컬 인프라 구성 | PostgreSQL, MinIO, API를 Docker Compose로 실행 가능 | 콘솔은 compose에 포함되지 않음 |

## 예제 앱 기준 검증된 업무 시나리오

### 1. CSV Inventory Lab

- 재고 데이터 목록 조회
- SKU, 품목명, 카테고리, 수량, 활성 상태 관리
- 검색, 정렬, 페이지네이션
- 품목 생성, 수정, 삭제
- 총 품목 수, 현재 페이지 수, 총 수량 집계
- CSV 초기 적재 후 records API 운영 전환 시나리오 검증

### 2. Project Request Tracker

- 요청 목록 조회
- 제목 검색
- 상태 필터, 담당자 필터
- 상태별 건수 집계
- 신규 요청 접수, 수정, 삭제
- 요청일, 우선순위, 부서, 담당자 관리
- 모바일 카드형 레이아웃을 포함한 records 중심 업무앱 시나리오 검증

### 3. Internal Service Catalog

- 서비스명/설명/프로토콜 검색
- 담당 팀 필터, 상태 필터
- 상태 우선순위 기반 정렬
- 서비스 상세 다이얼로그
- runbook/dashboard/docs 외부 링크 연결
- JSON 리소스 즉시 새로고침
- artifact 재배포 없이 운영 데이터만 갱신하는 시나리오 검증

### 4. Incident Field Handbook

- SEV-1, SEV-2, SEV-3 런북 네비게이션
- 심각도 필터
- Markdown 원문 포함 전문 검색
- `/` 단축키 검색 포커스
- 안전한 Markdown 렌더링
- 리소스 refresh 후 운영 문서 즉시 반영 시나리오 검증

## 현재 제약과 미구현 범위

### 구현 범위상 제약

- 내부 POC 기준 구조이며 외부 사용자용 서비스 설계는 아직 아님
- 사용자가 미리 빌드한 정적 산출물을 받는 artifact hosting 구조이며 플랫폼 build pipeline은 없음
- 정적 웹앱 배포가 전제이며 서버 실행형 앱 호스팅은 없음
- records/resources/files 외의 manifest capability 체계는 없으며 LLM은 SDK 1.1.0의 공통 runtime API로 제공함
- 배포 앱의 리소스 접근은 읽기 전용이며 쓰기는 관리 API/CLI 경로로만 가능함
- 리소스 쓰기와 앱 생성은 API 중심이며 콘솔은 기존 artifact의 ZIP 다운로드·재업로드만 제공함
- 로컬 개발 데이터는 원격 데이터와 분리되며 자동 승격·동기화되지 않음

### 미구현 또는 차기 검토 필요 항목

- 사용자 로그인, 역할 기반 권한, 앱별 접근 제어
- 감사 로그와 변경 이력 감사 화면
- 승인 워크플로우와 다단계 배포 정책
- 운영 콘솔에서의 앱 생성과 리소스 직접 편집
- 앱 정보·capability·record schema 수정과 앱/버전 삭제
- 외부 API connector catalog와 외부 API proxy
- 사용자 파일 삭제와 앱별 총 저장량 quota
- 운영 지표, 로그 조회, 알림 화면
- 고가용성, 추가 장애 주입, 대규모 운영 제약 대응

## 코드 검증 결과

2026-07-12 로컬 검증 결과임.

| 검증 항목 | 결과 |
| --- | --- |
| workspace 자동 테스트 | 41개 통과: API 30개, 콘솔 6개, 공통 계약 5개 |
| site-app-manager 도구 테스트 | 13개 통과 |
| TypeScript typecheck | 전체 workspace 통과 |
| production build | API, 콘솔, 공통 계약 패키지 통과 |
| 예제 artifact 검증 | 4개 예제 모두 오류·경고 없이 통과 |
| 예제별 추가 검증 | Request Tracker build/verify 통과, Incident Handbook build 통과 |

실제 PostgreSQL·MinIO를 연결한 전체 배포 E2E와 브라우저 수동 시나리오는 이번 검토 범위에서 미실행 상태임.

## 기획 관점 해석

이 저장소의 현재 제품 가치는 **정적 앱 배포 자체**보다도,  
`정적 앱 + 플랫폼이 제공하는 공통 데이터/콘텐츠 API` 조합으로 사내 업무용 마이크로 앱을 빠르게 올리고 운영하는 데 있음.

즉 현재 POC의 핵심 메시지는 다음과 같음.

1. 앱 코드는 정적 artifact로 배포 가능함
2. 앱별 데이터는 records API로 운영 가능함
3. 앱별 운영 콘텐츠는 JSON/Markdown 리소스로 즉시 교체 가능함
4. 앱별 사용자 파일은 선언된 MIME·크기 범위에서 저장·조회 가능함
5. 앱은 server-side credential을 노출하지 않고 allowlisted LLM을 호출 가능함
6. 운영자는 콘솔에서 버전과 콘텐츠 리비전을 추적하고 복구 가능함

이 기준에서 다음 단계 기획은 `콘솔 작성 기능 추가`, `권한 체계 추가`, `배포 승인/감사 체계 추가` 중 무엇을 우선할지 결정하는 흐름이 자연스러움.

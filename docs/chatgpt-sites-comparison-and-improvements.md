# Site App Platform POC와 ChatGPT Sites 비교 및 개선 제안

> 분석 기준일: 2026-07-12  
> 비교 대상: 현재 저장소의 `Site App Platform POC`와 공개 베타 상태의 `ChatGPT Sites`

## 1. 결론

두 제품은 모두 웹앱 배포와 영속 데이터를 다루지만 출발점이 다름.

- 현재 프로젝트는 **coding agent가 이미 만든 정적 산출물을 빌드 없이 업로드하는 독립형 플랫폼**임.
- ChatGPT Sites는 **프롬프트 또는 로컬 소스 프로젝트를 ChatGPT가 생성·수정·빌드·저장·배포·공유하는 관리형 제품**임.
- 현재 프로젝트가 더 명확한 부분은 아티팩트 계약, 관리 API와 Runtime API의 분리, CSV 기반 레코드 초기화, JSON/Markdown 리소스의 ETag·리비전 복원임.
- ChatGPT Sites가 앞선 부분은 소스 커밋과 배포 버전의 연결, 사용자·그룹 기반 접근 제어, D1/R2 저장소, 환경 변수·시크릿, 커스텀 도메인, 워크스페이스 관리 기능임.
- 따라서 현재 프로젝트의 올바른 개선 방향은 Sites의 빌드·대화형 생성 기능을 복제하는 것이 아니라 **아티팩트 중심 정체성을 유지하면서 배포 무결성, 접근 제어, 시크릿, 범용 파일 저장소를 보강하는 것**임.

## 2. 분석 범위와 가정

### 비교 기준

- 현재 프로젝트의 구현 사실은 [README](../README.md), [Feature List](feature-list.md), [2026-07-11 Review](review-2026-07-11.md), API·콘솔·마이그레이션·테스트 코드 기준임.
- ChatGPT Sites의 기능은 OpenAI 공식 [Sites 개발자 가이드](https://learn.chatgpt.com/docs/sites)와 [생성 및 관리 안내](https://help.openai.com/en/articles/20001339) 기준임.
- ChatGPT Sites는 공개 베타이므로 기능, 한도, 플랜·지역별 제공 범위가 바뀔 수 있음.
- 공식 문서에 없는 Sites 내부 구현은 추정하지 않음.

### 현재 프로젝트의 유지 전제

- 플랫폼 내부 빌드 파이프라인 추가 제외임.
- 사용자가 빌드한 정적 산출물 업로드 방식 유지임.
- 배포 앱은 브라우저 전용 앱이라는 경계 유지임.
- 외부 API는 향후 플랫폼 등록형 connector catalog를 통한 사용만 허용하는 방향임.
- 현재 POC의 인증 생략 결정은 데모 범위에 한정하며, 외부 공개 또는 다중 사용자 전환 전에는 재검토가 필요함.

## 3. 현재 프로젝트 기준선

### 구현 완료 범위

- 앱 생성, 버전 업로드, draft URL, publish, 이전 버전 rollback 지원
- 업로드 파일과 manifest 일치 검증, 안전한 상대 경로 검증, 비정상 base64 차단
- 관리 API와 배포 앱용 Runtime API 분리
- 동일 출처 Runtime SDK `1.0.0`을 통한 배포 컨텍스트·요청 처리
- PostgreSQL JSONB 기반 레코드 CRUD와 record schema 검증
- CSV 최초 1회 import, 타입 변환, 헤더 검증
- JSON/Markdown 리소스 저장, ETag 기반 갱신, 리비전 조회·복원
- 앱별 MIME·크기 제한을 적용한 사용자 파일 업로드·목록·다운로드
- PostgreSQL, MinIO, Fastify API, React 관리 콘솔 구성
- 정적·레코드·리소스 사용 시나리오용 샘플 앱 제공

### 현재 확인된 위험

- 사용자 인증, 앱별 권한, 공유 범위, 감사 이벤트 부재
- 사용자 파일 삭제·앱별 총 저장량 quota 부재
- 앱별 환경 변수·시크릿 관리 부재
- 커스텀 도메인, 앱 비활성화·삭제, 사용량 한도 기능 부재
- 단일 VM·PostgreSQL·MinIO 구성에 따른 고가용성 부재

### 현재 검증 상태

- TypeScript 테스트 41개와 Python 도구 테스트 13개 통과
- TypeScript 타입 검사 통과
- API·계약 패키지·관리 콘솔 빌드 통과

## 4. ChatGPT Sites 기준선

공식 문서에서 확인되는 핵심 기능은 다음과 같음.

- 프롬프트에서 새 사이트 생성 또는 호환되는 로컬 프로젝트 배포
- ChatGPT 안에서 미리보기, 자연어 수정, 저장 버전 관리, 배포, 공유 수행
- 로컬 프로젝트와 hosted project를 `.openai/hosting.json`의 `project_id`로 연결
- 로컬 소스 배포 시 저장 버전을 Git commit과 연결
- `저장 버전 생성`과 `프로덕션 배포`의 명시적 분리
- D1 기반 관계형 데이터 저장과 R2 기반 파일 저장
- 워크스페이스 사용자 식별, 공개 인증, 외부 ID 공급자 사용 가능
- 소유자·초대 사용자·워크스페이스·인터넷 공개 등 접근 범위 설정
- 호스팅 환경 변수와 시크릿 관리
- 지원되는 계정에서 커스텀 도메인 연결
- 워크스페이스 관리자에 의한 Sites 사용·공개 배포 통제

공개 베타의 제약도 존재함.

- 플랜, 지역, 워크스페이스 설정에 따른 가용성 차이
- 계정 또는 워크스페이스 단위 사용량 한도
- 일부 프레임워크, 사설 네트워크, 데이터베이스, 백그라운드 서비스, 호스팅 패턴 미지원 가능성
- 출시 시점 데이터 레지던시·추론 레지던시 미지원
- 모든 배포 URL이 프로덕션 URL이므로 배포 전 저장 버전 검토 필요

## 5. 핵심 차이

| 비교 축 | 현재 프로젝트 | ChatGPT Sites | 판단 |
|---|---|---|---|
| 주 사용자 | coding agent와 플랫폼 운영자 | ChatGPT 사용자와 팀 | 현재 프로젝트가 agent-first에 더 명확함 |
| 입력 단위 | 완성된 정적 아티팩트 + manifest | 프롬프트 또는 로컬 소스 프로젝트 | 제품 경계가 다름 |
| 빌드 책임 | 사용자 또는 coding agent | Sites 관리 빌드 | 현재 방식 유지 권장 |
| 소스 연결 | 필수 연결 없음 | hosted project와 로컬 프로젝트 연결 | 선택적 provenance 보강 필요 |
| 버전 기준 | 업로드된 불변 아티팩트 버전 | 빌드된 저장 버전과 Git commit | 현재 버전에 digest·commit 메타데이터 필요 |
| 검토 흐름 | draft URL 후 publish | 저장 버전 후 production deploy | 현재 프로젝트의 draft가 POC 검토에는 더 직관적임 |
| rollback | 이전 버전으로 운영 포인터 변경 | 저장 버전 재배포 가능 | 유사한 수준이나 감사 기록 보강 필요 |
| 구조화 데이터 | record schema + JSONB CRUD + CSV import | D1 관계형 데이터베이스 | 현재 방식은 단순 POC에 강점, 관계·마이그레이션에는 한계 |
| 파일 저장 | 정적 파일과 JSON/Markdown 리소스 | R2 범용 object storage | 사용자 파일 업로드 기능 격차 존재 |
| 데이터 버전 | 리소스별 ETag·리비전·복원 | 공개 문서에 세부 리비전 계약 미기재 | 현재 프로젝트의 명시적 강점 |
| 앱 접근 제어 | 없음 | 소유자·초대·워크스페이스·공개 범위 | 제품화 전 핵심 격차 |
| 앱 사용자 식별 | 없음 | 워크스페이스 identity 또는 별도 인증 | 내부 도구 시나리오의 핵심 격차 |
| 환경 변수·시크릿 | 없음 | hosted environment values 제공 | 외부 API 연동 전 필수 격차 |
| 커스텀 도메인 | 없음 | 지원 계정에서 제공 | 후순위 제품 기능 격차 |
| 운영 통제 | 관리 콘솔 중심 | ChatGPT Sites UI와 workspace admin 정책 | 현재 프로젝트에 disable·delete·audit 필요 |
| 배포 UX | API·CLI·관리 콘솔 | 대화형 생성·수정·배포 | 대상 사용자 차이이며 직접 복제 불필요 |
| 인프라 통제 | 자체 호스팅 가능 | OpenAI 관리형 호스팅 | 현재 프로젝트의 배포 독립성 강점 |
| 가용성 제약 | 자체 운영 역량에 종속 | 베타 플랜·지역·정책에 종속 | 요구 환경에 따른 선택 기준 |

## 6. 현재 프로젝트의 차별점

### 6.1 빌드 없는 결정적 배포

동일한 아티팩트를 그대로 저장·검토·배포할 수 있어 프레임워크와 빌드 환경에 덜 종속적임. coding agent가 산출물 생성을 끝낸 뒤 플랫폼에는 배포 책임만 넘기는 구조가 단순함.

### 6.2 명시적인 Runtime 경계

배포 앱이 관리 API를 직접 탐색하지 않고 동일 출처 Runtime SDK만 사용하도록 제한한 구조임. 향후 인증, capability enforcement, rate limit를 서버 경계에 추가하기 쉬운 형태임.

### 6.3 데이터 변경 계약의 구체성

CSV 최초 import, record schema, ETag, 리소스별 리비전, 복원 동작이 구체적임. 특히 코드 rollback과 runtime data rollback을 독립적으로 다루는 점이 안전함.

### 6.4 자체 호스팅과 제품 독립성

특정 ChatGPT 플랜·지역·워크스페이스 정책에 의존하지 않으며, 데이터 위치와 인프라 운영 방식을 직접 선택할 수 있음.

## 7. 개선 우선순위

### P0. 현재 POC의 신뢰성 보강

#### P0-1. 아티팩트 provenance와 무결성

버전마다 `artifactSha256`, `manifestVersion`, `sourceCommit` 선택값, `createdBy` 선택값을 저장하는 개선임. 빌드를 플랫폼으로 가져오지 않고도 어떤 입력이 배포되었는지 증명하기 위한 최소 장치임.

수용 기준:

- 동일한 manifest와 파일 집합에서 항상 동일한 canonical digest 생성
- 업로드 완료 후 저장된 객체의 digest 재검증
- 버전 목록과 상세 API에서 digest·source commit 확인 가능
- publish 시 업로드 이후 객체 변조 또는 누락 감지 시 실패

#### P0-2. publish 사전검사와 배포 감사 기록

publish를 단순 포인터 변경이 아니라 검증된 상태 전이로 만드는 개선임.

수용 기준:

- entrypoint, manifest 파일 집합, Runtime SDK 버전 재검증
- draft smoke check 결과 또는 명시적 override 없이는 publish 불가
- publish·rollback 이벤트에 대상 버전, 이전 버전, 시각, actor, 사유 기록
- 실패한 publish가 현재 운영 포인터를 변경하지 않음

#### P0-3. 리소스 복원 동시성·저장 일관성 (구현 완료)

기존 review에 남은 데이터 무결성 위험을 닫는 개선임.

수용 기준:

- restore API에 `If-Match` 필수 적용
- stale ETag 사용 시 `412 Precondition Failed` 또는 일관된 도메인 오류 반환
- MinIO 성공 후 DB 실패 시 orphan 탐지·정리 또는 재시도 가능한 outbox 기록
- 장애 주입 테스트로 객체 저장, DB 갱신, 복원 실패 시나리오 검증

### P1. Sites와 경쟁 가능한 제품 기본기

#### P1-1. 최소 접근 제어 모델

초기에는 복잡한 조직 RBAC보다 `private`, `workspace`, `public` 세 모드와 owner 개념만 도입하는 개선임. 현재 인증 생략 POC를 유지해야 한다면 기능 플래그 뒤에 두고 외부 공개 전 활성화하는 방식이 적절함.

수용 기준:

- 신규 앱 기본값 `private`
- 관리 API와 draft URL은 owner 또는 명시적 운영자만 접근 가능
- production URL은 앱의 access mode에 따라 일관되게 허용·거부
- Runtime API가 검증된 app·visitor context만 신뢰
- 권한 변경과 접근 실패를 감사 이벤트로 기록

#### P1-2. 환경 변수·시크릿 관리

connector catalog와 외부 API proxy보다 먼저 필요한 기반 기능임. 브라우저 번들에 시크릿을 주입하지 않고 플랫폼 proxy에서만 참조하는 구조가 필요함.

수용 기준:

- 값 조회 시 평문 재노출 금지
- 앱·환경별 key 생성, 변경, 삭제, 회전 지원
- 버전과 시크릿 값을 분리하고 재배포 없이 회전 가능한 정책 정의
- 로그, 오류 응답, 관리 콘솔에서 secret masking 적용
- Runtime SDK로 시크릿 직접 전달 금지

#### P1-3. 범용 파일 저장 capability (부분 구현 완료)

현재 JSON/Markdown 리소스와 별도로 이미지·문서·오디오 등 사용자 업로드를 위한 object capability 추가 개선임.

수용 기준:

- manifest에서 `files.enabled`와 크기·MIME 허용 목록 선언
- Runtime SDK를 통한 업로드·목록·다운로드 지원 완료, 삭제는 후속 범위
- 앱 간 object key 격리와 추측 불가능한 식별자 적용
- 파일 크기·MIME 제한 적용 완료, 앱별 총 사용량 제한은 후속 범위
- 레코드 삭제와 파일 수명주기 관계 명시

#### P1-4. 앱 수명주기

운영자가 잘못 배포된 앱을 즉시 내리고 안전하게 정리할 수 있는 기능임.

수용 기준:

- `active`, `disabled`, `deleting`, `deleted` 상태 정의
- disable 즉시 production·Runtime API 접근 차단
- delete 전 데이터 보존·삭제 범위 미리보기 제공
- slug 재사용 정책과 복구 가능 기간 명시

### P2. 차별화와 운영 확장

#### P2-1. 등록형 connector catalog

임의 외부 URL 호출을 허용하지 않고 플랫폼이 등록한 connector만 server-side proxy로 제공하는 기능임.

수용 기준:

- connector별 허용 host, method, path, timeout, 응답 크기 정책
- 앱별 connector grant와 secret binding
- 요청·응답의 민감 정보 마스킹
- rate limit, circuit breaker, 감사 이벤트 적용
- 브라우저가 provider credential을 직접 수신하지 않음

#### P2-2. 관계형 데이터 모델과 schema migration

JSONB record schema가 복잡한 내부 도구의 관계·인덱스·마이그레이션 요구를 받기 시작할 때만 도입하는 개선임. POC 단계의 선제 구현은 비권장임.

수용 기준:

- schema diff와 파괴적 변경 탐지
- migration dry-run과 rollback 또는 forward-fix 정책
- 앱 버전과 data schema 호환성 검증
- 인덱스와 쿼리 제한 정책 제공

#### P2-3. 사용량·감사·관리 정책

다중 앱 또는 다중 사용자가 실제로 생긴 뒤 필요한 운영 기능임.

수용 기준:

- 앱별 storage·request·record 사용량 집계
- publish, rollback, access 변경, secret 변경, connector 호출 감사 로그
- 앱별 quota와 초과 동작 정의
- 관리자용 disable·조회 API 제공

#### P2-4. 커스텀 도메인

제품 외부 공유가 실제 요구가 된 뒤 추가할 후순위 기능임.

수용 기준:

- domain ownership 검증
- DNS 상태와 인증서 발급 상태 표시
- slug URL과 custom domain의 canonical 정책 정의
- 앱 disable·delete 시 도메인 연결 해제

## 8. 권장 구현 순서

| 단계 | 목표 | 포함 범위 | 완료 판단 |
|---|---|---|---|
| 1 | 배포 신뢰성 | provenance, digest, publish preflight, audit event | 변조·누락·실패 publish가 운영에 반영되지 않음 |
| 2 | 데이터 무결성 | restore ETag, object/DB 일관성, 장애 주입 테스트 | 충돌과 부분 실패가 재현·복구 가능함 |
| 3 | 최소 보안 경계 | owner, 3단계 access mode, draft 보호 | 비인가 관리·draft·runtime 접근 차단 가능함 |
| 4 | 안전한 외부 연동 기반 | env/secrets, server-side secret 사용 | 브라우저와 로그에 secret이 노출되지 않음 |
| 5 | 앱 기능 확장 | 범용 파일 저장 | 이미지·문서 업로드 앱을 manifest로 선언 가능함 |
| 6 | 차별화 | connector catalog | 등록된 외부 API만 정책 안에서 사용 가능함 |
| 7 | 운영 확장 | lifecycle, quota, audit, domain | 다중 앱 운영과 공개 공유가 관리 가능함 |

## 9. 지금 하지 않을 것

- 플랫폼 내부 범용 빌드 서비스 구축
- 모든 프레임워크를 지원하기 위한 adapter 계층
- 임의 외부 API와 사용자 입력 credential 허용
- POC 수요가 없는 조직·그룹·역할 기반의 복잡한 RBAC
- 관계형 데이터 요구가 확인되기 전 범용 SQL 제공
- 단일 POC를 위한 멀티리전·글로벌 고가용성 설계
- ChatGPT Sites의 대화형 사이트 생성 UX 복제

## 10. 최종 권고

현재 프로젝트를 ChatGPT Sites의 축소판으로 만들 필요는 없음. 더 적절한 위치는 **coding agent가 만든 정적 웹앱을 검증 가능한 아티팩트로 받아, 제한된 관리형 backend capability와 함께 자체 호스팅하는 agent-first 배포 플랫폼**임.

가장 먼저 구현할 항목은 인증 전체가 아니라 `artifact provenance + publish preflight + restore 동시성`임. 그다음 실제 외부 공유 시점에 최소 접근 제어와 시크릿 관리를 추가하는 순서가 적절함. 이 순서는 기존 POC의 단순성을 유지하면서도 Sites와 비교했을 때 가장 큰 운영 위험부터 제거하는 경로임.

## 11. 출처

- OpenAI, [Sites 개발자 가이드](https://learn.chatgpt.com/docs/sites)
- OpenAI Help Center, [Creating and managing ChatGPT Sites](https://help.openai.com/en/articles/20001339)
- 현재 프로젝트, [README](../README.md)
- 현재 프로젝트, [Feature List](feature-list.md)
- 현재 프로젝트, [2026-07-11 Review](review-2026-07-11.md)

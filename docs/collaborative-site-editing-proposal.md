# 업로드된 사이트의 로컬 수정·재업로드 결정

## 결정

업로드된 사이트를 다른 사용자가 수정하는 1차 방식은 **현재 버전 ZIP 다운로드 → 로컬 수정 → ZIP 재업로드 → 새 draft 검증 → publish** 흐름으로 확정함.

브라우저 콘텐츠 편집기, Change Set, 실시간 공동 편집, 플랫폼 build pipeline은 이번 범위에서 제외함.

## 사용자 흐름

1. 운영 콘솔에서 수정 기준 버전의 `ZIP 받기` 선택
2. ZIP 압축 해제 후 HTML, CSS, JavaScript, 이미지 등 로컬 수정
3. artifact root 구조를 유지한 ZIP 생성
4. 같은 기준 버전의 `수정본 올리기` 선택
5. 플랫폼 artifact 검증 통과 후 새 immutable draft 생성
6. latest draft URL에서 수정 결과 확인
7. 기존 publish 기능으로 운영 반영

기준 버전과 운영 버전은 변경되지 않으며 재업로드 결과는 항상 새로운 version ID를 갖는 규칙임.

## 다운로드·업로드 계약

### 다운로드

- 선택한 immutable version의 artifact 파일만 포함한 ZIP 제공
- 기존 manifest의 파일 경로와 저장된 바이트 보존
- manifest, records, resources, app-scoped files는 ZIP 제외
- 파일명 형식은 `{slug}-{versionId}.zip`

### 재업로드

- `application/zip` 요청과 `baseVersionId` 전달
- 기준 버전의 name, slug, entrypoint, capability, runtime, record schema 재사용
- 새 ZIP의 파일 경로로 manifest `files` 목록만 재구성
- 기준 manifest의 entrypoint가 ZIP root에 없으면 업로드 거부
- 성공 시 기존 version과 별개의 immutable draft 생성

## 자동 검증

- 상대 POSIX 경로만 허용
- 절대경로, 역슬래시, 빈 segment, `.`, `..` 차단
- 중복 ZIP entry 차단
- symbolic link 차단
- 허용된 브라우저 artifact 확장자만 허용
- source, dependency, 환경설정 파일 차단
- UTF-8 text와 JSON 문법 검증
- 외부 runtime dependency 차단
- 최대 500개 파일
- 파일당 최대 10MiB
- 전체 압축 해제 크기 최대 8MiB
- runtime capability 사용 시 고정 Runtime SDK embedding 확인

검증 실패 시 storage와 version metadata를 생성하지 않는 규칙임. 저장 중 실패 시 이번 업로드가 만든 object와 version metadata만 정리하는 기존 보상 흐름 유지임.

## 콘솔 범위

버전 대장의 각 행에 다음 작업 제공임.

- `ZIP 받기`
- `수정본 올리기`
- draft의 기존 `배포`
- published version의 기존 `롤백`

업로드 성공 후 버전 대장과 latest draft URL을 새로고침하고 새 draft version ID를 표시하는 동작임.

## 현재 제약

- 다운로드 대상은 원본 프로젝트가 아니라 배포용 artifact라는 제약
- minify·bundle된 artifact는 로컬 수정 난도가 높을 수 있다는 제약
- platform build pipeline 부재로 소스 프로젝트의 build는 수정자 책임이라는 제약
- 로그인과 app별 Editor/Owner 권한이 없는 내부 POC라는 제약
- localhost 또는 제한된 내부망 사용 전제

## 후속 후보

외부 사용자 또는 다수 운영자에게 개방하기 전 다음 기능 필요함.

1. 사용자 인증
2. 앱별 Editor/Owner 멤버십
3. Editor의 새 draft 업로드 권한과 Owner의 publish 권한 분리
4. 다운로드, 업로드, publish, rollback 감사 로그

비개발자 콘텐츠 수정 수요가 별도로 확인될 때 JSON/Markdown resource 편집기 검토 가능성임.

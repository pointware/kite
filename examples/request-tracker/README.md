# Project Request Tracker example

CSV로 초기화되는 사내 프로젝트 요청 관리 정적 앱 예제임. 플랫폼의 record API만 사용하며 별도 백엔드 코드나 외부 런타임 의존성 없음.

## 포함 기능

- 요청 목록과 서버 검색
- 상태·담당자 필터
- 신규 접수, 수정, 삭제 확인
- 상태·담당자·우선순위·요청일 관리
- 모바일 카드형 레이아웃과 키보드 접근 가능한 폼
- 버전 고정 Platform Runtime SDK를 통한 배포 컨텍스트와 레코드 연결

## 파일

- `sample-requests.csv`: 최초 가져오기 데이터
- `record-schema.json`: 앱 생성 시 사용할 JSON Schema
- `manifest.json`: 업로드할 `AppManifestV1`
- `src/`: 브라우저 표준 HTML·CSS·JavaScript 원본
- `dist/`: 업로드 전용 빌드 산출물

## 빌드와 검증

```bash
npm run build
npm run verify
python3 ../../.agents/skills/site-app-manager/scripts/validate_artifact.py dist
```

## 업로드 없는 로컬 개발

앱 생성이나 플랫폼 업로드 전에 동일한 Runtime SDK와 records API로 화면과 저장 동작을 확인하는 방법임.

```bash
python3 ../../.agents/skills/site-app-manager/scripts/dev_server.py \
  --artifact dist \
  --manifest manifest.json \
  --seed-csv sample-requests.csv
```

출력된 `http://127.0.0.1:4173/sites/project-request-tracker/`에서 CRUD를 확인하는 방식임. 변경 데이터는 `.site-app/project-request-tracker.json`에 유지되며 `--reset` 실행 시 현재 CSV로 초기화되는 구조임. 이 로컬 데이터는 원격 앱으로 자동 복사되지 않음.

## 플랫폼 API 흐름

플랫폼 API가 `http://localhost:3000`에서 실행 중인 예시임.

```bash
export SITE_APP_API_BASE_URL=http://localhost:3000
CLI=../../.agents/skills/site-app-manager/scripts/platform_api.py

python3 "$CLI" create \
  --name "Project Request Tracker" \
  --slug project-request-tracker \
  --capability records \
  --record-schema record-schema.json
```

응답의 `body.id`를 `APP_ID`로 설정한 뒤 초기 CSV와 정적 버전을 등록함.

```bash
export APP_ID=<created-app-id>
python3 "$CLI" records-import --app-id "$APP_ID" --csv sample-requests.csv
python3 "$CLI" upload --app-id "$APP_ID" --artifact dist --manifest manifest.json
```

업로드 응답의 `body.id`와 `body.draftUrl`을 사용해 draft를 먼저 검증함. 목록·검색·필터·생성·수정·삭제를 확인한 뒤 명시적 승인 후에만 배포함.

```bash
export VERSION_ID=<uploaded-version-id>
python3 "$CLI" publish --app-id "$APP_ID" --version-id "$VERSION_ID"
```

앱은 `Platform.connect()`로 draft 또는 production 배포 컨텍스트를 확인하고 `platform.records` API로 목록·생성·수정·삭제를 수행함. app ID와 내부 Runtime endpoint는 앱 코드에 노출하지 않는 구조임.

초기 CSV 가져오기는 빈 앱에서 한 번만 허용됨. 재실행 시 `409 RECORDS_ALREADY_EXIST`가 정상 동작임.

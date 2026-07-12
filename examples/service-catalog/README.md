# Internal Service Catalog sample

`site-app-manager` 계약으로 만든 JSON 리소스 기반 브라우저 전용 서비스 카탈로그임. 앱 코드는 불변 버전으로 배포되고 서비스 목록은 `services.json` 리비전으로 즉시 갱신되는 구성임.

## 포함 기능

- 서비스 이름·설명·프로토콜 검색
- 담당 팀 및 운영 상태 필터
- 상태 우선순위 기반 결과 정렬
- 서비스 상세, 책임 팀, 중요도, 리전, 최종 갱신 시각
- Runbook·Dashboard·Docs 운영 링크
- 로딩·오류·빈 결과 및 키보드·스크린리더·reduced-motion 대응
- 리소스 재검증을 위한 명시적 새로고침과 `cache: no-store`

## 파일 구성

- `services.json`: 최초 업로드할 mutable JSON 리소스
- `manifest.json`: resources capability를 활성화한 `AppManifestV1`
- `src/`: 읽고 수정할 브라우저 표준 HTML·CSS·JavaScript 소스
- `dist/`: 플랫폼에 업로드할 검증 대상 정적 artifact

빌드 도구와 외부 폰트·스크립트 의존성이 없으므로 `src/`와 `dist/`는 같은 브라우저 표준 파일로 유지됨. 콘텐츠인 `services.json`은 artifact에 포함하지 않고 플랫폼 리소스 API로 분리함.

## 로컬 미리보기

저장소 루트에서 다음 명령 실행 후 `http://localhost:8080/dist/?resource=/services.json` 접속 방식임.

```bash
python3 -m http.server 8080 --directory examples/service-catalog
```

`resource` override는 같은 origin만 허용되며 로컬 미리보기 전용임. 배포 URL에서는 `Platform.connect()`와 `platform.resources.get("services.json")`을 사용하며 app ID와 관리 API를 앱 코드에 노출하지 않는 구조임.

## artifact 검증과 플랫폼 등록

```bash
python3 .agents/skills/site-app-manager/scripts/validate_artifact.py examples/service-catalog/dist

export SITE_APP_API_BASE_URL=http://localhost:3000
python3 .agents/skills/site-app-manager/scripts/platform_api.py create \
  --name "Internal Service Catalog" \
  --slug service-catalog \
  --capability resources

python3 .agents/skills/site-app-manager/scripts/platform_api.py resource-put \
  --app-id APP_ID \
  --path services.json \
  --file examples/service-catalog/services.json \
  --create

python3 .agents/skills/site-app-manager/scripts/platform_api.py upload \
  --app-id APP_ID \
  --artifact examples/service-catalog/dist \
  --manifest examples/service-catalog/manifest.json
```

업로드 응답의 immutable draft URL에서 검색·필터·상세·운영 링크를 확인한 뒤, 명시적 승인 이후에만 해당 version ID를 publish하는 절차임.

## `services.json` 즉시 갱신

1. 현재 리소스를 조회하고 강한 ETag 확보
2. 로컬 JSON 수정 및 구문 검증
3. `If-Match`에 현재 ETag를 전달해 새 리비전 생성
4. 카탈로그의 **데이터 새로고침**으로 즉시 반영 확인

```bash
python3 .agents/skills/site-app-manager/scripts/platform_api.py resource-get \
  --app-id APP_ID --path services.json --output /tmp/services-current.json

python3 .agents/skills/site-app-manager/scripts/platform_api.py resource-put \
  --app-id APP_ID \
  --path services.json \
  --file examples/service-catalog/services.json \
  --etag '"CURRENT_ETAG"'
```

이 변경에는 앱 artifact 재업로드나 새 version publish가 필요하지 않음. `412 Precondition Failed` 발생 시 최신 리소스와 ETag를 다시 가져와 충돌을 확인한 뒤 재시도하는 방식임. 과거 상태 복구는 이전 내용을 덮어쓰지 않고 resource revision restore를 사용하는 방식임.

샘플 운영 링크의 `intranet.example` 주소는 실제 사내 Runbook·Dashboard·Docs 주소로 교체가 필요한 예시값임.

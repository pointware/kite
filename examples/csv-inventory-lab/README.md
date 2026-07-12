# CSV Inventory Lab

CSV를 앱 최초 생성 시 스키마와 초기 데이터로 사용하고, 이후에는 플랫폼 레코드 API로 데이터를 관리하는 샘플 앱임.

## 구성

- `record-schema.json`: 플랫폼 레코드 검증용 JSON Schema
- `sample-inventory.csv`: 최초 한 번 가져올 초기 데이터
- `src`: 편집 가능한 정적 앱 소스
- `dist`: 업로드 대상 정적 산출물
- `manifest.json`: 업로드 파일과 records capability 선언

## 로컬 플랫폼 등록

```bash
export SITE_APP_API_BASE_URL=http://localhost:3000
CLI=../../.agents/skills/site-app-manager/scripts/platform_api.py

python3 "$CLI" create \
  --name "CSV Inventory Lab" \
  --slug csv-inventory-lab \
  --capability records \
  --record-schema record-schema.json

python3 "$CLI" records-import --app-id APP_ID --csv sample-inventory.csv
python3 "$CLI" upload --app-id APP_ID --artifact dist --manifest manifest.json
```

업로드 응답의 `draftUrl`에서 검색·정렬·페이지네이션·생성·수정·삭제 확인 후 별도 승인 시 publish 수행 방식임.

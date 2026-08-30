# OTA 업데이트

## 개요
- 앱은 Docker 이미지(`ghcr.io/<org>/linkcnv:<tag>`)로 배포. 태그는 `/etc/linkcnv/version.env` 에 기록.
- 호스트의 `linkcnv-updater`(systemd)가 매니페스트를 확인하고 이미지 교체·헬스체크·롤백을 수행. 앱 컨테이너는 unix socket(`/run/linkcnv/updater.sock`)으로 status/check/apply/rollback 만 요청.
- 설정(`/var/lib/linkcnv/data`)·이벤트 DB는 볼륨에 있어 업데이트와 무관하게 유지.

## 매니페스트
```
https://<server>/linkcnv/stable/manifest.json
{"channel":"stable","version":"0.2.0","tag":"0.2.0","image":"ghcr.io/org/linkcnv","notes":"..."}
https://<server>/linkcnv/stable/manifest.json.sig     # base64 ed25519 서명
```
- 키 생성: `python updater/sign_manifest.py keygen` → `ota_priv.key`(CI secret `OTA_PRIV_KEY`), `ota_pub.key`(각 Pi `/etc/linkcnv/ota_pub.key`)
- CI(`.github/workflows/ci.yml`)는 GitHub Release 발행 시 arm64/amd64 이미지를 푸시하고 서명된 매니페스트를 artifact로 생성 → 업데이트 서버(GitHub Pages/S3/사내 nginx)에 업로드.
- 채널: `stable` / `beta` 등 URL의 `{channel}` 치환. Pi별 `/etc/linkcnv/updater.env` 의 `LINKCNV_CHANNEL` 로 선택.

## 적용 흐름
1. `check`: 매니페스트+서명 다운로드, 검증 실패 시 거부
2. `apply`: `docker pull` → `version.env` 갱신(이전 태그 보존) → `docker compose up -d core`
3. 헬스체크: `/api/health` 가 `ok:true` 3회 연속(최대 90s) → 성공, 이전 이미지 prune
4. 실패 → 이전 태그로 `compose up` (자동 롤백). 업데이트 도중 전원 차단 → 부팅 시 `--recover` 가 pending 상태를 보고 헬스체크 후 필요 시 롤백
5. UI 업데이트 화면에서 수동 롤백 가능(`LINKCNV_PREV_TAG`)

## 개발 모드
updater 없이 실행하면 `/api/ota/status` 가 `available_updater:false` 를 반환하고 UI에 안내가 표시된다.

## 플릿(Phase 3)
여러 모듈을 라인 구성 툴에서 선택 → 순차 롤아웃(한 모듈 성공 후 다음), 채널 일괄 변경. 매니페스트 `min_version` 으로 건너뛰기 금지 버전 지정.

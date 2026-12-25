# OTA 업데이트

## 개요
- 앱은 Docker 이미지(`ghcr.io/<org>/linkcnv:<tag>`)로 배포. 태그는 `/etc/linkcnv/version.env` 에 기록.
- 호스트의 `linkcnv-updater`(systemd)가 매니페스트를 확인하고 이미지 교체·헬스체크·롤백을 수행. 앱 컨테이너는 unix socket(`/run/linkcnv/updater.sock`)으로 status/check/apply/rollback/switch 만 요청.
- 설정(`/var/lib/linkcnv/data`)·이벤트 DB는 볼륨에 있어 업데이트와 무관하게 유지.

## 릴리스 발행 순서
**처음 한 번만**
1. 서명 키 만들기(개인 PC에서): `pip install pynacl && python updater/sign_manifest.py keygen`
   - `ota_priv.key` 내용 → GitHub 저장소 Settings → Secrets and variables → Actions → `OTA_PRIV_KEY`. 파일은 안전한 곳에 보관하고 저장소에 올리지 않는다. 잃어버리면 모든 장비의 공개키를 다시 깔아야 한다.
   - `ota_pub.key` → 각 장비의 `/etc/linkcnv/ota_pub.key`
2. 업데이트 서버 정하기: 장비에서 접속되는 HTTPS 주소. 각 장비 `/etc/linkcnv/updater.env` 의 `LINKCNV_MANIFEST_URL` 에 적는다.
3. 이미지가 비공개면 각 장비에서 `sudo docker login ghcr.io -u <github-user>` (`read:packages` 권한 토큰).
4. 0.5.0 이전에 설치한 장비는 새 소스로 `sudo ./deploy/install.sh ghcr.io/minaryhub/linkcnv <버전>` 을 한 번 실행한다. 업데이터는 OTA 로 교체되지 않는다.

**릴리스마다**
1. `core/linkcnv/__init__.py` 와 `core/pyproject.toml` 의 버전을 올리고 `CHANGELOG.md` 에 `## <버전>` 항목을 쓴다(테스트가 일치를 확인).
2. `main` 의 CI 가 통과한 뒤 장비 한 대에서 시험한다.
3. GitHub Release 를 태그 `v<버전>` 으로 발행한다. 태그와 버전이 다르거나 `OTA_PRIV_KEY` 가 없으면 이미지를 올리기 전에 중단된다.
4. 릴리스에 첨부된 `manifest.json` 과 `manifest.json.sig` 를 업데이트 서버의 `linkcnv/stable/` 에 올린다. 이때부터 장비의 버전 관리 → 프로그램 화면에 새 버전이 보인다.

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
5. UI 버전 관리 → 프로그램에서 설치 이력을 보고 이전 버전으로 바꿀 수 있다(`switch`). 이 장비에서 헬스체크를 통과한 적이 있는 버전만 고를 수 있고, 실패하면 바꾸기 전 버전으로 돌아온다. 인터넷이 없으면 장비에 남아 있는 이미지를 쓴다
6. 운전/수동 중에는 apply/rollback/switch 를 거절한다(409)

## 개발 모드
updater 없이 실행하면 `/api/ota/status` 가 `available_updater:false` 를 반환하고 UI에 안내가 표시된다.

## 플릿(Phase 3)
여러 모듈을 라인 구성 툴에서 선택 → 순차 롤아웃(한 모듈 성공 후 다음), 채널 일괄 변경. 매니페스트 `min_version` 으로 건너뛰기 금지 버전 지정.

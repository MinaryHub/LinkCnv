# 설치용 앱 (Windows · Linux · Android)

릴리스를 발행하면 GitHub 가 아래 파일을 만들어 릴리스에 붙입니다. 만든 파일은 붙이기 전에 실제 Windows·Linux·안드로이드 에뮬레이터에서 설치하고 실행해 봅니다(`smoke.py`).

| 파일 | 대상 |
|---|---|
| `LinkCnv-Setup-<버전>.exe` | Windows 10/11 (64비트) 설치 프로그램. 관리자 권한이 필요 없음 |
| `LinkCnv-<버전>-windows-x64.zip` | Windows, 설치 없이 풀어서 `LinkCnv.exe` 실행 |
| `linkcnv_<버전>_amd64.deb` | Ubuntu 22.04 이상, Debian 12 이상 (64비트 PC) |
| `LinkCnv-<버전>-linux-x64.tar.gz` | 그 밖의 Linux, 풀어서 `LinkCnv` 실행 |
| `LinkCnv-<버전>-android.apk` | Android 8 이상 휴대폰·태블릿 |

현장의 **라즈베리파이 제어기는 지금처럼 `deploy/install.sh` 로 설치**합니다. GPIO, 자동 시작, 원격 업데이트는 라즈베리파이 설치에만 있습니다.

## PC 프로그램 (Windows · Linux)
- 라즈베리파이와 같은 프로그램이 이 PC에서 돕니다. 연습용 3D 시뮬레이션, 리모트 I/O(Modbus TCP), USB-RS485 어댑터로 인버터를 움직일 수 있습니다. PC에는 GPIO 핀이 없습니다.
- Edge 나 Chrome 이 있으면 별도 창으로, 없으면 기본 브라우저로 열립니다.
- **화면을 모두 닫으면 12초쯤 뒤 모터를 멈추고 프로그램이 끝납니다.** 보이지 않는 프로그램이 컨베이어를 계속 움직이지 않게 하기 위해서입니다.
- 처음에는 이 PC에서만 열립니다. 휴대폰이나 태블릿을 연결하려면 시작 메뉴의 **LinkCnv (휴대폰·태블릿 접속 허용)** 으로 켭니다(`LinkCnv --share`). 이때는 상세 설정의 접근 권한에서 PIN 을 켜 두세요. Windows 방화벽 창이 뜨면 **개인 네트워크**를 허용해야 휴대폰에서 보입니다.
- 설정 위치: Windows `%LOCALAPPDATA%\LinkCnv`, Linux `~/.linkcnv`. 업데이트하거나 지워도 남습니다.
- Linux 에서 RS485 포트를 쓰려면 한 번만 `sudo usermod -aG dialout $USER` 를 실행하고 다시 로그인합니다.
- Windows 파일에는 유료 인증서 서명이 없어 처음 실행할 때 "Windows의 PC 보호" 창이 나올 수 있습니다. **추가 정보 → 실행**을 누릅니다.

## Android 앱
- 휴대폰이나 태블릿을 **조작 화면**으로 쓰는 앱입니다. 컨베이어 제어는 라즈베리파이나 PC 프로그램이 하므로, 둘 중 하나가 같은 네트워크에 있어야 합니다.
- `컨베이어 찾기` 를 누르면 같은 네트워크에서 찾아 줍니다. 다음부터는 저절로 연결됩니다. 장비를 바꾸려면 뒤로 가기 또는 화면 설정의 `다른 장비 연결` 을 누릅니다.
- 수동 조작 중 앱이 뒤로 가거나 Wi-Fi 가 끊기면 제어기가 모터를 멈춥니다(약 0.7초).
- Play 스토어 밖에서 받은 앱이라 설치할 때 "출처를 알 수 없는 앱" 허용이 필요합니다.

## 처음 한 번: Android 서명 키
휴대폰은 같은 키로 서명한 업데이트만 받아들입니다. 키는 개인 PC에서 만들고 저장소나 채팅에 올리지 않습니다.
```bash
python -m pip install cryptography
python apps/android/make_key.py        # android_sign.key 가 생김
```
`android_sign.key` 의 내용을 GitHub 저장소 Settings → Secrets and variables → Actions 에 `ANDROID_KEY` 로 넣고, 파일은 안전한 곳에 보관합니다. 잃어버리면 사용자가 앱을 지우고 다시 설치해야 합니다. 키가 없으면 Android 파일만 릴리스에 붙지 않습니다. 넣은 뒤 Actions 에서 실패한 작업을 다시 실행하면 됩니다.

## 직접 만들기
```bash
cd ui && pnpm install && pnpm build && cd ..
pip install "./core[can]" pyinstaller
pyinstaller --noconfirm apps/desktop/linkcnv.spec        # dist/LinkCnv/
python apps/desktop/smoke.py dist/LinkCnv/LinkCnv        # 실행해 보기
apps/desktop/linux-packages.sh                           # Linux: out/ 에 .deb, .tar.gz
iscc /DV=0.6.0 apps\desktop\installer.iss                # Windows: out\ 에 설치 프로그램 (Inno Setup 6)
cd apps/android && gradle assembleRelease                # Android SDK 필요
```
빌드 순서는 [`.github/workflows/apps.yml`](../.github/workflows/apps.yml) 에 있습니다.

# Screenshots

App listing images, 1920×1080 PNG, the same set in Korean (`ko/`) and English (`en/`). minary.studio reads these folders from the default branch and shows them in file-name order (up to 10 per language).

| File | 내용 | Shows |
|---|---|---|
| `01-run.png` | 운전 화면: 상태 안내, 시작·정지, 속도, 처리 개수 | Run screen: status, start and stop, speed, counts |
| `02-3d-simulation.png` | 3D 시뮬레이션에서 가상 물품 운반 | 3D simulation carrying virtual items |
| `03-problem-guide.png` | 물품이 걸렸을 때의 조치 순서 | Steps to clear a jam |
| `04-easy-setup.png` | 쉬운 설정: 센서와 모터 연결 방법 고르기 | Easy setup: choosing how sensors and the motor connect |
| `05-wiring-table.png` | 자동으로 만들어진 설정과 배선표 | The generated settings and wiring table |
| `06-edit-in-3d.png` | 3D 화면에서 센서 편집 | Editing a sensor in 3D |
| `07-versions.png` | 설정 버전 비교와 되돌리기 | Comparing settings versions and going back |
| `08-manual.png` | 수동 조작: 누르는 동안만 이동 | Manual control: moves while held |
| `09-motor-health.png` | 모터 전류로 보는 상태 진단 | Motor health from its current |

All of them are the real app running on its built-in simulator; the conveyor name, notes and items are samples. To take them again after a UI change, build the UI and run [`capture.cjs`](capture.cjs) (the command is at the top of the file).

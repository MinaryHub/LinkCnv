# 앱 등록 자료

앱 소개 페이지([minary.studio](https://minary.studio))나 다른 스토어에 올릴 때 쓰는 문구와 파일입니다. 기능이 바뀌면 여기도 함께 고칩니다.

| 자료 | 위치 |
|---|---|
| 앱 아이콘 512×512 | [`ui/public/icon-512.png`](../ui/public/icon-512.png) |
| 로고 원본(SVG) / 1024×1024 PNG | [`assets/logo.svg`](../assets/logo.svg) / [`assets/logo.png`](../assets/logo.png) |
| 글자가 있는 로고 | [밝은 배경용](../assets/logo-wordmark-light.svg) / [어두운 배경용](../assets/logo-wordmark-dark.svg) |
| 스크린샷 1920×1080 | [`screenshots/ko`](../screenshots/ko) / [`screenshots/en`](../screenshots/en) ([목록](../screenshots/README.md)) |

minary.studio 는 이 저장소의 기본 브랜치에서 아이콘과 `screenshots/` 를 스스로 읽어 갑니다. 문구는 아래 두 곳에 넣습니다.

## 한 줄 소개 — GitHub 저장소의 About

```
라즈베리파이로 컨베이어를 쉽게 설정하고 운전하는 제어 프로그램 · Easy conveyor setup, control and 3D simulation on a Raspberry Pi
```

## 상세 소개 — minary.studio `config.json` 의 `overrides`

```json
"LinkCnv": {
  "displayName": "LinkCnv",
  "subtitleKo": "라즈베리파이 컨베이어 제어기",
  "subtitleEn": "Raspberry Pi Conveyor Controller",
  "description": "컨베이어 한 대를 라즈베리파이로 쉽게 설정하고 운전하는 제어 프로그램. 몇 가지만 고르면 설정과 배선표가 만들어지고, 터치 화면에서 시작·정지·속도를 다룹니다. 걸림이나 고장이 나면 조치 순서를 안내하고, 장비가 없어도 3D 시뮬레이션으로 미리 시험할 수 있습니다.",
  "descriptionEn": "Set up and run a conveyor from a Raspberry Pi. Answer a few questions to get the settings and a wiring table, then start, stop and change speed on a touch screen. When something jams or fails it shows the steps to clear it, and a 3D simulation lets you try everything without hardware.",
  "icon": "ui/public/icon-512.png",
  "category": "BusinessApplication",
  "tab": "apps",
  "featuresKo": [
    "쉬운 설정 — 컨베이어 종류, 크기·속도, 연결 방법만 고르면 나머지 설정과 배선표가 자동으로 만들어집니다.",
    "한눈에 보는 운전 화면 — 지금 상태를 문장으로 알려 주고, 시작·정지·속도를 큰 버튼으로 다룹니다.",
    "문제 해결 안내 — 물품 걸림, 모터 고장, 비상정지 때 원인과 조치 순서를 보여 줍니다.",
    "3D 시뮬레이션 — 가상 물품을 올려 보고, 센서 위치와 컨베이어 크기를 3D 화면에서 끌어서 바꿉니다.",
    "여러 모터 방식 — 인버터(Modbus, 0~10V, 4~20mA), 릴레이, 24V 모터롤러, BLDC, 서보(CANopen)를 고를 수 있습니다.",
    "버전 관리 — 설정은 저장할 때마다 기록되어 비교하고 되돌릴 수 있고, 프로그램도 이전 버전으로 바꿀 수 있습니다.",
    "라인 연결 — 여러 컨베이어를 앞뒤로 이어 물품을 넘기고, PLC·상위 시스템과 Modbus TCP·OPC UA·MQTT로 연결합니다.",
    "모터 상태 진단 — 평소 전류와 비교해 이상이 보이면 미리 알려 줍니다.",
    "PC와 휴대폰에서도 — Windows·Linux 프로그램으로 연습하거나 직접 제어하고, Android 앱을 조작 화면으로 씁니다."
  ],
  "featuresEn": [
    "Easy setup — Pick the conveyor type, size, speed and connections; the other settings and a wiring table are made for you.",
    "Clear run screen — Says what is happening in plain words, with large start, stop and speed buttons.",
    "Problem guide — Shows the cause and the steps to take after a jam, a motor fault or an emergency stop.",
    "3D simulation — Put virtual items on the belt, and drag sensors or the conveyor's size in 3D.",
    "Many kinds of motor — Inverters (Modbus, 0-10 V, 4-20 mA), relays, 24 V motor rollers, BLDC and servo (CANopen).",
    "Versions — Every save of the settings is recorded so you can compare and go back; the program can return to an earlier version too.",
    "Lines and plant systems — Hand items over between conveyors, and connect to PLCs and host systems by Modbus TCP, OPC UA and MQTT.",
    "Motor health — Compares the current with what is usual and warns you early.",
    "On PCs and phones too — Practise or control from Windows and Linux, and use the Android app as an operating screen."
  ],
  "topics": [
    "conveyor",
    "raspberry-pi",
    "industrial-automation",
    "modbus",
    "opc-ua",
    "mqtt",
    "3d-simulation"
  ]
}
```

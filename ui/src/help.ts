/* Hover help for parameters. Keys are the Korean source labels used with t(),
   or explicit "scope.key" ids where one label means different things. [ko, en] */
export const HELP: Record<string, [string, string]> = {
  // ---- dashboard stats
  '속도': ['현재 레시피의 모터 속도 지령 (최대 주파수 대비 %).', 'Motor speed command of the active recipe (% of max frequency).'],
  '방향': ['벨트 이송 방향. 정 = 입구→출구, 역 = 출구→입구.', 'Belt travel direction. FWD = entry→exit, REV = exit→entry.'],
  '잼 T/O': ['물품이 입구에서 출구까지 가는 데 허용되는 최대 시간. 초과하면 잼(JAM)으로 정지합니다.', 'Max time an item may take from entry to exit. Exceeding it stops the module with JAM.'],
  '입고': ['입구 센서로 들어온 물품 누적 수.', 'Items counted in at the entry sensor.'],
  '출고': ['출구를 통과해 하류로 넘어간 물품 누적 수.', 'Items that left past the exit sensor.'],
  '이송 중': ['현재 컨베이어 위에 있는 물품 수 (입고 − 출고).', 'Items currently on the conveyor (in − out).'],
  '잼': ['잼(끼임) 발생 누적 횟수.', 'Number of jams detected.'],
  '지령': ['컨트롤러가 모터에 보낸 속도 지령 (%).', 'Speed command sent to the motor (%).'],
  '출력': ['인버터/드라이브가 실제로 출력 중인 주파수 (Hz).', 'Actual output frequency reported by the drive (Hz).'],
  '전류': ['모터 전류 (A). 진단 페이지의 이상 감지에 사용됩니다.', 'Motor current (A). Used for anomaly detection on the Diagnostics page.'],
  'loop': ['제어 루프 한 주기 실행 시간. 제어주기보다 길면 루프가 밀리고 있다는 뜻입니다.', 'Execution time of one control loop. Longer than the loop period means the loop is falling behind.'],

  // ---- sensor roles / actuator kinds (dashboard lists, 3D view)
  'role.entry': ['입구 광전센서. 물품이 들어오는 것을 감지하고 입고 수를 셉니다.', 'Entry photo-eye. Detects incoming items and counts them in.'],
  'role.exit': ['출구 광전센서. 물품 도착·방출과 하류 핸드셰이크에 사용됩니다.', 'Exit photo-eye. Used for arrival, release and the downstream handshake.'],
  'role.mid': ['중간 위치 존재 감지 센서.', 'Intermediate presence sensor.'],
  'role.estop': ['비상정지 입력 (NC 접점). 끊기면 모든 출력을 즉시 정지합니다.', 'Emergency stop input (NC contact). When open, all outputs stop immediately.'],
  'role.overload': ['모터 과부하/열동 계전기 입력. 동작하면 고장(FAULT)으로 정지합니다.', 'Motor overload / thermal relay input. Trips the module to FAULT.'],
  'role.home': ['액추에이터 원점 위치 센서.', 'Actuator home position sensor.'],
  'role.accel': ['가속 구간 시작 센서. 물품을 감지하면 레시피의 "가속 속도 %"로 빨라집니다. 그 물품이 감속 센서(없으면 출구)에 닿으면 끝납니다.', 'Acceleration zone start. When it detects an item the belt speeds up to the recipe "Accel speed %" until that item reaches the decel sensor (or the exit if there is none).'],
  'role.decel': ['감속 구간 시작 센서. 물품을 감지하면 레시피의 "감속 속도 %"로 느려지고, 그 물품이 출구를 빠져나가면 원래 속도로 돌아갑니다. 스토퍼·출구 정지 전에 부드럽게 세울 때 사용합니다.', 'Deceleration zone start. When it detects an item the belt slows to the recipe "Decel speed %" until that item leaves the exit. Use it for a gentle stop before a stopper or the exit.'],
  'zone.accel': ['가속 센서부터 감속 센서(또는 출구)까지의 구간. 물품이 이 구간에 있으면 가속 속도로 운전합니다.', 'From the accel sensor to the decel sensor (or the exit). While an item is in it, the belt runs at the accel speed.'],
  'zone.decel': ['감속 센서부터 출구까지의 구간. 물품이 이 구간에 있으면 감속 속도로 운전합니다. 가속보다 우선합니다.', 'From the decel sensor to the exit. While an item is in it, the belt runs at the decel speed. Overrides accel.'],
  'role.generic': ['일반 입력. 시퀀서에서 특별히 사용하지 않습니다.', 'Generic input, not used by the sequencer.'],
  'kind.stopper': ['스토퍼. ON이면 출구에서 물품을 막아 축적합니다.', 'Stopper. When ON, holds items at the exit (accumulation).'],
  'kind.lift': ['리프트 출력.', 'Lift output.'],
  'kind.diverter': ['분기(다이버터) 암 출력.', 'Diverter arm output.'],
  'kind.lamp': ['표시등 출력.', 'Indicator lamp output.'],
  'kind.generic': ['일반 ON/OFF 출력.', 'Generic ON/OFF output.'],

  // ---- conveyor types (3D view)
  'type.belt': ['벨트 컨베이어. 연속된 벨트가 물품을 이송합니다. 드래그해서 시점을 돌릴 수 있습니다.', 'Belt conveyor: a continuous belt carries items. Drag to rotate the view.'],
  'type.roller': ['롤러 컨베이어. 구동 롤러 위로 박스·토트를 이송합니다.', 'Roller conveyor: driven rollers carry boxes and totes.'],
  'type.chain': ['체인 컨베이어. 2~3열 체인 위에 팔레트를 올려 이송합니다.', 'Chain conveyor: pallets ride on two or three chain strands.'],
  'type.tilt': ['틸트 트레이. 분할된 트레이로 이송하고, 분기(diverter) 출력이 ON이면 출구 트레이가 기울어 물품을 내립니다.', 'Tilt tray: segmented trays; when the diverter output is ON the exit tray tilts to discharge the item.'],
  'type.diverter': ['분기 컨베이어. 분기(diverter) 출력이 ON이면 암이 벨트를 가로질러 물품을 옆 라인으로 보냅니다.', 'Diverter: when the diverter output is ON the arm swings across the belt and sends items to the branch line.'],
  'type.lift': ['리프트 컨베이어. 리프트(lift) 출력이 ON이면 벨트 데크 전체가 상승합니다.', 'Lift conveyor: when the lift output is ON the whole belt deck rises.'],
  'type.custom': ['사용자 정의 구조. 일반 평판 데크로 표시합니다.', 'Custom structure, shown as a plain flat deck.'],

  // ---- profile: module
  'ID': ['모듈 고유 ID. MQTT 토픽과 이웃 연계에서 이 모듈을 식별합니다.', 'Unique module id. Identifies this module in MQTT topics and neighbour links.'],
  '이름': ['화면에 표시되는 이름 (식별용).', 'Display name.'],
  '타입': ['컨베이어 기계 구조 종류 (벨트/롤러/체인/틸트/분기/리프트). 대시보드 3D 뷰의 모양도 이 값을 따릅니다. 분기·틸트는 diverter 액추에이터, 리프트는 lift 액추에이터 출력에 맞춰 움직입니다.', 'Mechanical type (belt/roller/chain/tilt/diverter/lift). The dashboard 3D view follows it; diverter/tilt animate with a diverter actuator, lift with a lift actuator.'],
  '길이(mm)': ['컨베이어 이송 길이. 시뮬레이션과 3D 뷰의 축척에 사용됩니다.', 'Conveying length. Used by the simulator and 3D view scale.'],
  '제어주기(ms)': ['제어 루프 실행 주기 (5–200ms). 짧을수록 반응이 빠르지만 CPU 부하가 커집니다.', 'Control loop period (5–200 ms). Shorter is more responsive but uses more CPU.'],
  '워치독(ms)': ['제어 루프가 이 시간 이상 멈추면 모든 출력을 강제로 OFF 합니다.', 'If the loop stalls this long, all outputs are forced OFF.'],

  // ---- profile: drivers
  'driver.kind': ['I/O 버스 종류: sim(시뮬레이션), gpio(Pi GPIO HAT), modbus_rtu(RS485), modbus_tcp(리모트 I/O).', 'I/O bus kind: sim, gpio (Pi GPIO HAT), modbus_rtu (RS485), modbus_tcp (remote I/O).'],
  '파라미터(JSON)': ['드라이버별 설정. 예) RTU: {"port":"/dev/ttyUSB0","baudrate":9600}, TCP: {"host":"192.168.0.10","port":502}', 'Driver-specific settings, e.g. RTU {"port":"/dev/ttyUSB0","baudrate":9600}, TCP {"host":"192.168.0.10","port":502}.'],
  '드라이버': ['이 I/O가 연결된 드라이버(버스) 이름.', 'Name of the driver (bus) this point is wired to.'],

  // ---- profile: motors
  '주소/ID': ['Modbus 슬레이브 ID 또는 GPIO 채널.', 'Modbus slave id or GPIO channel.'],
  '최대 Hz': ['속도 100%에 해당하는 인버터 주파수.', 'Drive frequency that corresponds to 100% speed.'],
  'Run DO(gpio)': ['GPIO 모터: 운전 릴레이 출력 채널.', 'GPIO motor: run relay output channel.'],
  'Dir DO(gpio)': ['GPIO 모터: 방향 릴레이 출력 채널.', 'GPIO motor: direction relay output channel.'],
  '레지스터 맵(JSON, modbus)': ['인버터 제조사별 레지스터 주소. 예) {"cmd":8192,"freq":8193,"status":8448}', 'Vendor-specific drive register addresses, e.g. {"cmd":8192,"freq":8193,"status":8448}.'],
  '명령 워드(JSON)': ['명령 레지스터에 쓸 값: fwd(정회전), rev(역회전), stop, reset.', 'Values written to the command register: fwd, rev, stop, reset.'],

  // ---- profile: sensors / actuators
  'DI 채널': ['디지털 입력 채널 또는 Modbus 코일 주소.', 'Digital input channel or Modbus coil address.'],
  '역할': ['시퀀서에서의 용도: entry(입구), exit(출구), mid(중간), accel(가속 구간 시작), decel(감속 구간 시작), estop(비상정지), overload, home, generic.', 'Purpose in the sequencer: entry, exit, mid, accel (accel zone start), decel (decel zone start), estop, overload, home, generic.'],
  '위치(mm)': ['입구 끝에서부터 센서까지의 거리. 3D 뷰 표시와 시뮬레이션에 사용됩니다. 비우면 입구 0, 출구 = 길이, 나머지는 가운데.', 'Distance from the entry end to the sensor. Used by the 3D view and the simulator. Empty = entry 0, exit = length, others = middle.'],
  'NC 접점': ['NC(상시 닫힘) 접점이면 체크. 입력이 LOW일 때 동작으로 판단합니다. E-Stop은 보통 NC.', 'Check for normally-closed contacts: active when the input is LOW. E-Stops are usually NC.'],
  '디바운스(ms)': ['입력이 이 시간 동안 안정되어야 변화로 인정합니다. 채터링 방지용.', 'Input must be stable this long before a change is accepted (anti-chatter).'],
  'DO 채널': ['디지털 출력 채널 또는 Modbus 코일 주소.', 'Digital output channel or Modbus coil address.'],
  'act.kind': ['액추에이터 용도: stopper(스토퍼), lift, diverter(분기), lamp(표시등), generic.', 'Actuator purpose: stopper, lift, diverter, lamp, generic.'],

  // ---- profile: handshake
  '상류(앞) 모드': ['앞 컨베이어와의 연계 방식: none, hw(배선 I/O), mqtt(네트워크), hw+mqtt(둘 다).', 'Link to the upstream conveyor: none, hw (wired I/O), mqtt (network), hw+mqtt.'],
  '하류(뒤) 모드': ['뒤 컨베이어와의 연계 방식: none, hw(배선 I/O), mqtt(네트워크), hw+mqtt(둘 다).', 'Link to the downstream conveyor: none, hw (wired I/O), mqtt (network), hw+mqtt.'],
  '이웃 모듈 ID (mqtt)': ['MQTT로 연계할 이웃 모듈의 ID. mqtt 모드에서 필수.', 'Id of the neighbour module over MQTT. Required in mqtt mode.'],
  '드라이버 (hw)': ['하드와이어 핸드셰이크 신호가 연결된 드라이버. hw 모드에서 필수.', 'Driver carrying the wired handshake signals. Required in hw mode.'],
  'READY 출력 DO': ['상류에 "받을 준비 됨"을 알리는 출력 채널.', 'Output telling upstream "ready to receive".'],
  'BUSY 입력 DI': ['상류가 "물품 보내는 중"임을 받는 입력 채널.', 'Input from upstream meaning "sending an item".'],
  'READY 입력 DI': ['하류의 "받을 준비 됨" 신호 입력. OFF면 출구에서 대기합니다.', 'Input from downstream "ready to receive". When OFF the item waits at the exit.'],
  'BUSY 출력 DO': ['하류에 "물품 보내는 중"을 알리는 출력 채널.', 'Output telling downstream "sending an item".'],
  '상류 BUSY 시 자동 운전': ['대기 중에 상류가 BUSY를 보내면 자동으로 운전을 시작합니다.', 'Start automatically from idle when upstream signals BUSY.'],
  'BUSY 유지(ms)': ['출구 센서가 비워진 뒤에도 BUSY를 유지하는 시간. 하류가 물품을 확실히 받도록 합니다.', 'Keep BUSY asserted this long after the exit clears, so downstream surely catches the item.'],
  '인계 타임아웃(ms)': ['상류 BUSY인데 이 시간 안에 입구에 물품이 안 들어오면 경고합니다.', 'Warn if upstream is BUSY but no item reaches the entry within this time.'],
  'READY 조건: 입구 비어있음': ['입구 센서가 비어 있을 때만 상류에 READY를 냅니다.', 'Only signal READY to upstream while the entry sensor is clear.'],

  // ---- profile: mqtt / northbound
  'mqtt.enabled': ['MQTT 사용. 이웃 연계, 라인 뷰, 상위 시스템 연동에 필요합니다.', 'Enable MQTT. Required for neighbour links, line view and upper-level integration.'],
  '브로커 호스트': ['MQTT 브로커 주소.', 'MQTT broker address.'],
  'mqtt.port': ['MQTT 브로커 포트 (기본 1883).', 'MQTT broker port (default 1883).'],
  '토픽 접두어': ['모든 MQTT 토픽 앞에 붙는 이름. 예) linkcnv/CNV-01/status', 'Prefix of every MQTT topic, e.g. linkcnv/CNV-01/status.'],
  '사용자': ['브로커 인증 사용자 (없으면 비움).', 'Broker username (leave empty if none).'],
  '비밀번호': ['브로커 인증 비밀번호 (없으면 비움).', 'Broker password (leave empty if none).'],
  'Modbus TCP 서버': ['PLC가 이 모듈을 읽고 제어할 수 있는 Modbus TCP 서버를 엽니다.', 'Open a Modbus TCP server so a PLC can read and control this module.'],
  'modbus.port': ['Modbus TCP 서버 포트 (기본 5020).', 'Modbus TCP server port (default 5020).'],
  'Unit ID': ['Modbus TCP 서버의 유닛(슬레이브) ID.', 'Unit (slave) id of the Modbus TCP server.'],
  '로봇 게이트웨이': ['로봇 픽/플레이스 요청·완료 신호를 주고받는 게이트웨이를 켭니다.', 'Enable the robot pick/place request/done gateway.'],
  '픽 타임아웃(ms)': ['픽 요청 후 이 시간 안에 로봇 완료가 없으면 경고 (0 = 끔).', 'Warn if the robot does not complete a pick within this time (0 = off).'],

  // ---- profile: recipes
  '속도 %': ['모터 속도 지령 (0–100%, 최대 Hz 대비).', 'Motor speed command (0–100% of max Hz).'],
  'recipe.dir': ['fwd = 입구→출구, rev = 출구→입구.', 'fwd = entry→exit, rev = exit→entry.'],
  '잼 타임아웃(ms)': ['입구→출구 최대 허용 시간. 초과하면 잼으로 정지합니다.', 'Max entry→exit time. Exceeding it stops with JAM.'],
  '방출 지연(ms)': ['출구에 도착한 물품을 내보내기 전에 잡아두는 시간.', 'Hold time at the exit before releasing an item.'],
  '출구 정지(축적)': ['물품이 출구에 닿으면 모터를 멈추고 축적합니다. "방출"로 내보냅니다.', 'Stop the motor when an item reaches the exit (accumulate). Use Release to send it on.'],
  '무부하 정지(ms)': ['물품이 없는 상태로 이 시간이 지나면 모터를 멈춥니다 (0 = 계속 운전).', 'Stop the motor after this long without items (0 = run continuously).'],
  '가속 속도 %': ['가속 센서가 물품을 감지한 뒤 운전할 속도 (0–100%).', 'Speed after an accel sensor detects an item (0–100%).'],
  '감속 속도 %': ['감속 센서가 물품을 감지한 뒤, 그 물품이 출구를 빠져나갈 때까지 운전할 속도 (0–100%).', 'Speed after a decel sensor detects an item, until it leaves the exit (0–100%).'],
  'recipe.active': ['컨트롤러 시작 시 사용할 기본 레시피.', 'Recipe used when the controller starts.'],
}

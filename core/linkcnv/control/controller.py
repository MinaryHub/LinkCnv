"""Controller: owns drivers, state machine, sequencer and the single control loop.

API layers never touch hardware directly - they push Commands into the queue
and read `snapshot()`. The loop runs every `profile.control_period_ms`.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from .. import __version__
from ..config.schema import Profile, SensorRole
from ..hal import Driver, HalError, MotorStatus, build_drivers
from ..hal import analog as A
from ..hal.sim import SimDriver
from ..link import InMemoryBus, LinkManager, MqttBus, PahoBus
from ..northbound import FleetOta, LineView, ModbusServer, RobotGateway
from .alarms import AlarmManager
from .diagnostics import Diagnostics
from .sequencer import Sequencer
from .state_machine import Event, State, StateMachine

log = logging.getLogger("linkcnv.control")


@dataclass
class Command:
    name: str
    args: dict = field(default_factory=dict)
    fut: asyncio.Future | None = None


class Controller:
    def __init__(self, profile: Profile, on_event: Callable[[str, dict], Any] | None = None,
                 bus_factory: Callable[[Profile], MqttBus | None] | None = None):
        self.profile = profile
        self.bus_factory = bus_factory or default_bus_factory
        self.link: LinkManager | None = None
        self.robot: RobotGateway | None = None
        self.modbus_server: ModbusServer | None = None
        self.line: LineView | None = None
        self.fleet: FleetOta | None = None
        self.opcua = None
        self.diag: Diagnostics | None = None
        self.store = None            # EventStore, set by main for metric persistence
        self.sm = StateMachine()
        self.alarms = AlarmManager()
        self.seq = Sequencer(profile)
        self.drivers: dict[str, Driver] = {}
        self.queue: asyncio.Queue[Command] = asyncio.Queue()
        self.on_event = on_event or (lambda kind, data: None)
        self.sensors: dict[str, bool] = {}
        self.outputs: dict[str, bool] = {}
        self.motors: dict[str, MotorStatus] = {}
        self._motor_cmd: dict[str, tuple[bool, str, float]] = {}   # last applied (run, dir, pct)
        self._manual_motor: dict[str, tuple[str, float]] = {}
        self._jog_until: dict[str, float] = {}         # dead-man deadline per jogged motor
        self.counts_since = time.time()
        self._out_ts: deque[float] = deque(maxlen=20000)   # when items left, for the last hour
        self._out_seen = 0
        self.speed_override = 100.0                    # % of the recipe speed (operator, not saved)
        self._analog_st: dict[str, MotorStatus] = {}   # motors driven by an analog reference
        self._task: asyncio.Task | None = None
        self._stop = asyncio.Event()
        self.last_loop_ts = time.monotonic()
        self.loop_ms = 0.0
        self.hal_errors = 0
        self._debounce: dict[str, float] = {}          # sensor -> when the new level was first seen
        self.started_at = time.time()
        self.alarms.on_raise = lambda a: self.on_event("alarm", a.to_dict())
        self.alarms.on_clear = lambda a: self.on_event("alarm_clear", a.to_dict())

    # ------------------------------------------------------------ lifecycle
    async def start(self) -> None:
        self.drivers = build_drivers(self.profile)
        for d in self.drivers.values():
            try:
                await d.open()
            except HalError as e:
                self.alarms.raise_("HAL_OPEN", f"driver {d.name}: {e}", "critical")
        for m in self.profile.motors:
            drv = self.drivers[m.driver]
            if drv.connected:
                await drv.motor_setup(m)
        for a in self.profile.actuators:
            await self._write_do(a.name, a.default_on)
        bus = self.bus_factory(self.profile)
        h = self.profile.handshake
        if bus is not None or h.upstream.mode != "none" or h.downstream.mode != "none":
            self.link = LinkManager(self.profile, self.drivers, bus, self)
            self.seq.downstream_ready = self.link.downstream_ready
            await self.link.start()
            if bus is not None:
                self.line = LineView(self.profile, bus)
                self.fleet = FleetOta(self.line)
        nb = self.profile.northbound
        if nb.robot.enabled:
            self.robot = RobotGateway(self)
        if nb.modbus_server.enabled:
            self.modbus_server = ModbusServer(self, nb.modbus_server.port, nb.modbus_server.unit)
            await self.modbus_server.start()
        if nb.opcua.enabled:
            from ..northbound.opcua_server import OpcuaServer
            self.opcua = OpcuaServer(self, nb.opcua.port)
            try:
                await self.opcua.start()
            except Exception as e:  # noqa: BLE001
                log.error("opcua start failed: %s", e)
                self.alarms.raise_("OPCUA_SRV", f"opc ua server: {e}", "warning")
        self.diag = Diagnostics(self.profile.diagnostics, self.alarms, self.store)
        if not self.alarms.has_blocking():
            self.sm.fire(Event.ready)
        else:
            self.sm.state = State.fault
        self._stop.clear()
        self._task = asyncio.create_task(self._run(), name="linkcnv-control-loop")
        self.on_event("state", {"state": self.sm.state})

    async def stop(self) -> None:
        self._stop.set()
        if self._task:
            try:
                await asyncio.wait_for(self._task, timeout=2)
            except (TimeoutError, asyncio.CancelledError):
                self._task.cancel()
        if self.opcua:
            await self.opcua.stop()
            self.opcua = None
        if self.modbus_server:
            await self.modbus_server.stop()
            self.modbus_server = None
        if self.link:
            await self.link.stop()
            self.link = None
        self.robot = None
        self.line = None
        self.fleet = None
        await self._all_off()
        for d in self.drivers.values():
            try:
                await d.close()
            except Exception:  # noqa: BLE001
                pass

    async def reload(self, profile: Profile) -> None:
        await self.stop()
        self.profile = profile
        self.seq = Sequencer(profile)
        self.counts_since, self._out_seen = time.time(), 0
        self.sm = StateMachine()
        self.speed_override = 100.0
        self._clear_jog()
        # state belonging to the old I/O list must not leak into the new one
        self.sensors.clear()
        self._debounce.clear()
        self.motors.clear()
        self._analog_st.clear()
        self.alarms.clear_all()
        await self.start()

    # ------------------------------------------------------------ commands
    async def send(self, cmd: str, **args) -> Any:
        fut = asyncio.get_running_loop().create_future()
        await self.queue.put(Command(cmd, args, fut))
        return await asyncio.wait_for(fut, timeout=3)

    async def _handle_direct(self, name: str, **args) -> Any:
        """Run a command inline from within the control loop (used by LinkManager)."""
        return await self._handle(Command(name, args))

    async def _handle(self, cmd: Command) -> Any:
        n, a = cmd.name, cmd.args
        if n == "start":
            if self.alarms.has_blocking():
                raise RuntimeError("active alarms - reset first")
            dead = [k for k, d in self.drivers.items() if not d.connected]
            if dead:
                raise RuntimeError(f"I/O not connected: {', '.join(dead)}")
            if self.sm.fire(Event.start) is None:
                raise RuntimeError(f"cannot start from {self.sm.state}")
            self.seq.reset()
        elif n == "stop":
            # stop is always accepted: pressing it when nothing moves is not an error
            self._clear_jog()
            if self.sm.state == State.running:
                self.sm.fire(Event.stop)
        elif n == "reset":
            if self.sm.state == State.estop and self._estop_active():
                raise RuntimeError("E-Stop still active")
            self._clear_jog()
            await self._reopen_drivers()
            for m in self.profile.motors:
                drv = self.drivers[m.driver]
                if drv.connected:
                    try:
                        await drv.motor_reset(m)
                    except HalError:
                        pass
            self.alarms.clear_all()
            self.hal_errors = 0
            # reset also clears the belt: tracked items/carriers/zones, and simulated items
            self.seq.reset()
            self.seq.pending_route = None
            for d in self.drivers.values():
                if isinstance(d, SimDriver):
                    d.clear_items()
            if self.sm.state in (State.jam, State.fault, State.estop):
                self.sm.fire(Event.reset)
            elif self.sm.state == State.init:
                self.sm.fire(Event.ready)
        elif n == "manual":
            self._clear_jog()          # never resume a jog left over from before
            if self.sm.fire(Event.manual) is None:
                raise RuntimeError(f"cannot enter manual from {self.sm.state}")
        elif n == "auto":
            self._clear_jog()
            if self.sm.fire(Event.auto) is None:
                raise RuntimeError(f"cannot leave manual from {self.sm.state}")
        elif n == "jog":
            if self.sm.state != State.manual:
                raise RuntimeError("jog only in manual mode")
            motor = a.get("motor") or (self.profile.motors[0].name if self.profile.motors else None)
            if motor is None:
                raise RuntimeError("no motors")
            if motor not in {m.name for m in self.profile.motors}:
                raise RuntimeError(f"unknown motor {motor}")
            self._jog_until.pop(motor, None)
            if a.get("run", True):
                pct = max(0.0, min(100.0, float(a.get("speed_pct", 30))))
                self._manual_motor[motor] = (a.get("direction", "fwd"), pct)
                if a.get("ttl_ms"):
                    # dead-man: the client must repeat the jog within ttl_ms or the motor stops
                    self._jog_until[motor] = time.monotonic() + float(a["ttl_ms"]) / 1000
            else:
                self._manual_motor.pop(motor, None)
        elif n == "set_do":
            if self.sm.state != State.manual:
                raise RuntimeError("manual output only in manual mode")
            await self._write_do(a["name"], bool(a["value"]))
        elif n == "release":
            self.seq.release_manual()
        elif n == "recipe":
            name = a["name"]
            if name not in self.profile.recipes:
                raise RuntimeError(f"unknown recipe {name}")
            self.profile.active_recipe = name
            self.speed_override = 100.0
        elif n == "speed":
            # live trim on top of the recipe; back to 100 % on recipe change / restart
            self.speed_override = max(20.0, min(150.0, float(a["pct"])))
            return {"speed_override": self.speed_override, "speed_pct": self.effective_speed()}
        elif n == "carrier":
            # upper level / barcode reader: id for the next item entering (or item already at exit)
            cid = str(a["id"])
            if a.get("at_exit") and self.seq.exit_carrier is not None:
                self.seq.exit_carrier = cid
            else:
                self.seq.pending_carrier = cid
            return {"carrier": cid}
        elif n == "lift":
            # lift conveyor: raise / lower the deck. Only while the belt is stopped (idle) or in
            # manual - never while transporting (items could fall) or during an alarm.
            lifts = [x for x in self.profile.actuators if x.kind == "lift"]
            if not lifts:
                raise RuntimeError("no lift actuator in profile")
            if self.sm.state not in (State.idle, State.manual):
                raise RuntimeError(f"lift only when stopped (idle) or in manual, not {self.sm.state}")
            for x in lifts:
                await self._write_do(x.name, bool(a["up"]))
            return {"lift": bool(a["up"])}
        elif n == "route":
            # upper level / operator: route of the next entering item (None = follow the recipe)
            if not self.profile.has_diverter:
                raise RuntimeError("no diverter actuator in profile")
            v = a.get("divert")
            self.seq.pending_route = None if v is None else bool(v)
            return {"pending_route": self.seq.pending_route}
        elif n == "clear_counts":
            self.seq.counts.update(dict.fromkeys(self.seq.counts, 0))
            self.counts_since, self._out_seen = time.time(), 0
            return {"counts": dict(self.seq.counts)}
        elif n == "ack":
            self.alarms.ack(a["code"])
        elif n == "sim":
            return self._sim_cmd(a)
        else:
            raise RuntimeError(f"unknown command {n}")
        self.on_event("state", {"state": self.sm.state})
        return {"state": self.sm.state}

    def _sim_cmd(self, a: dict) -> Any:
        sims = [d for d in self.drivers.values() if isinstance(d, SimDriver)]
        if not sims:
            raise RuntimeError("no sim driver in profile")
        s = sims[0]
        op = a.get("op")
        item_keys = ("size", "length_mm", "width_mm", "height_mm", "weight_kg", "color")
        item_kw = {k: a[k] for k in item_keys if a.get(k) is not None}
        if op == "inject":
            item = s.inject_item(a.get("id"), **item_kw)
            # like a barcode read at entry; keep an id already reserved (robot place / upper level)
            if a.get("id") or self.seq.pending_carrier is None:
                self.seq.pending_carrier = item["id"]
            if a.get("divert") is not None and self.profile.has_diverter:
                self.seq.pending_route = bool(a["divert"])
            return item
        if op == "place":
            if a.get("pos_mm") is None:
                raise RuntimeError("place needs pos_mm")
            try:
                item = s.place_item(float(a["pos_mm"]), a.get("id"), **item_kw)
            except ValueError as e:
                raise RuntimeError(str(e)) from e
            if a.get("id") and item["pos_mm"] - item["len_mm"] / 2 <= 0:
                self.seq.pending_carrier = a["id"]   # placed over the entry eye
            return item
        if op == "remove":
            if not s.remove_item(str(a.get("id"))):
                raise RuntimeError(f"no item {a.get('id')}")
            return {"ok": True}
        if op == "clear":
            return {"removed": s.clear_items()}
        if op == "auto_feed":
            s.set_auto_feed(int(a.get("interval_ms") or 0), a.get("size"))
            return {"auto_feed_ms": s.auto_feed_ms, "size": s.auto_feed_size}
        if op == "force_di":
            s.force_di(int(a["ch"]), a.get("value"))
            return {"forced": s.forced_di}
        if op == "fault":
            s.set_fault(a.get("motor") or self.profile.motors[0].name, int(a.get("code", 1)))
            return {"ok": True}
        if op == "estop":
            ch = next((x.di for x in self.profile.sensors_by_role(SensorRole.estop)), None)
            if ch is None:
                raise RuntimeError("no estop sensor")
            # NC: pressed == LOW
            s.force_di(ch, False if a.get("pressed", True) else None)
            return {"ok": True}
        if op == "snapshot":
            return s.snapshot()
        raise RuntimeError(f"unknown sim op {op}")

    # ------------------------------------------------------------ loop
    async def _run(self) -> None:
        period = self.profile.control_period_ms / 1000
        while not self._stop.is_set():
            t0 = time.monotonic()
            try:
                # drain commands
                while not self.queue.empty():
                    cmd = self.queue.get_nowait()
                    try:
                        res = await self._handle(cmd)
                        if cmd.fut and not cmd.fut.done():
                            cmd.fut.set_result(res)
                    except Exception as e:  # noqa: BLE001
                        if cmd.fut and not cmd.fut.done():
                            cmd.fut.set_exception(e)
                await self._cycle()
                self.hal_errors = 0
            except HalError as e:
                self.hal_errors += 1
                if self.hal_errors >= 5:
                    self._fault("HAL_IO", f"I/O bus error: {e}")
                    await self._safe_stop()
            except Exception as e:
                log.exception("control loop error")
                self._fault("LOOP", f"internal error: {e}")
                await self._safe_stop()
            self.last_loop_ts = time.monotonic()
            self.loop_ms = (self.last_loop_ts - t0) * 1000
            await asyncio.sleep(max(0.0, period - (self.last_loop_ts - t0)))

    async def _cycle(self) -> None:
        await self._read_sensors()
        await self._read_motors()

        # --- safety first
        if self._estop_active():
            if self.sm.state != State.estop:
                self.sm.fire(Event.estop)
                self.alarms.raise_("ESTOP", "Emergency stop pressed", "critical")
                self.on_event("state", {"state": self.sm.state})
        for s in self.profile.sensors_by_role(SensorRole.overload):
            if self.sensors.get(s.name):
                self._fault("OVERLOAD", f"overload input {s.name}")
        for name, st in self.motors.items():
            if st.fault:
                self._fault(f"MOTOR_{name}", f"motor {name} fault code {st.fault_code}")

        st = self.sm.state
        if st != State.manual:
            self._clear_jog()
        if st == State.running:
            entry = self._role_value(SensorRole.entry)
            exit_ = self._role_value(SensorRole.exit)
            cmds = [self._motor_cmd.get(m.name, (False, "fwd", 0.0)) for m in self.profile.motors]
            running = any(x[0] for x in cmds)
            rate = max((x[2] for x in cmds if x[0]), default=0.0) / max(1.0, self.profile.recipe.speed_pct)
            out = self.seq.step(entry, exit_, running,
                                self._role_value(SensorRole.accel), self._role_value(SensorRole.decel),
                                self._role_value(SensorRole.divert), belt_rate=rate)
            if out.jam:
                self.sm.fire(Event.jam)
                self.alarms.raise_("JAM", f"Jam detected ({out.jam})", "error", reason=out.jam)
                self.on_event("state", {"state": self.sm.state})
                await self._all_motors_stop()
            else:
                for m in self.profile.motors:
                    await self._motor(m.name, out.motor_run, out.direction,
                                      min(100.0, out.speed_pct * self.speed_override / 100))
                for a in self.profile.actuators:
                    if a.kind == "stopper":
                        await self._write_do(a.name, out.stopper)
                    elif a.kind == "diverter" and self.profile.sensors_by_role(SensorRole.divert):
                        await self._write_do(a.name, out.divert)
        elif st == State.manual:
            now = time.monotonic()
            for name in [k for k, until in self._jog_until.items() if now > until]:
                self._jog_until.pop(name)
                self._manual_motor.pop(name, None)
            for m in self.profile.motors:
                if m.name in self._manual_motor:
                    d, pct = self._manual_motor[m.name]
                    await self._motor(m.name, True, d, pct)
                else:
                    await self._motor(m.name, False, "fwd", 0)
        else:
            await self._all_motors_stop()
            if st in (State.estop, State.fault):
                for a in self.profile.actuators:
                    await self._write_do(a.name, False)
        done = self.seq.counts["out"] + self.seq.counts["divert"]
        self._out_ts.extend([time.monotonic()] * max(0, done - self._out_seen))
        self._out_seen = done
        # run lamps follow the state; in manual mode they belong to the person
        if self.sm.state != State.manual:
            for a in self.profile.actuators:
                if a.kind == "lamp":
                    await self._write_do(a.name, self.sm.state == State.running)
        # neighbour handshake runs after the sequencer so it sees this cycle's holding/carrier state
        if self.link:
            await self.link.step()
        if self.robot:
            await self.robot.step()
        if self.diag and self.diag.due():
            await self.diag.sample(self.motors, self.loop_ms)

    # ------------------------------------------------------------ helpers
    def _clear_jog(self) -> None:
        self._manual_motor.clear()
        self._jog_until.clear()

    async def _safe_stop(self) -> None:
        """I/O failed: stop every motor / output that can still be reached, one by one, so a
        dead sensor bus never leaves a drive on another bus running."""
        for m in self.profile.motors:
            try:
                await self._motor(m.name, False, "fwd", 0)
            except Exception as e:  # noqa: BLE001
                log.warning("safe stop: motor %s: %s", m.name, e)
        for a in self.profile.actuators:
            try:
                await self._write_do(a.name, False)
            except Exception as e:  # noqa: BLE001
                log.warning("safe stop: output %s: %s", a.name, e)

    async def _reopen_drivers(self) -> None:
        """Reset also reconnects I/O that was offline (cable plugged in later, device powered up)."""
        dead = []
        for d in self.drivers.values():
            if d.connected:
                continue
            try:
                await asyncio.wait_for(d.open(), timeout=2)
                for m in self.profile.motors:
                    if m.driver == d.name:
                        await d.motor_setup(m)
                        self._motor_cmd.pop(m.name, None)
            except Exception as e:  # noqa: BLE001
                dead.append(f"{d.name} ({str(e) or 'timeout'})")
        if dead:
            raise RuntimeError(f"I/O not connected: {', '.join(dead)}")

    def last_hour(self) -> int:
        """Items that left (exit or branch) during the last 60 minutes."""
        t0 = time.monotonic() - 3600
        while self._out_ts and self._out_ts[0] < t0:
            self._out_ts.popleft()
        return len(self._out_ts)

    def effective_speed(self) -> float:
        return round(min(100.0, self.profile.recipe.speed_pct * self.speed_override / 100), 1)

    def speed_adjustable(self) -> bool:
        return any(not m.fixed_speed for m in self.profile.motors)

    def hold_reason(self) -> str | None:
        """Why an item is waiting at the exit: downstream | stop_at_exit | delay | None."""
        if self.sm.state != State.running or not self.seq.holding:
            return None
        if self.seq._ds_blocked():
            return "downstream"
        return "stop_at_exit" if self.profile.recipe.stop_at_exit else "delay"

    def readiness(self) -> list[dict]:
        """Pre-start checklist for the operator UI: [{id, ok, blocking, detail}]."""
        out: list[dict] = []

        def add(cid: str, ok: bool, detail: str = "", blocking: bool = True) -> None:
            out.append({"id": cid, "ok": bool(ok), "blocking": blocking, "detail": detail})

        dead = [k for k, d in self.drivers.items() if not d.connected]
        add("io", not dead and self.hal_errors < 5, ", ".join(dead))
        if self.profile.sensors_by_role(SensorRole.estop):
            add("estop", not self._estop_active())
        ovl = [s.name for s in self.profile.sensors_by_role(SensorRole.overload)
               if self.sensors.get(s.name)]
        if self.profile.sensors_by_role(SensorRole.overload):
            add("overload", not ovl, ", ".join(ovl))
        bad = [k for k, st in self.motors.items() if st.fault]
        add("motor", bool(self.profile.motors) and not bad, ", ".join(bad))
        add("alarms", not self.alarms.has_blocking(),
            ", ".join(a.code for a in self.alarms.active.values()
                      if a.severity in ("error", "critical")))
        if self.link and self.profile.handshake.downstream.mode != "none":
            add("downstream", self.link.downstream_ready(), blocking=False)
        return out

    async def _read_sensors(self) -> None:
        by_drv: dict[str, list] = {}
        for s in self.profile.sensors:
            by_drv.setdefault(s.driver, []).append(s)
        now = time.monotonic()
        for dname, sensors in by_drv.items():
            drv = self.drivers[dname]
            if not drv.connected:
                continue
            raw = await drv.read_di_many([s.di for s in sensors])
            for s in sensors:
                v = raw[s.di]
                if s.nc:
                    v = not v
                # debounce: a new level must stay for debounce_ms before it is accepted.
                # Pressing E-Stop is the exception - it acts on the first sample.
                if s.name not in self.sensors or v == self.sensors[s.name] \
                        or (s.role == SensorRole.estop and v):
                    self.sensors[s.name] = v
                    self._debounce.pop(s.name, None)
                    continue
                since = self._debounce.setdefault(s.name, now)
                if (now - since) * 1000 >= s.debounce_ms:
                    self.sensors[s.name] = v
                    del self._debounce[s.name]

    async def _read_motors(self) -> None:
        for m in self.profile.motors:
            drv = self.drivers[m.driver]
            if not drv.connected:
                continue
            if m.analog is not None and not isinstance(drv, SimDriver):
                st = self._analog_st.setdefault(m.name, MotorStatus())
                if not any(f.quantity == "hz" for f in m.feedback):
                    # no frequency feedback: report the commanded value as an estimate
                    st.actual_hz = m.max_hz * st.speed_pct / 100 if st.running else 0.0
                    st.raw["hz_estimated"] = True
            else:
                st = await drv.motor_status(m)
                if m.analog is not None:
                    ast = self._analog_st.get(m.name, MotorStatus())
                    st.raw.update({k: v for k, v in ast.raw.items() if k.startswith("ao_")})
            if m.feedback:
                await self._read_feedback(m, st)
            self.motors[m.name] = st

    async def _read_feedback(self, m, st: MotorStatus) -> None:
        """Analog feedback from the drive's AO terminal (output Hz / current / rpm)."""
        for fb in m.feedback:
            d = self.drivers[fb.driver or m.driver]
            if not d.connected:
                continue
            value, wire_break = A.fraction_to_value(fb, await d.read_ai(fb, m))
            code = f"AI_WIRE_{m.name}_{fb.quantity}"
            if wire_break:
                if code not in self.alarms.active:
                    self.alarms.raise_(code, f"motor {m.name}: {fb.quantity} feedback {fb.signal} "
                                             "below live zero (wire break?)", "warning")
                continue
            self.alarms.clear(code)
            if fb.quantity == "hz":
                st.actual_hz = round(value, 2)
                st.raw.pop("hz_estimated", None)
            elif fb.quantity == "current_a":
                st.current_a = round(value, 2)
            else:
                st.raw["rpm"] = round(value, 1)

    def _role_value(self, role: SensorRole) -> bool | None:
        ss = self.profile.sensors_by_role(role)
        if not ss:
            return None
        return any(self.sensors.get(s.name, False) for s in ss)

    def _estop_active(self) -> bool:
        # estop sensors are NC -> after nc inversion, True == pressed/open circuit
        return bool(self._role_value(SensorRole.estop))

    async def _motor(self, name: str, run: bool, direction: str, pct: float) -> None:
        m = next(x for x in self.profile.motors if x.name == name)
        drv = self.drivers[m.driver]
        if not drv.connected:
            return
        key = (run, direction, round(pct, 1))
        if self._motor_cmd.get(name) == key:
            return
        if m.analog is not None:
            await self._analog_drive(m, drv, run and pct > 0, direction, pct)
        elif run and pct > 0:
            await drv.motor_run(m, direction, pct)
        else:
            await drv.motor_stop(m)
        self._motor_cmd[name] = key

    async def _analog_drive(self, m, drv: Driver, running: bool, direction: str,
                            pct: float) -> None:
        """Drive with run/dir contacts (run_do/dir_do) + analog speed reference (m.analog)."""
        cfg = m.analog
        ao_drv = self.drivers[cfg.driver or m.driver]
        st = self._analog_st.setdefault(m.name, MotorStatus())
        signal = A.speed_to_signal(cfg, pct, running)
        frac = A.signal_to_fraction(signal, cfg.device_max)
        if running:
            if m.dir_do is not None:
                if st.running and st.direction != direction and m.run_do is not None:
                    await drv.write_do(m.run_do, False)      # never flip direction under RUN
                await drv.write_do(m.dir_do, direction == "rev")
            await ao_drv.write_ao(cfg, frac)
            if m.run_do is not None:
                await drv.write_do(m.run_do, True)
        else:
            if m.run_do is not None:
                await drv.write_do(m.run_do, False)
            await ao_drv.write_ao(cfg, frac)
        st.running, st.direction, st.speed_pct = running, direction, (pct if running else 0.0)
        st.raw.update({"ao_signal": round(signal, 3), "ao_unit": A.unit_of(cfg.signal),
                       "ao_fraction": round(frac, 4)})
        if isinstance(drv, SimDriver):                        # keep the physics model moving
            if running:
                await drv.motor_run(m, direction, pct)
            else:
                await drv.motor_stop(m)
            drv.motors[m.name].raw.update({k: v for k, v in st.raw.items() if k.startswith("ao_")})

    async def _all_motors_stop(self) -> None:
        for m in self.profile.motors:
            await self._motor(m.name, False, "fwd", 0)

    async def _write_do(self, name: str, value: bool) -> None:
        a = next(x for x in self.profile.actuators if x.name == name)
        drv = self.drivers[a.driver]
        if not drv.connected:
            return
        if self.outputs.get(name) == value:
            return
        await drv.write_do(a.do, value)
        self.outputs[name] = value

    async def _all_off(self) -> None:
        for d in self.drivers.values():
            try:
                await d.all_off()
            except Exception:  # noqa: BLE001
                pass
        self._motor_cmd.clear()
        self.outputs.clear()
        for st in self._analog_st.values():
            st.running, st.speed_pct = False, 0.0

    def _fault(self, code: str, msg: str) -> None:  # noqa: D401
        if code not in self.alarms.active:
            self.alarms.raise_(code, msg, "error")
        if self.sm.fire(Event.fault):
            self.on_event("state", {"state": self.sm.state})

    # ------------------------------------------------------------ snapshot
    def snapshot(self) -> dict:
        p = self.profile
        return {
            "version": __version__,
            "module": p.module.model_dump(),
            "state": self.sm.state,
            "recipe": p.active_recipe,
            "recipe_cfg": p.recipe.model_dump(),
            "sensors": [{"name": s.name, "role": s.role, "kind": s.kind, "di": s.di,
                         "driver": s.driver, "pos_mm": p.sensor_pos_mm(s),
                         "value": self.sensors.get(s.name)}
                        for s in p.sensors],
            "readiness": self.readiness(),
            "hold": self.hold_reason(),
            "speed": {"override": self.speed_override, "effective_pct": self.effective_speed(),
                      "adjustable": self.speed_adjustable()},
            "zone": self.seq.zone,
            "divert": {
                "enabled": p.has_diverter,
                "has_sensor": bool(p.sensors_by_role(SensorRole.divert)),
                "pos_mm": p.divert_pos_mm(),
                "mode": p.recipe.divert_mode,
                "pending": self.seq.pending_route,
                "active": self.seq.divert,
                "last": self.seq.last_diverted,
            },
            "outputs": [{"name": a.name, "kind": a.kind, "value": self.outputs.get(a.name, False)}
                        for a in p.actuators],
            "motors": [{"name": m.name, "type": m.type, "surface_mm_s": m.surface_speed_mm_s(),
                        **self.motors.get(m.name, MotorStatus()).__dict__}
                       for m in p.motors],
            "alarms": self.alarms.snapshot(),
            "counts": self.seq.counts,
            "counts_since": self.counts_since,
            "last_hour": self.last_hour(),
            "items_in_transit": len(self.seq._in_transit),
            "loop_ms": round(self.loop_ms, 2),
            "loop_age_ms": round((time.monotonic() - self.last_loop_ts) * 1000, 1),
            "uptime_s": int(time.time() - self.started_at),
            "drivers": {n: d.connected for n, d in self.drivers.items()},
            "link": self.link.snapshot() if self.link else None,
            "robot": self.robot.snapshot() if self.robot else None,
            "modbus_server": {"port": self.modbus_server.port, "unit": self.modbus_server.unit}
                             if self.modbus_server else None,
            "opcua": {"port": self.opcua.port} if self.opcua else None,
            "diag": self.diag.snapshot() if self.diag else {},
            "auth_enabled": self.profile.auth.enabled,
            "carriers": list(self.seq.carriers),
            "routes": list(self.seq.routes),
            "exit_carrier": self.seq.exit_carrier,
            "sim": next((d.snapshot() for d in self.drivers.values() if isinstance(d, SimDriver)), None),
            "ts": time.time(),
        }


def default_bus_factory(profile: Profile) -> MqttBus | None:
    """MQTT bus from profile (or LINKCNV_MQTT_HOST env). LINKCNV_MQTT_INMEMORY=1 for multi-sim demos."""
    import os
    if os.environ.get("LINKCNV_MQTT_INMEMORY"):
        return InMemoryBus("default")
    m = profile.mqtt
    host = os.environ.get("LINKCNV_MQTT_HOST") or (m.host if m.enabled else None)
    if not host:
        return None
    return PahoBus(host, int(os.environ.get("LINKCNV_MQTT_PORT", m.port)), client_id=f"linkcnv-{profile.module.id}",
                   username=m.username, password=m.password,
                   will=(f"{m.base_topic}/discovery/{profile.module.id}", {"id": profile.module.id, "online": False}))

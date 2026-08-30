"""Module-level state machine.

        ┌───────────────────────────── ESTOP (any state) ─────────────────────────┐
  Init ─► Idle ─start─► Running ─jam/fault─► Jam/Fault ─reset─► Idle             │
          │  ▲                                                                    │
          └─manual─► Manual ─auto─► Idle                                           │
  EStop ─reset(when estop released)─► Idle
Safety transitions (estop, fault) have priority over everything else.
"""
from __future__ import annotations

from enum import Enum


class State(str, Enum):
    init = "init"
    idle = "idle"
    running = "running"
    jam = "jam"
    fault = "fault"
    manual = "manual"
    estop = "estop"


class Event(str, Enum):
    ready = "ready"
    start = "start"
    stop = "stop"
    jam = "jam"
    fault = "fault"
    estop = "estop"
    reset = "reset"
    manual = "manual"
    auto = "auto"


_TABLE: dict[tuple[State, Event], State] = {
    (State.init, Event.ready): State.idle,
    (State.idle, Event.start): State.running,
    (State.idle, Event.manual): State.manual,
    (State.running, Event.stop): State.idle,
    (State.running, Event.jam): State.jam,
    (State.jam, Event.reset): State.idle,
    (State.fault, Event.reset): State.idle,
    (State.manual, Event.auto): State.idle,
    (State.manual, Event.stop): State.manual,
    (State.estop, Event.reset): State.idle,
}


class StateMachine:
    def __init__(self):
        self.state = State.init
        self.history: list[tuple[State, Event, State]] = []

    def can(self, ev: Event) -> bool:
        if ev == Event.estop:
            return self.state != State.estop
        if ev == Event.fault:
            return self.state not in (State.estop, State.fault)
        return (self.state, ev) in _TABLE

    def fire(self, ev: Event) -> State | None:
        """Apply event. Returns new state, or None if not allowed."""
        if ev == Event.estop:
            if self.state == State.estop:
                return None
            new = State.estop
        elif ev == Event.fault:
            if self.state in (State.estop, State.fault):
                return None
            new = State.fault
        else:
            new = _TABLE.get((self.state, ev))
            if new is None:
                return None
        self.history.append((self.state, ev, new))
        self.history = self.history[-200:]
        self.state = new
        return new

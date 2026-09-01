"""CiA 402 (drives & motion) state machine helpers - shared by CANopen and
EtherCAT(CoE) drivers. Pure logic, no I/O, fully unit-testable.

Statusword (0x6041) bits -> state, and the controlword (0x6040) needed to walk
toward Operation Enabled. Velocity is signed (direction = sign).
"""
from __future__ import annotations

from enum import Enum

# controlword commands
CW_SHUTDOWN = 0x0006          # -> Ready to switch on
CW_SWITCH_ON = 0x0007         # -> Switched on
CW_ENABLE_OP = 0x000F         # -> Operation enabled
CW_DISABLE_V = 0x0000
CW_QUICK_STOP = 0x0002
CW_FAULT_RESET = 0x0080

# object dictionary (velocity mode, common defaults - overridable per profile)
OD_CONTROLWORD = 0x6040
OD_STATUSWORD = 0x6041
OD_MODE = 0x6060              # 3 = profile velocity mode
OD_TARGET_VELOCITY = 0x60FF   # pv mode target
OD_ACTUAL_VELOCITY = 0x606C
OD_CURRENT = 0x6078           # actual current (per-mille of rated)
OD_ERROR_CODE = 0x603F


class Cia402State(str, Enum):
    not_ready = "not_ready"
    switch_on_disabled = "switch_on_disabled"
    ready_to_switch_on = "ready_to_switch_on"
    switched_on = "switched_on"
    operation_enabled = "operation_enabled"
    quick_stop_active = "quick_stop_active"
    fault_reaction = "fault_reaction"
    fault = "fault"


def decode_state(sw: int) -> Cia402State:
    """Decode statusword per CiA 402 table (masks x6F / x4F)."""
    low = sw & 0x4F
    if low == 0x40:
        return Cia402State.switch_on_disabled
    if low == 0x0F:
        return Cia402State.fault_reaction
    if low == 0x08:
        return Cia402State.fault
    low = sw & 0x6F
    if low == 0x21:
        return Cia402State.ready_to_switch_on
    if low == 0x23:
        return Cia402State.switched_on
    if low == 0x27:
        return Cia402State.operation_enabled
    if low == 0x07:
        return Cia402State.quick_stop_active
    return Cia402State.not_ready


def next_controlword(state: Cia402State, want_run: bool) -> int | None:
    """Controlword to send this cycle to move toward the target, or None if settled."""
    if state == Cia402State.fault:
        return CW_FAULT_RESET
    if not want_run:
        if state == Cia402State.operation_enabled:
            return CW_SHUTDOWN            # decel per drive config, then ready
        if state == Cia402State.switched_on:
            return CW_SHUTDOWN
        return None
    # want_run:
    if state == Cia402State.switch_on_disabled:
        return CW_SHUTDOWN
    if state == Cia402State.ready_to_switch_on:
        return CW_SWITCH_ON
    if state == Cia402State.switched_on:
        return CW_ENABLE_OP
    if state == Cia402State.quick_stop_active:
        return CW_DISABLE_V               # back to switch-on-disabled, then re-enable
    if state == Cia402State.operation_enabled:
        return None
    return None                            # not_ready / fault_reaction: wait


def rpm_to_velocity(speed_pct: float, direction: str, max_rpm: float, scale: float = 1.0) -> int:
    """Target velocity in drive units (default: rpm * scale), signed by direction."""
    v = max_rpm * max(0.0, min(100.0, speed_pct)) / 100.0 * scale
    return -round(v) if direction == "rev" else round(v)

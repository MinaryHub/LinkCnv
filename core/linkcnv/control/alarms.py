from __future__ import annotations

import time
from dataclasses import asdict, dataclass, field


@dataclass
class Alarm:
    code: str
    message: str
    severity: str = "error"      # info | warning | error | critical
    ts: float = field(default_factory=time.time)
    active: bool = True
    acked: bool = False
    detail: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


class AlarmManager:
    def __init__(self):
        self.active: dict[str, Alarm] = {}
        self.history: list[Alarm] = []
        self.on_raise = None   # callback(alarm)
        self.on_clear = None

    def raise_(self, code: str, message: str, severity: str = "error", **detail) -> Alarm:
        if code in self.active:
            return self.active[code]
        a = Alarm(code=code, message=message, severity=severity, detail=detail)
        self.active[code] = a
        self.history.append(a)
        self.history = self.history[-500:]
        if self.on_raise:
            self.on_raise(a)
        return a

    def clear(self, code: str) -> None:
        a = self.active.pop(code, None)
        if a:
            a.active = False
            if self.on_clear:
                self.on_clear(a)

    def clear_all(self) -> None:
        for code in list(self.active):
            self.clear(code)

    def ack(self, code: str) -> None:
        if code in self.active:
            self.active[code].acked = True

    def has_blocking(self) -> bool:
        return any(a.severity in ("error", "critical") for a in self.active.values())

    def snapshot(self) -> list[dict]:
        return [a.to_dict() for a in self.active.values()]

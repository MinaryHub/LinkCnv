"""Application context shared by routers (set in main.lifespan)."""
from __future__ import annotations

from dataclasses import dataclass, field

from ..control import Controller
from ..store import EventStore
from .bus import Broadcast


@dataclass
class AppCtx:
    controller: Controller
    store: EventStore
    bus: Broadcast
    ota: object = None
    started: float = 0.0
    extra: dict = field(default_factory=dict)


_ctx: AppCtx | None = None


def set_ctx(c: AppCtx) -> None:
    global _ctx
    _ctx = c


def ctx() -> AppCtx:
    assert _ctx is not None, "app not initialised"
    return _ctx

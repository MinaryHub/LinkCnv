"""Motor trend sampling + simple predictive anomaly detection.

Every `sample_period_s`, records per-motor (current_a, actual_hz, running) and
loop time into a ring buffer (RAM, ~2h at 1s) and every Nth sample into sqlite
(metrics table) for长-term trends. While a motor runs at steady speed, a rolling
baseline (Welford mean/std keyed by speed bucket) is built; a sustained
z-score deviation raises PREDICTIVE_CURRENT (warning - bearing wear, jam
build-up, belt tension...). Pure-python, testable via `sample()` calls.
"""
from __future__ import annotations

import math
import time
from collections import deque
from dataclasses import dataclass, field


@dataclass
class _Baseline:
    n: int = 0
    mean: float = 0.0
    m2: float = 0.0

    def update(self, x: float) -> None:
        self.n += 1
        d = x - self.mean
        self.mean += d / self.n
        self.m2 += d * (x - self.mean)

    @property
    def std(self) -> float:
        return math.sqrt(self.m2 / (self.n - 1)) if self.n > 1 else 0.0

    def z(self, x: float) -> float:
        s = self.std
        return abs(x - self.mean) / s if s > 1e-6 else 0.0


@dataclass
class MotorDiag:
    ring: deque = field(default_factory=lambda: deque(maxlen=7200))
    baselines: dict[int, _Baseline] = field(default_factory=dict)   # speed bucket -> baseline
    anomaly_since: float | None = None
    last_z: float = 0.0


class Diagnostics:
    def __init__(self, cfg, alarms, store=None):
        self.cfg = cfg
        self.alarms = alarms
        self.store = store
        self.motors: dict[str, MotorDiag] = {}
        self.loop_ring: deque = deque(maxlen=7200)
        self._last_sample = 0.0
        self._n = 0

    def due(self, now: float | None = None) -> bool:
        now = now if now is not None else time.monotonic()
        return (now - self._last_sample) >= self.cfg.sample_period_s

    async def sample(self, motors: dict, loop_ms: float, now: float | None = None,
                     wall: float | None = None) -> None:
        """motors: name -> MotorStatus. Call once per sample period."""
        self._last_sample = now if now is not None else time.monotonic()
        wall = wall if wall is not None else time.time()
        self._n += 1
        self.loop_ring.append((wall, loop_ms))
        persist = self.store is not None and self._n % max(1, self.cfg.persist_every_n) == 0
        for name, st in motors.items():
            d = self.motors.setdefault(name, MotorDiag())
            d.ring.append((wall, round(st.current_a, 3), round(st.actual_hz, 2), int(st.running)))
            self._detect(name, d, st, wall)
            if persist:
                await self.store.add_metric(wall, name, st.current_a, st.actual_hz,
                                            int(st.running), loop_ms)
        if persist and self._n % (self.cfg.persist_every_n * 360) == 0:
            await self.store.prune_metrics(self.cfg.retention_hours)

    def _detect(self, name: str, d: MotorDiag, st, wall: float) -> None:
        if self.cfg.current_zscore <= 0:
            return
        if not st.running or st.actual_hz <= 0:
            d.anomaly_since = None
            return
        bucket = int(st.speed_pct // 10)
        b = d.baselines.setdefault(bucket, _Baseline())
        if b.n < self.cfg.min_baseline_samples:
            b.update(st.current_a)
            return
        z = b.z(st.current_a)
        d.last_z = round(z, 2)
        if z >= self.cfg.current_zscore:
            if d.anomaly_since is None:
                d.anomaly_since = wall
            elif wall - d.anomaly_since >= self.cfg.current_sustain_s:
                self.alarms.raise_(
                    f"PREDICTIVE_{name}",
                    f"motor {name} current deviates from baseline "
                    f"(z={z:.1f}, {st.current_a:.2f}A vs {b.mean:.2f}A avg) - inspect mechanics",
                    "warning", z=round(z, 2), current=st.current_a, baseline=round(b.mean, 2))
        else:
            d.anomaly_since = None
            b.update(st.current_a)   # only learn from normal samples

    # ---------------------------------------------------------- queries
    def trend(self, motor: str, minutes: int = 30) -> list[list]:
        d = self.motors.get(motor)
        if not d:
            return []
        cutoff = time.time() - minutes * 60
        return [list(x) for x in d.ring if x[0] >= cutoff]

    def snapshot(self) -> dict:
        out = {}
        for name, d in self.motors.items():
            last = d.ring[-1] if d.ring else None
            out[name] = {
                "last_z": d.last_z,
                "anomaly": d.anomaly_since is not None,
                "baselines": {str(k * 10): {"n": b.n, "mean": round(b.mean, 3),
                                            "std": round(b.std, 3)}
                              for k, b in d.baselines.items()},
                "last": {"ts": last[0], "current_a": last[1], "hz": last[2],
                         "running": bool(last[3])} if last else None,
                "samples": len(d.ring),
            }
        return out

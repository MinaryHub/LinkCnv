"""Modbus TCP server exposing this module to a PLC / upper-level controller.

Map (unit = profile.northbound.modbus_server.unit, default port 5020 — >1024 so no root):
  Coils (FC1/5, pulse - server auto-clears after executing):
      0 start · 1 stop · 2 reset · 3 release · 4 manual · 5 auto
  Discrete inputs (FC2):
      0 running · 1 idle · 2 fault · 3 estop · 4 jam · 5 entry · 6 exit
      7 ready(to upstream) · 8 busy(to downstream)
  Holding registers (FC3):
      0 state enum (init0 idle1 running2 jam3 fault4 manual5 estop6)
      1 speed_pct · 2 recipe index (sorted names) · 3 active alarm count
      4 items_in_transit · 10/11 in-count u32 (hi,lo) · 12/13 out-count u32

A 100ms sync task mirrors the controller snapshot into the datastore and scans
command coils; commands go through the same Controller.send() queue as the UI.
"""
from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING

from ..config.schema import SensorRole

if TYPE_CHECKING:
    from ..control.controller import Controller

log = logging.getLogger("linkcnv.modbus_server")

_CMDS = ["start", "stop", "reset", "release", "manual", "auto"]
_STATE_ENUM = {"init": 0, "idle": 1, "running": 2, "jam": 3, "fault": 4, "manual": 5, "estop": 6}


class ModbusServer:
    def __init__(self, controller: Controller, port: int = 5020, unit: int = 1):
        self.c = controller
        self.port = port
        self.unit = unit
        self._task: asyncio.Task | None = None
        self._sync_task: asyncio.Task | None = None
        self.ctx = None
        self.running = False

    async def start(self) -> None:
        from pymodbus.datastore import (
            ModbusSequentialDataBlock,
            ModbusServerContext,
            ModbusSlaveContext,
        )
        from pymodbus.server import StartAsyncTcpServer

        slave = ModbusSlaveContext(
            co=ModbusSequentialDataBlock(0, [0] * 16),
            di=ModbusSequentialDataBlock(0, [0] * 16),
            hr=ModbusSequentialDataBlock(0, [0] * 32),
            ir=ModbusSequentialDataBlock(0, [0] * 32),
        )
        self.ctx = ModbusServerContext(slaves={self.unit: slave}, single=False)

        async def serve():
            try:
                await StartAsyncTcpServer(context=self.ctx, address=("0.0.0.0", self.port))
            except Exception as e:  # noqa: BLE001
                log.error("modbus server failed: %s", e)
                self.c.alarms.raise_("MODBUS_SRV", f"modbus server: {e}", "warning")

        self._task = asyncio.create_task(serve(), name="modbus-server")
        self._sync_task = asyncio.create_task(self._sync(), name="modbus-sync")
        self.running = True
        log.info("modbus tcp server on :%s unit %s", self.port, self.unit)

    async def stop(self) -> None:
        self.running = False
        for t in (self._sync_task, self._task):
            if t:
                t.cancel()
                try:
                    await t
                except (asyncio.CancelledError, Exception):  # noqa: BLE001
                    pass

    async def _sync(self) -> None:
        slave = self.ctx[self.unit]
        while True:
            try:
                # --- command coils (pulse)
                coils = slave.getValues(1, 0, count=len(_CMDS))
                for i, on in enumerate(coils):
                    if on:
                        slave.setValues(1, i, [0])
                        try:
                            await self.c.send(_CMDS[i])
                            self.c.on_event("command", {"action": _CMDS[i], "source": "modbus"})
                        except Exception as e:  # noqa: BLE001
                            self.c.on_event("command", {"action": _CMDS[i], "source": "modbus",
                                                        "error": str(e)})
                # --- status mirror
                st = self.c.sm.state.value
                entry = bool(self.c._role_value(SensorRole.entry))
                exit_ = bool(self.c._role_value(SensorRole.exit))
                link = self.c.link
                di = [st == "running", st == "idle", st == "fault", st == "estop", st == "jam",
                      entry, exit_,
                      bool(link and link.ready_out), bool(link and link.busy_out)]
                slave.setValues(2, 0, [int(x) for x in di])
                p = self.c.profile
                recipes = sorted(p.recipes)
                counts = self.c.seq.counts
                hr = [0] * 14
                hr[0] = _STATE_ENUM.get(st, 0)
                hr[1] = int(p.recipe.speed_pct)
                hr[2] = recipes.index(p.active_recipe)
                hr[3] = len(self.c.alarms.active)
                hr[4] = len(self.c.seq._in_transit)
                hr[10], hr[11] = divmod(counts["in"], 65536)[0], counts["in"] & 0xFFFF
                hr[12], hr[13] = divmod(counts["out"], 65536)[0], counts["out"] & 0xFFFF
                slave.setValues(3, 0, hr)
                slave.setValues(4, 0, hr)  # mirror to input registers too
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                log.debug("modbus sync: %s", e)
            await asyncio.sleep(0.1)

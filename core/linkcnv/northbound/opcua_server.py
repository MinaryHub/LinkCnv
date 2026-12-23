"""OPC UA server (asyncua) - read-only variables + control methods.

Address space (ns=2, root Objects/LinkCnv):
  State (String) · Recipe (String) · ItemsInTransit · CountIn/CountOut/CountJams
  AlarmCount · Sensors/<name> (Boolean) · Motors/<name>/{Running,SpeedPct,ActualHz,CurrentA,Fault}
  Methods: Start() Stop() Reset() Release() -> Boolean ok
Updated every 200ms from the controller snapshot.
"""
from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ..control.controller import Controller

log = logging.getLogger("linkcnv.opcua")


class OpcuaServer:
    def __init__(self, controller: Controller, port: int = 4840):
        self.c = controller
        self.port = port
        self.server = None
        self._task: asyncio.Task | None = None
        self.nodes: dict[str, object] = {}
        self.running = False

    async def start(self) -> None:
        from asyncua import Server, ua

        self.server = Server()
        await self.server.init()
        self.server.set_endpoint(f"opc.tcp://0.0.0.0:{self.port}/linkcnv/")
        self.server.set_server_name(f"LinkCnv {self.c.profile.module.id}")
        idx = await self.server.register_namespace("http://linkcnv.local")
        root = await self.server.nodes.objects.add_object(idx, "LinkCnv")

        async def var(name, val, parent=None):
            n = await (parent or root).add_variable(idx, name, val)
            await n.set_writable(False)
            self.nodes[name if parent is None else f"{name}@{parent}"] = n
            return n

        await var("State", "init")
        await var("Recipe", self.c.profile.active_recipe)
        await var("ItemsInTransit", 0)
        await var("CountIn", 0)
        await var("CountOut", 0)
        await var("CountJams", 0)
        await var("AlarmCount", 0)
        sensors = await root.add_object(idx, "Sensors")
        for s in self.c.profile.sensors:
            self.nodes[f"S/{s.name}"] = await sensors.add_variable(idx, s.name, False)
        motors = await root.add_object(idx, "Motors")
        for m in self.c.profile.motors:
            mo = await motors.add_object(idx, m.name)
            for k, v in (("Running", False), ("SpeedPct", 0.0), ("ActualHz", 0.0),
                         ("CurrentA", 0.0), ("Fault", False)):
                self.nodes[f"M/{m.name}/{k}"] = await mo.add_variable(idx, k, v)

        ctl = self.c

        def method(action):
            async def impl(parent):
                try:
                    await ctl.send(action)
                    ctl.on_event("command", {"action": action, "source": "opcua"})
                    return [ua.Variant(True, ua.VariantType.Boolean)]
                except Exception:  # noqa: BLE001
                    return [ua.Variant(False, ua.VariantType.Boolean)]
            return impl

        ok_arg = ua.Argument()
        ok_arg.Name, ok_arg.ValueRank = "ok", -1
        ok_arg.DataType = ua.NodeId(ua.ObjectIds.Boolean)
        for action in ("start", "stop", "reset", "release"):
            await root.add_method(idx, action.capitalize(), method(action), [], [ok_arg])

        await self.server.start()
        self._task = asyncio.create_task(self._sync(), name="opcua-sync")
        self.running = True
        log.info("opc ua server on :%s", self.port)

    async def stop(self) -> None:
        self.running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
        if self.server:
            try:
                await self.server.stop()
            except Exception:  # noqa: BLE001
                pass

    async def _sync(self) -> None:
        while True:
            try:
                c = self.c
                n = self.nodes
                await n["State"].write_value(c.sm.state.value)
                await n["Recipe"].write_value(c.profile.active_recipe)
                await n["ItemsInTransit"].write_value(len(c.seq._in_transit))
                await n["CountIn"].write_value(c.seq.counts["in"])
                await n["CountOut"].write_value(c.seq.counts["out"])
                await n["CountJams"].write_value(c.seq.counts["jams"])
                await n["AlarmCount"].write_value(len(c.alarms.active))
                for s in c.profile.sensors:
                    await n[f"S/{s.name}"].write_value(bool(c.sensors.get(s.name, False)))
                for m in c.profile.motors:
                    st = c.motors.get(m.name)
                    if st:
                        await n[f"M/{m.name}/Running"].write_value(bool(st.running))
                        await n[f"M/{m.name}/SpeedPct"].write_value(float(st.speed_pct))
                        await n[f"M/{m.name}/ActualHz"].write_value(float(st.actual_hz))
                        await n[f"M/{m.name}/CurrentA"].write_value(float(st.current_a))
                        await n[f"M/{m.name}/Fault"].write_value(bool(st.fault))
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001
                log.debug("opcua sync: %s", e)
            await asyncio.sleep(0.2)

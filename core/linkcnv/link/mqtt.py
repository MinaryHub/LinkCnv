"""Minimal async MQTT bus abstraction.

`PahoBus` wraps paho-mqtt 2.x (network thread -> asyncio via call_soon_threadsafe).
`InMemoryBus` is a process-local broker used by tests and by several sim modules
running in one process. Both expose: connect/close, publish, subscribe(topic, cb),
retained messages, `connected` flag. Wildcards `+` and `#` supported in-memory.
"""
from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Callable
from typing import Any

log = logging.getLogger("linkcnv.mqtt")

Callback = Callable[[str, Any], None]


def topic_match(pattern: str, topic: str) -> bool:
    p, t = pattern.split("/"), topic.split("/")
    for i, seg in enumerate(p):
        if seg == "#":
            return True
        if i >= len(t) or (seg != "+" and seg != t[i]):
            return False
    return len(p) == len(t)


class MqttBus:
    connected: bool = False

    async def connect(self) -> None: ...
    async def close(self) -> None: ...
    def publish(self, topic: str, payload: Any, retain: bool = False) -> None: ...
    def subscribe(self, pattern: str, cb: Callback) -> None: ...


class InMemoryBus(MqttBus):
    """Shared broker: all instances created with the same `name` see each other."""
    _brokers: dict[str, dict] = {}

    def __init__(self, name: str = "default"):
        b = InMemoryBus._brokers.setdefault(name, {"retained": {}, "subs": []})
        self._b = b
        self._subs: list[tuple[str, Callback]] = []
        self.connected = False

    async def connect(self) -> None:
        self.connected = True

    async def close(self) -> None:
        for s in self._subs:
            if s in self._b["subs"]:
                self._b["subs"].remove(s)
        self.connected = False

    def publish(self, topic: str, payload: Any, retain: bool = False) -> None:
        if retain:
            self._b["retained"][topic] = payload
        for pat, cb in list(self._b["subs"]):
            if topic_match(pat, topic):
                cb(topic, payload)

    def subscribe(self, pattern: str, cb: Callback) -> None:
        self._subs.append((pattern, cb))
        self._b["subs"].append((pattern, cb))
        for t, v in list(self._b["retained"].items()):
            if topic_match(pattern, t):
                cb(t, v)

    @classmethod
    def reset(cls, name: str = "default") -> None:
        cls._brokers.pop(name, None)


class PahoBus(MqttBus):
    def __init__(self, host: str, port: int = 1883, client_id: str = "", username: str | None = None,
                 password: str | None = None, will: tuple[str, Any] | None = None):
        import paho.mqtt.client as mqtt
        self._mqtt = mqtt
        self.host, self.port = host, port
        self.loop: asyncio.AbstractEventLoop | None = None
        self._subs: list[tuple[str, Callback]] = []
        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id, clean_session=True)
        if username:
            self.client.username_pw_set(username, password)
        if will:
            self.client.will_set(will[0], json.dumps(will[1]), retain=True)
        self.client.on_connect = self._on_connect
        self.client.on_disconnect = self._on_disconnect
        self.client.on_message = self._on_message
        self.client.reconnect_delay_set(1, 10)
        self.connected = False

    async def connect(self) -> None:
        self.loop = asyncio.get_running_loop()
        try:
            self.client.connect_async(self.host, self.port, keepalive=15)
            self.client.loop_start()
        except Exception as e:  # noqa: BLE001
            log.warning("mqtt connect failed: %s", e)

    async def close(self) -> None:
        try:
            self.client.disconnect()
            self.client.loop_stop()
        except Exception:  # noqa: BLE001
            pass
        self.connected = False

    def _on_connect(self, client, userdata, flags, reason_code, properties=None):
        self.connected = reason_code == 0
        log.info("mqtt connected to %s:%s rc=%s", self.host, self.port, reason_code)
        for pat, _ in self._subs:
            client.subscribe(pat, qos=1)

    def _on_disconnect(self, client, userdata, flags, reason_code, properties=None):
        self.connected = False
        log.warning("mqtt disconnected rc=%s", reason_code)

    def _on_message(self, client, userdata, msg):
        try:
            payload = json.loads(msg.payload.decode() or "null")
        except Exception:  # noqa: BLE001
            payload = msg.payload.decode(errors="replace")
        for pat, cb in self._subs:
            if topic_match(pat, msg.topic):
                if self.loop:
                    self.loop.call_soon_threadsafe(cb, msg.topic, payload)
                else:
                    cb(msg.topic, payload)

    def publish(self, topic: str, payload: Any, retain: bool = False) -> None:
        try:
            self.client.publish(topic, json.dumps(payload, default=str), qos=1, retain=retain)
        except Exception as e:  # noqa: BLE001
            log.debug("mqtt publish failed: %s", e)

    def subscribe(self, pattern: str, cb: Callback) -> None:
        self._subs.append((pattern, cb))
        if self.connected:
            self.client.subscribe(pattern, qos=1)

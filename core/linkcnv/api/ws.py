from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from .deps import ctx

ws_router = APIRouter()


@ws_router.websocket("/ws/status")
async def ws_status(ws: WebSocket):
    """Streams full snapshot at ~10Hz plus events (alarm/state) as they happen."""
    await ws.accept()
    c = ctx()
    q = c.bus.subscribe()
    try:
        while True:
            snap = c.controller.snapshot()
            await ws.send_text(json.dumps({"type": "status", "data": snap}, default=str))
            # flush queued events
            try:
                while True:
                    await ws.send_text(q.get_nowait())
            except asyncio.QueueEmpty:
                pass
            await asyncio.sleep(0.1)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        c.bus.unsubscribe(q)

from __future__ import annotations

import argparse
import logging
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .api import router, ws_router
from .api.bus import Broadcast
from .api.deps import AppCtx, set_ctx
from .api.routes import record_version
from .config import load_profile, save_profile
from .config.loader import data_dir, profiles_dir
from .control import Controller
from .ota import OtaClient
from .store import EventStore

log = logging.getLogger("linkcnv")


def _initial_profile():
    p = load_profile()
    if not p.motors and not p.sensors:
        # first boot: seed with the sim template so the UI has something to show
        tpl = profiles_dir() / os.environ.get("LINKCNV_DEFAULT_PROFILE", "belt_1motor_sim.yaml")
        if tpl.exists():
            p = load_profile(tpl)
            save_profile(p)
    return p


@asynccontextmanager
async def lifespan(app: FastAPI):
    logging.basicConfig(level=os.environ.get("LINKCNV_LOG", "INFO"),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    bus = Broadcast()
    store = EventStore(data_dir() / "events.db")
    await store.open()

    pending: list[tuple[str, dict]] = []

    def on_event(kind: str, data: dict):
        bus.publish(kind, data)
        pending.append((kind, data))

    profile = _initial_profile()
    controller = Controller(profile, on_event=on_event)
    controller.store = store
    set_ctx(AppCtx(controller=controller, store=store, bus=bus, ota=OtaClient(), started=time.time()))
    await controller.start()
    await record_version(store, profile, "file")      # first start, or profile.yaml edited by hand
    await store.add("system", {"action": "boot", "version": __version__, "module": profile.module.id})

    import asyncio

    async def flush():
        while True:
            while pending:
                k, d = pending.pop(0)
                await store.add(k, d)
            await asyncio.sleep(0.5)

    flusher = asyncio.create_task(flush())
    log.info("LinkCnv %s started: module=%s state=%s", __version__, profile.module.id, controller.sm.state)
    try:
        yield
    finally:
        flusher.cancel()
        await controller.stop()
        await store.add("system", {"action": "shutdown"})
        await store.close()


def create_app() -> FastAPI:
    app = FastAPI(title="LinkCnv", version=__version__, lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
    app.include_router(router)
    app.include_router(ws_router)

    ui_dir = Path(os.environ.get("LINKCNV_UI_DIR", Path(__file__).resolve().parents[2] / "ui" / "dist"))
    if ui_dir.exists():
        app.mount("/assets", StaticFiles(directory=ui_dir / "assets"), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def spa(full_path: str):
            f = ui_dir / full_path
            if full_path and f.is_file():
                return FileResponse(f)
            return FileResponse(ui_dir / "index.html")
    return app


app = create_app()


def cli() -> None:
    import uvicorn

    ap = argparse.ArgumentParser("linkcnv")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--reload", action="store_true")
    a = ap.parse_args()
    uvicorn.run("linkcnv.main:app", host=a.host, port=a.port, reload=a.reload, log_level="info")


if __name__ == "__main__":
    cli()

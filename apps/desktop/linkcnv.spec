# PyInstaller recipe of the PC program (Windows and Linux). Build the UI first:
#   cd ui && pnpm build && cd .. && pyinstaller --noconfirm apps/desktop/linkcnv.spec      -> dist/LinkCnv/
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_all, collect_submodules, copy_metadata

ROOT = Path(SPECPATH).parents[1]
WIN = sys.platform == "win32"
assert (ROOT / "ui/dist/index.html").exists(), "build the UI first (cd ui && pnpm build)"

datas = [(str(ROOT / "ui/dist"), "ui"), (str(ROOT / "profiles"), "profiles")]
binaries, hidden = [], collect_submodules("linkcnv")
for pkg in ("asyncua", "canopen", "can", "pymodbus", "uvicorn"):        # these load parts of themselves by name
    d, b, h = collect_all(pkg)
    datas += d; binaries += b; hidden += h
datas += copy_metadata("python-can")

a = Analysis([str(ROOT / "apps/desktop/start.py")], pathex=[str(ROOT / "core")], datas=datas, binaries=binaries,
             hiddenimports=hidden, excludes=["tkinter", "pytest", "matplotlib", "numpy", "PIL"])
exe = EXE(PYZ(a.pure), a.scripts, [], exclude_binaries=True, name="LinkCnv", console=not WIN, upx=False,
          icon=str(ROOT / "apps/desktop/linkcnv.ico"))
COLLECT(exe, a.binaries, a.datas, name="LinkCnv", upx=False)

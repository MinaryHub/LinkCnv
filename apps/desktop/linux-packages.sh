#!/usr/bin/env bash
# dist/LinkCnv (from linkcnv.spec) -> out/LinkCnv-<v>-linux-x64.tar.gz and out/linkcnv_<v>_amd64.deb
#   linux-packages.sh [dist folder] [out folder]
set -euo pipefail
cd "$(dirname "$0")/../.."
DIST=$(realpath "${1:-dist}"); OUT=${2:-out}; mkdir -p "$OUT"; OUT=$(realpath "$OUT")
V=$("$DIST/LinkCnv/LinkCnv" --version)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

desktop() {   # $1 = program path, $2 = icon
  cat <<X
[Desktop Entry]
Type=Application
Name=LinkCnv
Comment=Set up and run a conveyor
Comment[ko]=컨베이어를 쉽게 설정하고 운전하는 프로그램
Exec=$1
Icon=$2
Terminal=false
Categories=Utility;Engineering;
StartupWMClass=LinkCnv
Actions=share;

[Desktop Action share]
Name=Let phones and tablets connect
Name[ko]=휴대폰·태블릿 접속 허용
Exec=$1 --share
X
}

# --- .deb
R=$T/deb; mkdir -p "$R/DEBIAN" "$R/opt" "$R/usr/bin" "$R/usr/share/applications" "$R/usr/share/icons/hicolor/512x512/apps" "$R/usr/share/icons/hicolor/scalable/apps"
cp -r "$DIST/LinkCnv" "$R/opt/linkcnv"
ln -s /opt/linkcnv/LinkCnv "$R/usr/bin/linkcnv"
desktop /opt/linkcnv/LinkCnv linkcnv > "$R/usr/share/applications/linkcnv.desktop"
cp ui/public/icon-512.png "$R/usr/share/icons/hicolor/512x512/apps/linkcnv.png"
cp assets/logo.svg "$R/usr/share/icons/hicolor/scalable/apps/linkcnv.svg"
cat > "$R/DEBIAN/control" <<X
Package: linkcnv
Version: $V
Architecture: amd64
Maintainer: MinaryHub <noreply@github.com>
Installed-Size: $(du -sk "$R/opt" | cut -f1)
Depends: libc6 (>= 2.35), xdg-utils
Suggests: chromium | chromium-browser | google-chrome-stable | microsoft-edge-stable
Section: misc
Priority: optional
Homepage: https://github.com/MinaryHub/LinkCnv
Description: Set up and run a conveyor
 Guided conveyor setup with a wiring table, a clear run screen, step-by-step
 help when something jams, and a 3D simulation.
X
chmod -R u=rwX,go=rX "$R"
dpkg-deb --root-owner-group -Zxz --build "$R" "$OUT/linkcnv_${V}_amd64.deb" >/dev/null

# --- .tar.gz (any distribution, no installation)
D=$T/LinkCnv-$V; cp -r "$DIST/LinkCnv" "$D"; cp ui/public/icon-512.png "$D/linkcnv.png"
tar -C "$T" --owner=0 --group=0 -czf "$OUT/LinkCnv-$V-linux-x64.tar.gz" "LinkCnv-$V"
ls -l "$OUT"

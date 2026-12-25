#!/usr/bin/env bash
# LinkCnv installer for Raspberry Pi OS (64-bit). Run as root:  sudo ./install.sh [image] [tag]
set -euo pipefail
IMAGE="${1:-ghcr.io/minaryhub/linkcnv}"
TAG="${2:-latest}"
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "== LinkCnv install: $IMAGE:$TAG"
apt-get update -qq
apt-get install -y -qq curl python3 python3-nacl ca-certificates avahi-daemon >/dev/null

if ! command -v docker >/dev/null; then
  echo "-- installing docker"
  curl -fsSL https://get.docker.com | sh
fi
usermod -aG docker "${SUDO_USER:-pi}" 2>/dev/null || true

if ! docker pull -q "$IMAGE:$TAG"; then
  echo "!! cannot download $IMAGE:$TAG"
  echo "   private image? log in once as root (token needs read:packages):  sudo docker login ghcr.io -u <github-user>"
  exit 1
fi

mkdir -p /opt/linkcnv/updater /etc/linkcnv /var/lib/linkcnv/data /var/lib/linkcnv/mqtt /run/linkcnv
install -m 644 "$SRC_DIR/deploy/docker-compose.yml" /opt/linkcnv/docker-compose.yml
install -m 644 "$SRC_DIR/deploy/mosquitto.conf"     /opt/linkcnv/mosquitto.conf
install -m 755 "$SRC_DIR/updater/linkcnv_updater.py" /opt/linkcnv/updater/linkcnv_updater.py
install -m 644 "$SRC_DIR/deploy/linkcnv.service" "$SRC_DIR/deploy/linkcnv-updater.service" /etc/systemd/system/

# first install, or an explicit tag on an existing device (the old one stays available for rollback)
VERSION_ENV="${LINKCNV_VERSION_ENV:-/etc/linkcnv/version.env}"
old() { sed -n "s/^$1=//p" "$VERSION_ENV" 2>/dev/null || true; }
OLD_TAG="$(old LINKCNV_TAG)"; OLD_IMAGE="$(old LINKCNV_IMAGE)"
if [ -z "$OLD_TAG" ] || { [ $# -ge 2 ] && [ "$OLD_IMAGE:$OLD_TAG" != "$IMAGE:$TAG" ]; }; then cat > "$VERSION_ENV" <<ENV
LINKCNV_IMAGE=$IMAGE
LINKCNV_TAG=$TAG
LINKCNV_PREV_TAG=$OLD_TAG
LINKCNV_PREV_IMAGE=$OLD_IMAGE
ENV
fi
[ -f /etc/linkcnv/updater.env ] || cat > /etc/linkcnv/updater.env <<ENV
LINKCNV_MANIFEST_URL=https://updates.example.com/linkcnv/{channel}/manifest.json
LINKCNV_CHANNEL=stable
LINKCNV_REQUIRE_SIG=1
LINKCNV_AUTO_CHECK_S=3600
ENV
[ -f /etc/linkcnv/ota_pub.key ] && echo "-- ota public key present" || echo "!! put OTA public key at /etc/linkcnv/ota_pub.key (or set LINKCNV_REQUIRE_SIG=0)"

# RS485 / GPIO permissions & serial console off
raspi-config nonint do_serial_hw 0 2>/dev/null || true
raspi-config nonint do_serial_cons 1 2>/dev/null || true

# hostname for mDNS discovery: linkcnv-<serial>.local
SERIAL=$(awk '/Serial/ {print substr($3,13)}' /proc/cpuinfo 2>/dev/null || echo "dev")
hostnamectl set-hostname "linkcnv-${SERIAL}" 2>/dev/null || true

systemctl daemon-reload
systemctl enable linkcnv-updater.service linkcnv.service
systemctl restart linkcnv-updater.service
systemctl restart linkcnv.service        # stops the conveyor for a few seconds on an existing device
echo "== done. UI: http://$(hostname -I | awk '{print $1}'):8080  (also http://linkcnv-${SERIAL}.local:8080)"

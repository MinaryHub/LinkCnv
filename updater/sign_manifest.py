#!/usr/bin/env python3
"""Build-server side: generate keys / sign a release manifest.

  python sign_manifest.py keygen            -> ota_priv.key, ota_pub.key (base64)
  python sign_manifest.py sign manifest.json ota_priv.key -> manifest.json.sig
Requires: pip install pynacl
"""
import base64
import sys
from pathlib import Path

from nacl.signing import SigningKey


def keygen():
    sk = SigningKey.generate()
    Path("ota_priv.key").write_text(base64.b64encode(bytes(sk)).decode())
    Path("ota_pub.key").write_text(base64.b64encode(bytes(sk.verify_key)).decode())
    print("wrote ota_priv.key (KEEP SECRET) and ota_pub.key (deploy to /etc/linkcnv/)")


def sign(manifest: str, key: str):
    sk = SigningKey(base64.b64decode(Path(key).read_text().strip()))
    data = Path(manifest).read_bytes()
    sig = sk.sign(data).signature
    Path(manifest + ".sig").write_text(base64.b64encode(sig).decode())
    print(f"wrote {manifest}.sig")


if __name__ == "__main__":
    if sys.argv[1:2] == ["keygen"]:
        keygen()
    elif sys.argv[1:2] == ["sign"] and len(sys.argv) == 4:
        sign(sys.argv[2], sys.argv[3])
    else:
        print(__doc__)

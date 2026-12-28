#!/usr/bin/env python3
"""Make the signing key of the Android app (once, on your own PC):

  python -m pip install cryptography
  python make_key.py            -> android_sign.key

Put the text in android_sign.key into the GitHub repository secret ANDROID_KEY and keep the file
somewhere safe: phones only accept an update signed with the same key."""
import base64
import datetime as dt
import sys
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

out = Path(sys.argv[1] if len(sys.argv) > 1 else "android_sign.key")
if out.exists():
    sys.exit(f"{out} already exists - keep using it (a new key would block updates on phones)")
key = rsa.generate_private_key(65537, 3072)
name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "LinkCnv"),
                  x509.NameAttribute(NameOID.ORGANIZATION_NAME, "MinaryHub")])
now = dt.datetime.now(dt.timezone.utc)
cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now - dt.timedelta(days=1))
        .not_valid_after(now + dt.timedelta(days=365 * 40)).sign(key, hashes.SHA256()))
# the password only satisfies the file format; what has to stay secret is the file itself
p12 = pkcs12.serialize_key_and_certificates(b"linkcnv", key, cert, None,
                                            serialization.BestAvailableEncryption(b"linkcnv"))
out.write_text(base64.b64encode(p12).decode())
print(f"wrote {out} (KEEP SECRET) -> GitHub secret ANDROID_KEY")

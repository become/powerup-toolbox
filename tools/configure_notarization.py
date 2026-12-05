#!/usr/bin/env python3
"""Restore the release Keychain profile from identifiers; never log private key data."""
import json
import re
import subprocess
import uuid
from pathlib import Path

root = Path(__file__).resolve().parents[1]
config = json.loads((root / "release-config.json").read_text())["apple_notarization"]
uuid.UUID(config["issuer_id"])
if not re.fullmatch(r"[A-Z0-9]{10}", config["key_id"]):
    raise SystemExit("Invalid Apple API key ID")
key = Path(config["private_key_path"]).expanduser()
if not key.is_file():
    raise SystemExit("Private key file is missing; restore it locally before configuring notarization")
subprocess.run([
    "xcrun", "notarytool", "store-credentials", config["keychain_profile"],
    "--key", str(key), "--key-id", config["key_id"], "--issuer", config["issuer_id"],
], check=True)
print("Apple notarization profile restored and validated; private key data was not logged.")

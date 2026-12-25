"""Opt-in: augment only the unmodified Pi example permission gate on Linux."""
from pathlib import Path
import hashlib
import os
import tempfile

path = Path.home() / ".pi/agent/extensions/permission-gate.ts"
source = path.read_bytes()
if path.is_symlink() or hashlib.sha256(source).hexdigest() != "e32086ba9dd9b4ba0fd308b65241d9affa0b5ecd3f90ef7ea1b9f2b30cab8cc1":
    raise SystemExit("Not the original Pi example permission gate; leaving it unchanged.")
helper = Path(__file__).with_name("pi-gate.mjs").read_text()
patched = source.decode().replace("await ctx.ui.select(", "await zenDecision(ctx, command, (signal) => ctx.ui.select(").replace(
    '["Yes", "No"]);', '["Yes", "No"], { signal }));')
with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as out:
    out.write(helper + "\n" + patched)
os.replace(out.name, path)
print("Pi permission gate updated. Use /reload in existing Pi terminals.")

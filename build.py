#!/usr/bin/env python3
"""Build the complete Zen suite into a new Herdr configuration directory."""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent
OPTIONAL_BARS = {"usage-bar", "session-bar"}


def filter_bars(value, missing):
    if isinstance(value, dict):
        return {key: filter_bars(child, missing) for key, child in value.items()}
    if isinstance(value, list):
        return [filter_bars(child, missing) for child in value
                if not isinstance(child, dict) or child.get("id") not in missing]
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="New directory for the assembled suite")
    parser.add_argument("--herdr-home", type=Path, default=Path.home() / ".config/herdr-app",
                        help="Herdr configuration with Herdr Chat already installed")
    parser.add_argument("--chat-license", type=Path,
                        default=Path.home() / ".local/share/herdr-chat/current/LICENSE")
    args = parser.parse_args()
    destination = args.destination.expanduser().absolute()
    if destination.exists() or destination.is_symlink():
        parser.error(f"destination already exists: {destination}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    installed = args.herdr_home.expanduser() / "mods"
    missing = {bar for bar in OPTIONAL_BARS if not (installed / bar / "mod.json").is_file()}

    with TemporaryDirectory(prefix=".herdr-zen-build-", dir=destination.parent) as temp:
        stage = Path(temp) / "suite"
        mods = stage / "mods"
        mods.mkdir(parents=True)
        for source in sorted((ROOT / "mods").iterdir()):
            if source.name != "herdr-zen-mode":
                shutil.copytree(source, mods / source.name,
                                ignore=shutil.ignore_patterns("gpui-kit.d.ts", "config.json"))

        subprocess.run([sys.executable, ROOT / "chat-skin/build.py", installed / "chat",
                        mods / "herdr-zen-chat", "--license", args.chat_license.expanduser()],
                       check=True)

        layouts = stage / "layouts"
        layouts.mkdir()
        for source in sorted((ROOT / "layouts").glob("*.json")):
            layout = json.loads(source.read_text())
            (layouts / source.name).write_text(json.dumps(filter_bars(layout, missing), indent=2) + "\n")
        shutil.copyfile(ROOT / "keys.json", stage / "keys.json")
        stage.rename(destination)

    print(destination)


if __name__ == "__main__":
    main()

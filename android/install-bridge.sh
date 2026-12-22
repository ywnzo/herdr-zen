#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
dest="$HOME/.local/share/herdr-zen"
mkdir -p "$dest"
for helper in pi-session codex-session history-preview; do
    install -m 600 "../chat-skin/$helper.py" "$dest/$helper.py"
done
install -m 600 history.py files.py manage.py agent.py "$dest/"
install -m 600 bridge.py "$dest/bridge.py"
printf 'Installed %s/bridge.py\n' "$dest"

#!/usr/bin/env bash
# Refresh packaged assets only; the app never contacts npm.
set -euo pipefail
cd "$(dirname "$0")"
out="$PWD/app/src/main/assets/terminal"
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"

vendor() {
    local package=$1 digest=$2 archive file
    shift 2
    archive=$(npm pack --silent --ignore-scripts "@xterm/$package")
    [[ $(openssl dgst -sha512 -binary "$archive" | openssl base64 -A) == "$digest" ]] || exit 1
    for file; do
        tar -xOzf "$archive" "package/$file" > "$out/${file##*/}"
    done
    tar -xOzf "$archive" package/LICENSE > "$out/${package%@*}.LICENSE"
}

vendor xterm@6.0.0 'TQwDdQGtwwDt+2cgKDLn0IRaSxYu1tSUjgKarSDkUM0ZNiSRXFpjxEsvc/Zgc5kq5omJ+V0a8/kIM2WD3sMOYg==' lib/xterm.js css/xterm.css
vendor addon-fit@0.11.0 'jYcgT6xtVYhnhgxh3QgYDnnNMYTcf8ElbxxFzX0IZo+vabQqSPAjC3c1wJrKB5E19VwQei89QCiZZP86DCPF7g==' lib/addon-fit.js

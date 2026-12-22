#!/bin/sh
# Sign with a local key, never a Gradle property or source-tree secret.
set -eu
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME first}"
dest=${1:?Specify a new output APK path}
[ ! -e "$dest" ] || { echo "Output already exists" >&2; exit 1; }
input=app/build/outputs/apk/release/app-release-unsigned.apk
[ -f "$input" ] || { echo "Run ./gradlew assembleRelease first" >&2; exit 1; }
tools=$ANDROID_HOME/build-tools/35.0.0
keys=${ZEN_SIGNING_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/herdr-zen/signing}
umask 077
if [ ! -e "$keys" ]; then
    mkdir -p "$(dirname "$keys")"
    mkdir "$keys"
    openssl rand -hex 32 > "$keys/password"
    keytool -genkeypair -keystore "$keys/android.p12" -storetype PKCS12 \
        -storepass:file "$keys/password" -alias zen -keyalg RSA -keysize 3072 \
        -validity 12000 -dname "CN=Herdr Zen local Android build"
    echo "Back up $keys securely. This key is required to install updates." >&2
fi
"$tools/zipalign" -c 4 "$input"
"$tools/apksigner" sign --ks "$keys/android.p12" --ks-pass "file:$keys/password" \
    --ks-key-alias zen --v4-signing-enabled false --out "$dest" "$input"
"$tools/apksigner" verify --verbose --print-certs "$dest"
(cd "$(dirname "$dest")" && sha256sum "$(basename "$dest")") | tee "$dest.sha256"

#!/usr/bin/env bash
# Builds app/build/hermes-hud.apk with the plain Android SDK toolchain
# (aapt2 + javac + d8 + zipalign + apksigner). No Gradle required.
set -euo pipefail

SDK="${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}"
BT="$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)"
PLATFORM="$(ls -d "$SDK"/platforms/android-* 2>/dev/null | sort -V | tail -1)/android.jar"

if [ ! -x "$BT/aapt2" ] || [ ! -f "$PLATFORM" ]; then
  echo "Android SDK not found under $SDK" >&2
  exit 1
fi

cd "$(dirname "$0")"
OUT=build
rm -rf "$OUT"
mkdir -p "$OUT/compiled" "$OUT/classes" "$OUT/dex" "$OUT/gen"

echo "› compiling resources"
"$BT/aapt2" compile --dir res -o "$OUT/compiled"

echo "› linking manifest + resources"
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$PLATFORM" \
  --manifest AndroidManifest.xml \
  --min-sdk-version 29 \
  --target-sdk-version 29 \
  --java "$OUT/gen" \
  $(find "$OUT/compiled" -name '*.flat' | sort)

echo "› compiling java"
javac -source 8 -target 8 -Xlint:-options \
  -bootclasspath "$PLATFORM" \
  -d "$OUT/classes" \
  $(find src -name '*.java' | sort) \
  $(find "$OUT/gen" -name '*.java' | sort)

echo "› dexing"
"$BT/d8" --lib "$PLATFORM" --min-api 29 --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class' | sort)

echo "› packaging"
cp "$OUT/base.apk" "$OUT/app-unsigned.apk"
( cd "$OUT" && zip -qj app-unsigned.apk dex/classes.dex )

"$BT/zipalign" -f 4 "$OUT/app-unsigned.apk" "$OUT/app-aligned.apk"

KEYSTORE="$PWD/keystore/debug.keystore"
mkdir -p "$(dirname "$KEYSTORE")"
if [ ! -f "$KEYSTORE" ]; then
  echo "› generating debug keystore"
  keytool -genkeypair \
    -keystore "$KEYSTORE" \
    -alias androiddebugkey \
    -storepass android -keypass android \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Hermes HUD" >/dev/null 2>&1
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$OUT/hermes-hud.apk" \
  "$OUT/app-aligned.apk"

echo "built $PWD/$OUT/hermes-hud.apk"

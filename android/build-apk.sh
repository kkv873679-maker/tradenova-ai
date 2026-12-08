#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_MAIN="$SCRIPT_DIR/app/src/main"
ANDROID_JAR="${ANDROID_JAR:-$HOME/.android-sdk/android-35/android.jar}"
KEYSTORE="${KEYSTORE:-$HOME/.android-sdk/tradenova-debug.jks}"
OUT_DIR="$PROJECT_ROOT/dist"
OUT_APK="$OUT_DIR/TradeNovaAI-v1.1.11.apk"

mkdir -p "$APP_MAIN/res/drawable" "$OUT_DIR"

if [ ! -f "$APP_MAIN/res/drawable/ic_launcher.png" ]; then
  python3 - "$APP_MAIN/res/drawable/ic_launcher.png" <<'PYEOF'
import sys
from PIL import Image, ImageDraw
img = Image.new("RGBA", (192, 192), (11, 14, 20, 255))
d = ImageDraw.Draw(img)
d.rounded_rectangle([12, 12, 180, 180], radius=42, fill=(19, 23, 34, 255), outline=(41, 98, 255, 255), width=6)
d.rectangle([48, 86, 68, 144], fill=(14, 203, 129, 255))
d.rectangle([86, 52, 106, 134], fill=(246, 70, 93, 255))
d.rectangle([124, 68, 144, 148], fill=(14, 203, 129, 255))
img.save(sys.argv[1], "PNG")
PYEOF
fi

BUILD_DIR="$(mktemp -d "${TMPDIR:-/tmp}/tradenova-apk-XXXXXX")"
trap 'rm -rf "$BUILD_DIR"' EXIT

RES_ZIP="$BUILD_DIR/res.zip"
GEN_JAVA="$BUILD_DIR/gen"
CLASSES_DIR="$BUILD_DIR/classes"
DEX_DIR="$BUILD_DIR/dex"
ASSETS_STAGE="$BUILD_DIR/assets"
BASE_APK="$BUILD_DIR/base.apk"
ALIGNED_APK="$BUILD_DIR/aligned.apk"

mkdir -p "$GEN_JAVA" "$CLASSES_DIR" "$DEX_DIR" "$ASSETS_STAGE/www"
cp -R "$PROJECT_ROOT/public/"* "$ASSETS_STAGE/www/"

aapt2 compile --dir "$APP_MAIN/res" -o "$RES_ZIP"
aapt2 link -o "$BASE_APK" -I "$ANDROID_JAR" --manifest "$APP_MAIN/AndroidManifest.xml" \
  --java "$GEN_JAVA" --min-sdk-version 24 --target-sdk-version 35 --version-code 13 --version-name "1.1.11" "$RES_ZIP"

mapfile -t JAVA_FILES < <(find "$APP_MAIN/java" "$GEN_JAVA" -name '*.java')
javac --release 17 -cp "$ANDROID_JAR" -d "$CLASSES_DIR" "${JAVA_FILES[@]}"
mapfile -t CLASS_FILES < <(find "$CLASSES_DIR" -name '*.class')
d8 --release --min-api 24 --lib "$ANDROID_JAR" --output "$DEX_DIR" "${CLASS_FILES[@]}"

python3 - "$BASE_APK" "$DEX_DIR/classes.dex" "$ASSETS_STAGE" "$ALIGNED_APK" <<'PYEOF'
import os, struct, sys, zipfile, zlib
from pathlib import Path
base_apk, dex_path, assets_dir, out_apk = sys.argv[1], sys.argv[2], Path(sys.argv[3]), sys.argv[4]
def write_entry(fout, rec, name, data, raw=False):
    fn = name.encode("utf-8")
    ct = zipfile.ZIP_STORED if raw else zipfile.ZIP_DEFLATED
    payload = data if raw else (zlib.compressobj(6, zlib.DEFLATED, -zlib.MAX_WBITS).compress(data) + zlib.compressobj(6, zlib.DEFLATED, -zlib.MAX_WBITS).flush() if False else None)
    if payload is None:
        c = zlib.compressobj(6, zlib.DEFLATED, -zlib.MAX_WBITS)
        payload = c.compress(data) + c.flush()
    crc = zlib.crc32(data) & 0xFFFFFFFF
    off = fout.tell()
    extra = b"\x00" * ((4 - ((off + 30 + len(fn)) % 4)) % 4) if raw else b""
    fout.write(struct.pack("<IHHHHHIIIHH", 0x04034B50, 20, 0x0800, ct, 0, 0, crc, len(payload), len(data), len(fn), len(extra)))
    fout.write(fn + extra + payload)
    rec.append((fn, ct, crc, len(payload), len(data), off))
with open(out_apk, "wb") as fout:
    rec = []
    with zipfile.ZipFile(base_apk, "r") as zin:
        for i in zin.infolist():
            write_entry(fout, rec, i.filename, zin.read(i.filename), i.filename == "resources.arsc" or i.filename.endswith(".png"))
    with open(dex_path, "rb") as f:
        write_entry(fout, rec, "classes.dex", f.read(), False)
    for r, _, fs in os.walk(assets_dir):
        for n in sorted(fs):
            p = Path(r) / n
            write_entry(fout, rec, f"assets/{p.relative_to(assets_dir).as_posix()}", p.read_bytes(), n.lower().endswith(".png"))
    cd_off = fout.tell()
    for fn, ct, crc, cs, us, off in rec:
        fout.write(struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 20, 20, 0x0800, ct, 0, 0, crc, cs, us, len(fn), 0, 0, 0, 0, 0, off) + fn)
    fout.write(struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, len(rec), len(rec), fout.tell() - cd_off, cd_off, 0))
PYEOF

if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v -keystore "$KEYSTORE" -alias tradenova -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass tradenovapass -keypass tradenovapass -dname "CN=TradeNova, OU=AI, O=TradeNova, L=Aligarh, ST=UP, C=IN" >/dev/null 2>&1
fi

apksigner sign --ks "$KEYSTORE" --ks-key-alias tradenova --ks-pass pass:tradenovapass --key-pass pass:tradenovapass --out "$OUT_APK" "$ALIGNED_APK"
apksigner verify --verbose "$OUT_APK"
ls -lh "$OUT_APK"

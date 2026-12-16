#!/usr/bin/env bash
# Пакует веб-часть приложения для обновления без APK: архив и подписанное описание.
#
#   pack-web.sh <app> <build> <папка с веб-частью> <куда положить>
#
# Подписывает ключом APK (POSITIVE_KEYSTORE, шаг «Permanent signing key»): приложение
# сверяет подпись с собственной — см. shared/android/java/.../WebBundles.java.
set -euo pipefail

APP=$1
BUILD=$2
WEB=$3
OUT=$4

HERE=$(cd "$(dirname "$0")" && pwd)
SHELL_VERSION=$("$HERE/shell-version.sh")
FILE="positive-$APP-web-$BUILD.zip"

mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
if [ -e "$OUT/$FILE" ]; then
  echo "$OUT/$FILE уже есть" >&2
  exit 1
fi
# Карты исходников телефону не нужны, а весят больше самого приложения.
(cd "$WEB" && zip -qr -X "$OUT/$FILE" . -x '*.map')

SHA=$(sha256sum "$OUT/$FILE" | cut -d' ' -f1)

# Ключ извлекаем во временную папку и стираем при любом выходе.
TMP=$(mktemp -d)
trap 'rm -r "${TMP:?}"' EXIT
keytool -importkeystore -noprompt \
  -srckeystore "$POSITIVE_KEYSTORE" -srcstorepass android -srcalias androiddebugkey -srckeypass android \
  -destkeystore "$TMP/key.p12" -deststoretype PKCS12 -deststorepass android -destkeypass android 2> /dev/null
openssl pkcs12 -in "$TMP/key.p12" -passin pass:android -nodes -nocerts -out "$TMP/key.pem" 2> /dev/null
# Та же строка собирается в WebBundles.Manifest.signedText().
SIGNATURE=$(printf 'positive-web:%s:%s:%s:%s' "$APP" "$BUILD" "$SHELL_VERSION" "$SHA" \
  | openssl dgst -sha256 -sign "$TMP/key.pem" | od -An -v -tx1 | tr -d ' \n')

printf '{"app":"%s","build":%s,"shell":%s,"sha256":"%s","signature":"%s"}\n' \
  "$APP" "$BUILD" "$SHELL_VERSION" "$SHA" "$SIGNATURE" > "$OUT/positive-$APP-web.json"

echo "$FILE: $(stat -c %s "$OUT/$FILE") байт, оболочка $SHELL_VERSION"

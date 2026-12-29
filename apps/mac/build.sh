#!/bin/sh
set -eu
umask 077

cd "$(dirname "$0")"
out=../../.nota/mac
mkdir -p "$out"
name=NotaApple
entry=NotaApple.swift
if [ "${1:-}" = "--test" ]; then
  name=NotaAppleTest
  entry=../../tests/mac-eventkit.swift
fi
tmp=$(mktemp -d "$out/.build.XXXXXX")
binary="$tmp/$name"
trap 'rm -f "$binary"; rmdir "$tmp"' EXIT
plutil -lint Info.plist >/dev/null
xcrun --sdk macosx swiftc -parse-as-library -O -target "$(uname -m)-apple-macosx14.0" \
  -module-cache-path "$out/.module-cache" -framework EventKit -framework AppKit \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist \
  Store.swift "$entry" -o "$binary"
# Use a stable identity when one is configured. Otherwise sign locally, ad hoc.
codesign --force --sign "${NOTA_MAC_SIGN_IDENTITY:--}" --timestamp=none \
  --identifier "com.nota.local.$name" "$binary"
codesign --verify --strict "$binary"
chmod 700 "$binary"
if ! cmp -s "$binary" "$out/$name"; then
  mv -f "$binary" "$out/$name"
fi

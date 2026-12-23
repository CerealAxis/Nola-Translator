#!/usr/bin/env bash
set -euo pipefail

app="$1"
output="$2"
version="$3"
resources="$app/Contents/Resources"
driver="$resources/runtime-bundle/audio/BlackHole2ch-0.7.1.pkg"
work=$(mktemp -d)

test -s "$resources/runtime-bundle/manifest.json"
pkgutil --check-signature "$driver" | grep 'Developer ID Installer: Existential Audio'
pkgutil --expand-full "$driver" "$work/upstream"
source=$(find "$work/upstream" -type d -name BlackHole2ch.driver -print -quit)
test -n "$source"
codesign --verify --strict "$source"
path=Library/Audio/Plug-Ins/HAL
mkdir -p "$work/driver-root/$path"
ditto "$source" "$work/driver-root/$path/BlackHole2ch.driver"
pkgbuild --root "$work/driver-root" --install-location / --identifier com.nola-translator.blackhole-2ch \
  --version 0.7.1 "$work/BlackHole.pkg"
pkgbuild --component "$app" --install-location /Applications --identifier com.nola-translator.desktop \
  --version "${version%%[-+]*}" "$work/Nola.pkg"
cat > "$work/Distribution.xml" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="2">
  <title>Nola Translator</title>
  <options customize="never" hostArchitectures="arm64"/>
  <domains enable_anywhere="false" enable_currentUserHome="false" enable_localSystem="true"/>
  <volume-check script="true"><allowed-os-versions><os-version min="13.0"/></allowed-os-versions></volume-check>
  <choices-outline>
    <line choice="nola"/>
    <line choice="blackhole"/>
  </choices-outline>
  <choice id="nola" visible="false"><pkg-ref id="com.nola-translator.desktop"/></choice>
  <choice id="blackhole" visible="false" selected="!system.files.fileExistsAtPath('/Library/Audio/Plug-Ins/HAL/BlackHole2ch.driver')">
    <pkg-ref id="com.nola-translator.blackhole-2ch"/>
  </choice>
  <pkg-ref id="com.nola-translator.desktop">Nola.pkg</pkg-ref>
  <pkg-ref id="com.nola-translator.desktop"><must-close><app id="com.nola-translator.app"/></must-close></pkg-ref>
  <pkg-ref id="com.nola-translator.blackhole-2ch" onConclusion="RequireRestart">BlackHole.pkg</pkg-ref>
</installer-gui-script>
XML
productbuild --distribution "$work/Distribution.xml" --package-path "$work" "$output"
pkgutil --expand-full "$output" "$work/verification"
test -s "$work/verification/Nola.pkg/Payload/Nola Translator.app/Contents/Resources/runtime-bundle/manifest.json"
test -d "$work/verification/BlackHole.pkg/Payload/$path/BlackHole2ch.driver"

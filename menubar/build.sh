#!/bin/sh
# Builds "SelfDrive Menu.app" (menu bar only, no Dock icon) into menubar/build/.
# Usage: menubar/build.sh [--install]   (--install copies it to ~/Applications and opens it)
set -e
cd "$(dirname "$0")"
APP="build/SelfDrive Menu.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 -target arm64-apple-macos13 main.swift -o "$APP/Contents/MacOS/SelfDriveMenu"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>SelfDrive Menu</string>
  <key>CFBundleDisplayName</key><string>SelfDrive</string>
  <key>CFBundleIdentifier</key><string>local.selfdrive.menubar</string>
  <key>CFBundleExecutable</key><string>SelfDriveMenu</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
# App icon (shown on notifications): the steering mark from the SelfDrive logo.
if [ -f icon.png ]; then
  SET=build/AppIcon.iconset; rm -rf "$SET"; mkdir -p "$SET"
  for s in 16 32 64 128 256 512; do
    sips -z $s $s icon.png --out "$SET/icon_${s}x${s}.png" >/dev/null
    d=$((s*2)); sips -z $d $d icon.png --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$SET" -o "$APP/Contents/Resources/AppIcon.icns"
fi
codesign --force --sign - "$APP"
echo "built: menubar/$APP"
if [ "$1" = "--install" ]; then
  mkdir -p "$HOME/Applications"
  pkill -x SelfDriveMenu 2>/dev/null || true
  rm -rf "$HOME/Applications/SelfDrive Menu.app"
  cp -R "$APP" "$HOME/Applications/"
  open "$HOME/Applications/SelfDrive Menu.app"
  echo "installed: ~/Applications/SelfDrive Menu.app"
fi

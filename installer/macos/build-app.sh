#!/bin/sh
# Build DipDesk.app for macOS (Apple silicon and Intel) into dist/.
# Usage, from the repository folder: sh installer/macos/build-app.sh
set -e
cd "$(dirname "$0")/../.."
VERSION=$(sed -n 's/.*appVersion *= *"\([0-9.]*\)".*/\1/p' server.go | head -1)
[ -n "$VERSION" ] || VERSION=0.0.0
APP=dist/DipDesk.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
GOOS=darwin GOARCH=arm64 go build -ldflags "-s -w" -o dist/DipDesk-arm64 .
GOOS=darwin GOARCH=amd64 go build -ldflags "-s -w" -o dist/DipDesk-amd64 .
lipo -create -output "$APP/Contents/MacOS/DipDesk" dist/DipDesk-arm64 dist/DipDesk-amd64
rm dist/DipDesk-arm64 dist/DipDesk-amd64
ICONSET=dist/dipdesk.iconset
rm -rf "$ICONSET"; mkdir -p "$ICONSET"
for s in 16 32 64 128 256; do
	sips -z $s $s installer/linux/dipdesk.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
done
cp "$ICONSET/icon_32x32.png" "$ICONSET/icon_16x16@2x.png"
cp "$ICONSET/icon_64x64.png" "$ICONSET/icon_32x32@2x.png"
cp "$ICONSET/icon_256x256.png" "$ICONSET/icon_128x128@2x.png"
rm "$ICONSET/icon_64x64.png"
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/DipDesk.icns"
rm -rf "$ICONSET"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>DipDesk</string>
	<key>CFBundleDisplayName</key><string>DipDesk</string>
	<key>CFBundleIdentifier</key><string>io.github.myqrplife.dipdesk</string>
	<key>CFBundleVersion</key><string>$VERSION</string>
	<key>CFBundleShortVersionString</key><string>$VERSION</string>
	<key>CFBundleExecutable</key><string>DipDesk</string>
	<key>CFBundleIconFile</key><string>DipDesk</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>LSMinimumSystemVersion</key><string>11.0</string>
	<key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
echo "Built $APP ($VERSION)"

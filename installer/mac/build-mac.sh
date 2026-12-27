#!/bin/sh
# Builds DipDesk.app (Apple Silicon and Intel in one) and a .dmg holding it.
# Runs on a Mac with Xcode's command line tools and Go: GitHub Actions does it for
# each release (.github/workflows/mac.yml). Output: dist/DipDesk-VERSION-Mac.dmg
#
# Developer-ID signing and Apple notarization are optional: set the env vars
# documented in installer/mac/signing.md. With none of them set the build
# ad-hoc signs as before (the .dmg still works, but users see the
# "unidentified developer" dialog on first open).
set -eu
cd "$(dirname "$0")/../.."
version=$(sed -n 's/.*appVersion = "\([^"]*\)".*/\1/p' server.go)
export CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=11.0
work=$(mktemp -d)
for arch in arm64 amd64; do
  a=$arch; [ "$arch" = amd64 ] && a=x86_64
  CC="clang -arch $a" CXX="clang++ -arch $a" GOOS=darwin GOARCH=$arch \
    go build -trimpath -ldflags "-s -w" -o "$work/DipDesk-$arch" .
done
app="$work/DipDesk.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
lipo -create -output "$app/Contents/MacOS/DipDesk" "$work/DipDesk-arm64" "$work/DipDesk-amd64"
sed "s/@VERSION@/$version/g" installer/mac/Info.plist > "$app/Contents/Info.plist"
cp installer/mac/DipDesk.icns "$app/Contents/Resources/DipDesk.icns"
plutil -lint "$app/Contents/Info.plist"

if [ -n "${MACOS_SIGN_IDENTITY:-}" ]; then
  # Developer-ID signing with the hardened runtime, so the .app can be notarized.
  codesign --force --options runtime --timestamp \
    --sign "$MACOS_SIGN_IDENTITY" "$app"
  codesign --verify --strict --verbose=2 "$app"
else
  # Not from an Apple Developer account: signed only so macOS will run it at all.
  codesign --force --deep --sign - "$app"
  codesign --verify --verbose "$app"
fi

lipo -info "$app/Contents/MacOS/DipDesk"
mkdir -p "$work/dmg" dist
cp -R "$app" "$work/dmg/"
ln -s /Applications "$work/dmg/Applications"
cp installer/mac/first-open.txt "$work/dmg/Opening DipDesk the first time.txt"
dmg="dist/DipDesk-$version-Mac.dmg"
rm -f "$dmg"
hdiutil create -volname "DipDesk $version" -srcfolder "$work/dmg" -ov -format UDZO "$dmg"

if [ -n "${MACOS_SIGN_IDENTITY:-}" ]; then
  codesign --force --timestamp --sign "$MACOS_SIGN_IDENTITY" "$dmg"
  if [ -n "${MACOS_NOTARY_API_KEY_PATH:-}" ]; then
    xcrun notarytool submit "$dmg" \
      --key "$MACOS_NOTARY_API_KEY_PATH" \
      --key-id "$MACOS_NOTARY_API_KEY_ID" \
      --issuer "$MACOS_NOTARY_API_KEY_ISSUER_ID" \
      --wait
    xcrun stapler staple "$dmg"
    xcrun stapler validate "$dmg"
  fi
fi

rm -rf "$work"
echo "$dmg"

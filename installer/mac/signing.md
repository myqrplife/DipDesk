# Signing and notarizing the Mac build (optional)

By default `installer/mac/build-mac.sh` ad-hoc signs the .app, and
`.github/workflows/mac.yml` uses the script as-is. The .dmg works, but
macOS shows users the "unidentified developer" dialog on first open and
the `Opening DipDesk the first time.txt` dance is needed.

If you have an Apple Developer account, set the repository secrets below
and CI will produce a Developer-ID-signed, Apple-notarized .dmg that
opens without any Gatekeeper warning. All of them are optional and
independent of each other: with none set the build is unchanged.

## Secrets for Developer-ID signing

Export your "Developer ID Application" certificate from Keychain Access
as a `.p12` file with a password.

| Secret                       | Value                                            |
| ---------------------------- | ------------------------------------------------ |
| `MACOS_SIGN_CERT_P12_BASE64` | `base64 -i cert.p12`                             |
| `MACOS_SIGN_CERT_PASSWORD`   | the password you set when exporting the `.p12`   |
| `MACOS_SIGN_IDENTITY`        | `Developer ID Application: Your Name (TEAMID)`   |

With only these three set, the .app and the .dmg are Developer-ID signed
(with the hardened runtime and a secure timestamp) but not notarized —
macOS still warns on first open until the .dmg is stapled with a notary
ticket.

## Secrets for notarization (App Store Connect API key)

In App Store Connect, go to *Users and Access → Integrations → Team Keys*
and create a key with the *Developer* role. Download the `.p8` (one-time)
and note its Key ID and Issuer ID.

| Secret                           | Value                        |
| -------------------------------- | ---------------------------- |
| `MACOS_NOTARY_API_KEY_P8_BASE64` | `base64 -i AuthKey_XXXXX.p8` |
| `MACOS_NOTARY_API_KEY_ID`        | the Key ID (10 characters)   |
| `MACOS_NOTARY_API_KEY_ISSUER_ID` | the Issuer ID (UUID)         |

With all six secrets set, CI submits the .dmg to Apple's notary service,
waits for the response, and staples the ticket. The .dmg then opens with
no Gatekeeper dialog on any Mac that can reach the Internet, and with
only the normal "downloaded from the Internet" prompt on one that
cannot (the staple is offline-verifiable).

## Testing locally

```sh
export MACOS_SIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export MACOS_NOTARY_API_KEY_PATH="$HOME/AuthKey_XXXXX.p8"
export MACOS_NOTARY_API_KEY_ID="XXXXXXXXXX"
export MACOS_NOTARY_API_KEY_ISSUER_ID="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
sh installer/mac/build-mac.sh
```

The identity must already be in your login keychain. If notarization
fails, read the full log:

```sh
xcrun notarytool log <submission-id> \
  --key "$MACOS_NOTARY_API_KEY_PATH" \
  --key-id "$MACOS_NOTARY_API_KEY_ID" \
  --issuer "$MACOS_NOTARY_API_KEY_ISSUER_ID"
```

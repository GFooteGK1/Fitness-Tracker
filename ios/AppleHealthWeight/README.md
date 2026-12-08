# Socius Apple Health Weight pilot

This is an independent iPhone target for one owner and one source. It has its own app ID and no PhotoKit target, signing profile, or upload configuration. The committed `example.invalid` build inspects sources locally and keeps pairing and import disabled.

## Build and inspect a source

On a Mac with compatible Xcode and XcodeGen 2.46.0 or later, generate the project and compile an unsigned simulator build from the repository root.

```bash
xcodegen generate --spec ios/AppleHealthWeight/project.yml --project ios/AppleHealthWeight
xcodebuild -project ios/AppleHealthWeight/SociusAppleHealthWeight.xcodeproj \
  -scheme SociusAppleHealthWeight -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

On an authorized Mac, Greg signs into Xcode, selects his development team in Signing & Capabilities, pairs his iPhone, enables Developer Mode, and runs the target on that device. Grant only Weight read access. Leave the host at `example.invalid` for source inspection. Greg has already seen Hume appear as a Weight source in Apple Health. In the pilot app, tap **Inspect recent Weight sources** to confirm its exact writer bundle ID. It shows writer names and bundle IDs for readable Weight samples from the previous 24 hours. It sends no network request and shows no weight values. An empty result can mean no recent samples or unavailable read access.

## Authorized import trial

After private Socius ingestion is authorized and verified with synthetic data, set `SOCIUS_WEIGHT_HOST` on a local build to its exact bare DNS hostname. Use the actual canonical HTTPS host. The app uses port 443, refuses redirects, and accepts a pairing code only when its issuer origin matches the configured origin. Paste the code once from the signed-in profile. The code and credential do not belong in build settings or logs.

1. Inspect the source on the iPhone and pair using a code from the signed-in Socius profile for that exact source. The cutoff and expiration come from the code. After pairing, complete one new weigh-in. Tap **Sync Weight** and require the matching Socius readback before continuing.
2. Tap **Enable automatic delivery**. Verify the signed HealthKit entitlements and successful registration on the physical iPhone. Away from the debugger, verify that a genuinely new weigh-in reaches Socius while the pilot app is in the background. Record times and counts without recording weight values in evidence. Check locked or offline recovery after unlock or app reopen and repeat delivery without a duplicate. iOS chooses when to wake the app. A fast foreground sync does not demonstrate background delivery.
3. Disconnect and verify local sync halts. If remote revocation is unconfirmed, use **Manage connection in Socius** to revoke it. A scoped 204 response confirms device revocation. Previously imported records follow the existing data policy.

The device stores the paired credential, cursor, and phase flags in a device-only Keychain item. Imports query only the paired HealthKit source, start at the pairing cutoff, and skip samples explicitly marked as user-entered. Other eligible samples retain their app-source attribution. When a notification arrives during an import, a subsequent bounded read checks that notification before its completion. A page moves the cursor after every outgoing sample has its matching Socius receipt. Replays use the same HealthKit sample ID for server deduplication. The app does not store or log raw readings, transfer other sample types, or propagate deletions to Socius. It stops on disabled, refused, or expired pairing and exposes the Socius profile for owner-side revocation.

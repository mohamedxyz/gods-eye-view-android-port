# Android app

The web app in a WebView, with its API server running inside the app on Node.js.
The plan and what is still missing: [docs/ANDROID-PORT-PLAN.md](../docs/ANDROID-PORT-PLAN.md).

**Status:** the APK builds, and its server passes tests on desktop Node 24. It
has not yet been run on a phone.

## Build

Needs Node.js 24, Java 17 or later, and an Android SDK (`ANDROID_HOME`) with
platform 36, NDK 27.3.13750724 and CMake 3.22.1.

```sh
npm ci
cd android
./gradlew assembleDebug
```

The APK is `app/build/outputs/apk/debug/app-debug.apk`, for arm64 phones on
Android 8 or later. Add `-PgevAbis=x86_64` for an emulator.

## Parts

| Path       | Role                                                            |
| ---------- | --------------------------------------------------------------- |
| `app/`     | Kotlin app, and the C++ that starts Node in the `:node` process |
| `server/`  | Server entry without Vite, launch token, page bootstrap script  |
| `payload/` | Builds what the app unpacks on first launch                     |
| `ci/`      | Smoke test that starts the app on a phone or emulator           |

- Node.js is the community build `fogtape/nodejs-mobile` 24.22.1-0, pinned by
  hash in `app/build.gradle.kts`. Build it from source before distributing.
- The server listens on `127.0.0.1:28417` and refuses requests without a token
  made at each start, because other apps can reach the port.
- API keys are entered in the app and stay in its private storage. The build
  ignores this checkout's `.env`.
- Saving a file: the page posts it to the server, which writes it to private
  storage; the app then opens Android's "Save as" screen and copies it there.
- Share links point at `app.godseyeview.ai`, the official hosted app, because
  nobody else can open this phone's address. Shared Stories links still carry
  the phone's address. To open a link here, share the message to the app or
  paste the link into search.
- Back closes the top open surface, listed in `server/pageBack.mjs`, and then
  leaves the app. A surface that does not close is passed by.
- Server log: `adb logcat -s gev-node`, or the screen shown when a start fails.

Tests: `node --test android/server/*.test.mjs` (also part of `npm test`).

On a connected device or emulator: `node android/ci/smoke.mjs --apk <apk>`. It
needs `adb`, keeps the app's data and writes logcat and screenshots to
`android/build/smoke/`. `.github/workflows/android.yml` runs it on an emulator.

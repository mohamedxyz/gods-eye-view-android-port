# Android port plan

Status, 23 December 2026: phase 1 is done, and most of phase 3. The app starts on
an Android 16 emulator in CI; it has not run on a physical phone yet.
"Measured" below means on Linux x64 or in desktop Chromium with phone emulation.

## Decision

Wrap the existing app; do not rewrite it.

- A small Kotlin app shows the built web app (`dist/`) in a WebView.
- The existing API server runs inside the app on Node.js 24, in its own Android
  process, listening on `127.0.0.1` only.
- The first release is a sideloaded APK. Google Play is a later, separate step.

```
Android app
├── main process    Kotlin activity + WebView ── http://127.0.0.1:<fixed port>
└── :node process   Kotlin service → JNI → libnode → server bundle → data providers
```

| Alternative    | Why not                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Native rewrite | Re-creates thousands of source files for no new capability                                                                                |
| Capacitor      | Its load-from-URL settings are documented as [not for production](https://capacitorjs.com/docs/config), and this design needs a local URL |
| Remote server  | Needs hosting, authentication and shared keys. Kept as the fallback if on-device Node fails                                               |

## What we know

**Server (measured)**

- All 44 provider plugins run without Vite, from one 2.9 MB bundle.
- Boot takes about 0.2 s. Memory is about 92 MiB idle on Node 24, and settles
  near 153 MiB after the camera catalog loads.
- Wind decoding works on Node 24 only; its WebAssembly fails on 18, 20 and 22.
- The first camera catalog request took 30 s, waiting for one unreachable source.
- adsb.lol did not answer requests carrying this app's User-Agent but answered
  others. That suggests blocking, from one test address. Ask adsb.lol; do not
  disguise the client.

**UI (measured)**

- Portrait phones already have a usable layout with tabs and sheets.
- Landscape phones get the desktop layout, which does not fit: the phone shell
  is chosen by width alone (720 px).
- In the portrait Layers sheet, Tools and Authoring draw over the layer rows.
- First load is about 21 MB uncompressed; the JS heap is 35–60 MB plus buffers.
- Icons come from Google Fonts, so offline they appear as words.

**Node runtime**

- Official [nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile/releases)
  is at 18.20.4 with 4 KB alignment. This project requires Node 24.14 or later.
- The [fogtape fork](https://github.com/fogtape/nodejs-mobile/releases) has
  24.22.1-0 with 16 KB-aligned segments: 117 MB raw, 38 MB zipped for arm64. It
  is a pre-release from a small project. Pin its hash for the prototype, and
  build it from source before any public release.

## Required changes

| Area                | Change                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server entry        | New entry that installs the provider plugins on a plain HTTP server, serves `dist/`, and keeps the app's security headers                                                      |
| Writable files      | Unpack server files to app storage and `chdir` there before importing providers                                                                                                |
| Loopback access     | Other apps can reach the port, and the current Origin checks can be forged. Require a random per-launch token, held in an `HttpOnly; SameSite=Strict` cookie, on every request |
| Data Library loader | `src/library/source.js` omits credentials; send the cookie to our own origin                                                                                                   |
| Browser keys        | Google, Cesium and Mapillary keys are fixed at build time. Supply them at launch, so none ships in the APK                                                                     |
| ChatGPT sign-in     | Needs `child_process`; hide it. API keys still work                                                                                                                            |
| Port                | Keep it fixed: a new port is a new origin and loses saved settings                                                                                                             |
| WebView             | File chooser, downloads, microphone, external links, Back button, insets, fullscreen                                                                                           |
| USB radio (SDR)     | WebView has no WebUSB; hide it at first                                                                                                                                        |

## Phases

### 1. First APK

Kotlin project in `android/`, server bundle, Node process, access token, WebView.

Done when the APK builds, its hashes, alignment and contents are checked, and
the packaged server passes a test on desktop Node 24.

### 2. Real-phone check (decides the design)

| Check       | Pass                                             |
| ----------- | ------------------------------------------------ |
| Node starts | Globe page loads on arm64                        |
| Globe       | At least 30 fps on Low quality while panning     |
| Stability   | 20 minutes with flights and satellites, no crash |
| Resume      | Works after 10 minutes in the background         |
| Microphone  | Voice starts from the `127.0.0.1` page           |
| Memory      | No out-of-memory kill on a 6 GB phone            |

If Node fails, try a source build, then the remote server. If the globe fails,
cut layers and resolution before considering a native renderer.

### 3. Make it feel like a phone app

In order: landscape layout, bundled fonts, Back closes the top panel, file
chooser and downloads, the Layers overlap, small touch targets, in-app keys,
microphone, stopping leftover background work.

### 4. Harden

CI job that builds the APK and boots it in an emulator, a source-built Node, a
release signing key kept outside the repository, smaller assets (full-size
sprites, unused languages), crash and restart handling.

### 5. Distribution

Anything distributed needs its own name, icon and package ID: "God's Eye View"
is a trademark the MIT licence does not cover. For Google Play, also:

- remove the non-commercial data unless its licences are cleared: submarine
  cables, and Bhote Koshi (`public/events/bhote-koshi-2026/`,
  `src/data/bhoteKoshiFloodPath.json` and its scene registration);
- review non-commercial live sources in `DATA_SOURCES.md`;
- have users bring their own Google and Cesium keys, with attribution visible;
- publish a privacy policy and data-safety answers for voice and location;
- [target API 36 or later](https://developer.android.com/google/play/requirements/target-sdk)
  and [support 16 KB pages](https://developer.android.com/guide/practices/page-sizes).

## Main risks

1. The Node fork is young and unproven on phones.
2. Globe speed, heat and memory are unknown until phase 2.
3. Some providers may refuse the app or limit phone networks.
4. Upstream changes quickly. Keep Android code in `android/` and changes to
   shared files small, so merges stay easy.

## Not in the first version

USB radio, background audio, ChatGPT sign-in, the MCP server, offline maps,
widgets and Android Auto.

# How existing DSH mobile apps package DSH for a phone — research report

Date: 2026-12-08. Scope: public DSH (DeepSeek Harness) mobile implementations, how each one is packaged, installed,
connected and notified, and what Fishball's phone app should take from them.
Companion to the design draft `docs/design/mobile-app/README.md` on branch `design/mobile-app` (its §2.5 table is
a short version of this report) and to the P0 spike kit in `.runtime/spikes/mobile-p0/`.

Method: shallow clones of each repository (in `/tmp/mobres`, not committed). I read the READMEs, docs, manifests and key
source files, and checked the npm registry and GitHub API. Repository heads read: `saya-ch/dsh-mobile` `5c738804`
(2026-12-08), `wsk-build/dshbox` `cbfeb62f`, `dphmoblie/deepseek-harness-android` `4d7b0085`, `dsh-tauri/*` heads of
2026-12-08. Nothing was built or run on a phone. Claims about delivery on real devices are the projects' own claims.

---

## 0. Summary

1. **dsh-mobile** (saya-ch, Apache-2.0) is the most complete project and the closest match to Fishball.
   - Repo: <https://github.com/saya-ch/dsh-mobile>. npm `dsh-mobile`: **0.9.13** is `latest` (published
     2026-12-07), one patch after the 0.9.12 in the lead. Android app 0.8.8 (build 101).
   - **The phone app is mostly the plugin.** A host plugin runs on the computer. It is an HTTPS "Mobile Gateway" that
     reverse-proxies the stock DSH Web from loopback and injects a mobile layout. Every client opens that same page:
     - the Android app (a hand-written Kotlin WebView shell);
     - iPhone/iPad (Safari "Add to Home Screen", no native app);
     - Android Chrome;
     - an alpha Windows WebView2 shell.
   - **Notifications use three independent channels:**
     - **Web Push with VAPID**, sent from the user's computer straight to Apple or FCM. On iOS it uses **Declarative
       Web Push**, with no service worker. On Android Chrome a notification-only service worker runs at a non-root
       scope.
     - In the Android app, a **native notification bridge**.
     - An opt-in **foreground-service SSE** stream for when the WebView is suspended.
   - `ctx.mobilePush.notify({sessionId, title, body, category})` is a Cordis service that other host plugins can call.
2. The ecosystem is large: more than 40 public DSH phone projects. They fall into **four packaging families**:
   - **(A) Gateway plugin + the DSH Web page as a PWA, with Web Push.** Examples: dsh-mobile (iOS),
     dsh-mobile-push-notify, dsh-zen-remote, dsh-mobile-maxxing, dsh-pocket.
   - **(B) A thin native shell around that same page:**
     - a native Kotlin WebView (dsh-mobile Android);
     - Capacitor (dsh-mobile-shell);
     - Expo/React Native WebView (DSH Bridge from dsh-tauri);
     - Tauri mobile (dsh-tether).
   - **(C) A native client with its own UI** that talks to a plugin API, usually through a relay. Examples: Rowel,
     DeepPilot, DSHM, AI-HUB (all with **APNs**), DSH Remote (Flutter, ntfy/Bark), and the Expo apps.
   - **(D) DSH running on the phone.** Examples: DSHBox, deepseek-harness-android, dsh-Go. This is out of scope for us.
3. **Native push always needs a credential holder.** Every native iOS client that delivers notifications while the app
   is closed uses APNs. Each holds the APNs key on a **project-run relay or "directory" server**; none puts the key on
   the user's computer. The reason (Rowel's architecture doc): a shared key on every machine could push to every user.
   Only the Web Push family needs no Apple Developer account, Firebase project or third-party server.
4. **Web Push does not work inside a WebView.** This applies to Android WebView and to iOS WKWebView in a third-party
   app. Each WebView shell therefore adds its own native channel:
   - the page's `Notification` mapped to a local notification (DSH Bridge, dsh-mobile);
   - a foreground service holding an SSE or WebSocket connection (dsh-mobile, dsh-tether, DSHBox);
   - or nothing in the background (dsh-mobile-shell lists push as deferred).
5. **Recommendation for Fishball** (standalone, fishball-side packages, reached through `https://fb.areel.org`):
   - Copy dsh-mobile's **iOS + Android-Chrome PWA/Web Push lane**. We already own a stable, trusted HTTPS origin, and
     dsh-mobile spends most of its complexity on LAN certificates and tunnels, which we don't need.
   - Send pushes **from the Fishball child with VAPID**. The P0 kit has a zero-dependency sender; dsh-mobile uses the
     `web-push` library.
   - Use Declarative Web Push on iOS 18.4+, a notification-only service worker elsewhere, and opaque tap references.
   - Add a native shell (Capacitor or a Kotlin WebView) only if the owner wants an APK or a store listing. Then plan
     its own channel: FCM/APNs needs a publisher credential and a relay, or Android can use a foreground-service
     stream. See §5.

---

## 1. dsh-mobile (saya-ch) — the main reference

### 1.1 Identity

| Item | Value |
|---|---|
| Repo | <https://github.com/saya-ch/dsh-mobile> (AtomGit mirror for mainland China) |
| npm | `dsh-mobile` `latest` 0.9.13 (2026-12-07); also `next`/`alpha` 0.1.0-alpha.* tags (old line) |
| License | Apache-2.0 |
| Pieces | Host plugin (TypeScript, built with tsdown) · `apps/mobile/android` (Kotlin) · `apps/windows` (C# WebView2, alpha) · `native/` Rust iroh transport (JNI for Android, sidecar for the host) |
| DSH integration | `package.json` `dsh.bundle.patch` → `cordis.patch.yml`; `dsh.client.inject` of DSH client packages (`dsh-client-connection`, `-ui-sidebar`, `-ui-conversation`, `api-session-controller`, `-ui-workspace`); peer deps `@deepseek-ai/cordis ^4`, `dsh-host-webserver` |
| Runtime deps | `web-push` 3.6.7, `ws`, `selfsigned`, `bonjour-service`, `qrcode`, `eventsource-parser`, `zod` |

### 1.2 Architecture (README "How it works")

```
Phone (Android app / iOS Home Screen app / Chrome)
   │  LAN HTTPS (private CA)      │  remote HTTPS (public cert)
   ▼                               ▼
LAN gateway ──────► Mobile Gateway Core ◄────── remote gateway
                        │ loopback reverse proxy (as a local DSH operator)
                        ▼
                 stock DSH Web + Host (127.0.0.1:3080)
```

The plugin has three layers:

- **Host:** discovery, pairing, HTTPS, the loopback proxy and extension registration.
- **Client:** the mobile layout and an extension SDK.
- **Android app:** a narrow native bridge.

The gateway rewrites DSH's `index.html` on each request: a boot batch, preload replacement, and the PWA manifest and icon
links. It does not modify DSH's installed files. Writes through the gateway need a paired session, an exact `Origin` and
CSRF. Third-party plugin WebSockets are blocked until approved for an exact path.

### 1.3 Android app — a native Kotlin WebView shell (not Capacitor or Cordova)

`apps/mobile/android`, `applicationId io.github.sayach.dshmobile`, minSdk 29 (Android 10), targetSdk 36, AGP 9.4.1 /
Gradle 9.8.2, AndroidX WebKit 1.18. There are about 75 Kotlin files in one module and no JS framework.

- **What it wraps.** "It opens the plugin's authenticated HTTPS page rather than bundling another DSH frontend." Every
  UI change ships with the plugin, so "a plugin update usually does not require reinstalling the app".
- **Native screens.**
  - A paired-computer list: LAN and remote records, reachability polling, rename, reorder and delete.
  - A QR scanner (`ScanActivity`).
  - LAN discovery (`NsdDiscovery`, `LanDiscovery`).
  - Settings: language, theme, icon aliases, picture-in-picture, automatic same-computer switching.
  - An in-app updater that downloads the matching APK, verifies it and hands it to the system installer.
- **Pairing and trust.**
  - A pairing key (`dsh1.`/`dsh2.`) or link pins the gateway's private CA (`PinnedTls`, `PinnedWebViewSslPolicy`).
  - A device credential is stored with Android Keystore (`DeviceCredentialStore`) and sent only to its exact origin.
  - `NativeAuthClient` and `NativeSessionCookieInstaller` exchange the credential for a session cookie and inject it
    into the WebView. `auth.renew` renews it.
- **Bridge.** It uses `androidx.webkit` WebMessage with an exact top-level origin and main-frame checks. It **never**
  uses `addJavascriptInterface` (a comment in `NativeBridge.kt` says so). Capabilities:
  - `auth.renew`, `camera.capture`, `clipboard.read/write`, `files.pick`, `files.save.*`, `files.share.*`;
  - `notification.notify`, `notification.settings`, `notification.background.get/set`, `device.revoked`.
  - The page shows app-only actions only when the bridge advertises them.
- **Two APK variants with one signer.** The "full" APK adds the iroh JNI libraries; the "compatibility" APK has no
  native libraries. Distribution is GitHub Releases only: no Play Store, and a `store/android` folder holds listing
  material.
- **Other details.**
  - It caches revision-addressed boot assets on the device after SHA-256 checks (`BootAssetCache`).
  - It recovers from renderer crashes and handles downloads (`SameOriginDownloader`).
  - Crash reports go to Sentry with identifiers stripped.
- **Manifest permissions:** `INTERNET`, `CAMERA`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE(_DATA_SYNC)`,
  `REQUEST_INSTALL_PACKAGES`, `NEARBY_WIFI_DEVICES`. Cleartext traffic is off and backup is off.

### 1.4 iOS — a Home Screen web app, with no native app

From `README.en.md` "iPhone and iPad: Home Screen web app (PWA)":

1. Pair in **Safari** using the dedicated Mobile Access link. This is not the computer's ordinary DSH page, and
   `dsh1.`/`dsh2.` keys don't work in a browser.
2. Share → **Add to Home Screen** → "Open as Web App" → launch from the icon.
3. If the installed app shows a *Pairing code* form, Safari's code has already been used up (pairing codes work once).
   Copy only the 43-character `token=` value of a **fresh** link into the installed app.

The gateway serves `/mobile-access/push/manifest.webmanifest`
(`{id:'/', start_url:'/', scope:'/', display:'standalone', icons 180/192/512}`) and **replaces** DSH's own manifest and
`apple-touch-icon` links in the dedicated mobile document (`src/gateway.ts` `replaceDedicatedMobilePushLinks`). This is
how the home-screen icon becomes theirs rather than DSH's; the P0 kit's `tapIndex` variant tests the same idea. A stable
trusted HTTPS origin is "preferred for a lasting Home Screen installation". A changed hostname loses pairing and push
consent.

### 1.5 Connecting to DSH

| Channel | How |
|---|---|
| LAN | Default listener 3443; the plugin generates a private CA. The app pins it; a browser shows a warning once. The admin API accepts loopback only by default (`adminAllowedCidrs` to widen) |
| Remote | **The phone needs no tunnel client.** The plugin manages Tailscale Funnel, cpolar, cloudflared quick or named tunnels, self-hosted FRP (deploys to a VPS over SSH) or managed Caddy. Or the owner brings their own reverse proxy: the plugin exposes a private HTTP backend on 3444 for it |
| iroh (experimental) | Rust sidecar on the host; full APK only; mobile browsers cannot use it |
| Pairing | QR, link or key with a one-time code and expiry; persistent device trust renews on the same origin; the computer can revoke a device |

The maintainer's note: a **cloudflared named tunnel** was "the most stable of the channels used long-term".
**Fishball's `fb.areel.org` is a named Cloudflare tunnel, so we already have the recommended path.**

### 1.6 Notifications (docs `WEB_PUSH.en.md`, `ANDROID_CHROME_WEB_PUSH.md`; `src/mobile-push/*`; `assets/mobile-push/sw.js`)

**Web Push (iOS/iPadOS 18.4+ Home Screen apps; Android stable Chrome tab, still a "candidate").**

- **Sender.**
  - The `web-push` library on the user's computer generates **one persistent VAPID key pair per installation**
    (`sender.ts`). `registry.ts` checks the keys and fingerprints them.
  - The payload is aes128gcm-encrypted. Endpoints are allow-listed: Apple's HTTPS endpoints, and exactly
    `fcm.googleapis.com` `/fcm/send/<t>` or `/wp/<t>`.
  - DNS answers must be public; redirects are refused.
  - No Apple Developer account, Firebase project or SaaS is needed. The host needs outbound HTTPS to Apple and FCM.
- **iOS uses Declarative Web Push.** The page subscribes with `window.pushManager`, so no service worker is registered
  at all. The payload is the declarative JSON document (`{"web_push": 8030, "notification": {title, body, lang, tag,
  navigate}}`). This is why iOS 18.4 is the minimum rather than 16.4.
- **Android Chrome uses a notification-only service worker** at its own path, `/mobile-access/push/worker/sw.js`, with
  scope `/mobile-access/push/worker/`.
  - It handles `push` and `notificationclick` only: no `fetch` handler, no caches, no `clients.claim()`. It doesn't
    control the app pages.
  - The flow is **Prepare** (register the worker, no prompt) → **Enable** (subscribe on a fresh user tap).
  - The worker renders the same declarative document with `showNotification`. Malformed data shows a generic
    notification.
  - A root-scoped PWA worker was considered and rejected because it would conflict with DSH's own workers.
- **Consent and permission.**
  - Nothing is ever prompted or subscribed automatically on load, reconnect or restart.
  - Settings → General → Web push notifications → Enable, then pick from six categories: `question`, `plan`,
    `approval`, `response`, `goal`, `failure`.
  - "Send test" is limited to once a minute with a 60-second TTL.
  - Disable stops host sends but keeps the browser subscription, so it can be reused.
  - Logout disables push. Revoking a device purges its registrations.
  - A Chrome 404/410 leads to an explicit **Repair** flow.
- **Privacy.**
  - Lock-screen text is generic and localized in eight languages. It contains no conversation content.
  - Taps go to `/` or `/?mobile-push=<opaque ref>`. The gateway resolves the reference only after authentication and
    then opens the session through DSH's normal UI action. A tap never answers or approves anything.
- **Limits.**
  - 4 registrations per device; 256 registrations and 256 pending deliveries per scope; 4 concurrent sends.
  - Attention events expire after 5 minutes; outcomes after 30 minutes.
  - 3 attempts with a 10-second budget each, retrying after 1 s and then 5 s.
  - Delivery is not exactly once.
- **Plugin API (since 0.8.6).** A trusted host plugin depends on the `mobilePush` Cordis service:

  ```ts
  await ctx.mobilePush.notify({ sessionId, title, body, category: 'response' })
  ```

  - Titles are limited to 80 characters and bodies to 200.
  - The host still checks that the session exists, pairing, each device's category preference and expiry.
  - The result reports how many deliveries were queued.
- **Verification.** iOS was tested on the contributor's own iPhone 17 Pro Max (iOS 27.0.1). Delivery on physical
  Android Chrome is **unverified**.

**Android app (native).**

- Notifications come from DSH page events through the `notification.notify` bridge and an app channel with redacted
  text.
- An **opt-in foreground service** (`BackgroundNotificationService`, type `dataSync`) keeps an SSE connection to the
  gateway's background-only route `/mobile-access/background-events`. It uses the paired credential and shows a
  persistent notification.
  - It is subject to Android's foreground-service limits and to OEM battery policy.
  - It doesn't replay events missed while disconnected.
  - It refuses iroh pairings.
- Taps carry a bounded same-origin `dsh-session` route.
- The page stays silent only while the app reports `enabled && connected && canPost`, so exactly one surface notifies.

**There is no FCM in the Android app.** The Web Push lane is documented as not working in the app's WebView.

### 1.7 Toolchain

- **Plugin:** TypeScript, tsdown, vitest. Published to npm.
- **Android:** Gradle Kotlin DSL. Release signing comes from `DSH_ANDROID_KEYSTORE_*` environment variables in CI. The
  iroh JNI is built by `scripts/build-android-transport.mjs` with an NDK. APKs are published to GitHub Releases, with
  an `apps/mobile/release.json` descriptor that the in-app "Check for updates" reads.
- **iOS:** none. **Windows:** .NET WebView2 with an installer and a portable zip.

---

## 2. Other implementations

### 2.1 Family A — plugin gateway + PWA + Web Push (no store app)

| Project | Packaging | Connection | Notifications |
|---|---|---|---|
| **dsh-mobile-push-notify** (npm 0.2.0, MIT, author 233fxr) | One npm package that adds three Cordis rows: `task-notify` (desktop OS notification), `task-notify-gateway` (a separate gateway process on :3188), `task-notify-push` | The gateway reverse-proxies DSH Web from loopback; QR pairing with a one-time token (10 minutes, optional PIN); per-device cookie; optional automatic cloudflared quick tunnel or `PUBLIC_BASE_URL` | `web-push` with VAPID and aes128gcm. Listens to `session/event` `turn/end` (completed, error, aborted) and `goal/change` complete; skips child sessions; 3 s debounce. A "🔔 Enable task notifications" button is injected into the page. iOS 16.4+ needs the home-screen PWA and HTTPS. Also Bark/webhook. Its README names `dsh-pocket`, `@linxin666/dsh-remote-web-ui` and `dsh-zen-remote` as the mainstream "remote web shell + QR + tunnel + PWA/Web Push" pattern |
| **dsh-zen-remote** (KyoMio) | Plugin with peer, host and client roles; `pwa/` folder; `gateway-server` | E2E-encrypted mesh (UDP hole-punch + relay), or Caddy / tunnel / proxy / LAN; gateway on :3088 | Phone PWA + Web Push (`web-push`, service worker) |
| **dsh-mobile-maxxing** (kuraneko1) | Plugin bundle: installable PWA with an offline app shell, safe-area and keyboard layouts | Plain DSH Web over HTTPS (or localhost) | In-app banners while visible, Web Push when closed; per-device subscriptions; HTTPS-only, DNS-validated, no redirects |
| **dsh-pocket** (shaobeichen) | Plugin: scan a QR code to mirror DSH Web on the phone, with WebSocket pass-through and heartbeat | Pairing + tunnel | PWA/Web Push (from its README and the push-notify README) |
| Others found by name | `dsh-porthole`, `mskproger/dsh-web-push`, `GUIDchen/dsh-iphone-mobile`, `dsh-webhook-notify`, `dsbot`, `guoyihub/deepseek-harness-mobile` | Same pattern | Web Push for approvals, task completion or both |

### 2.2 Family B — a native shell around the DSH Web page

| Project | Shell technology | What it loads | Background notifications |
|---|---|---|---|
| **dsh-mobile Android** (§1.3) | Hand-written Kotlin + AndroidX WebKit | The gateway's authenticated page | Native bridge + foreground-service SSE |
| **DSH Bridge** — `dsh-tauri/dsh-bridge-mobile`, companion to *DeepSeek Harness Desktop* (Tauri) | **Expo (CNG) + React Native + `react-native-webview`**, Expo Router, HeroUI Native; `com.dshtauri.dshbridge`; built by Android APK CI | Scans the LAN `/24` or a QR code for `http(s)://…?token=`; full-screen WebView with a gesture drawer | **`expo-notifications` local notifications**: the page's `Notification` / `dsh://native-notification` is adapted to native notifications. No remote push, so nothing arrives once the app is suspended. Desktop releases also ship `Deepseek.Harness.Android_*.apk`, `Deepseek.Harness.iOS_*_unsigned.ipa` and a TestFlight beta; the desktop docs say the phone "does not run the core" |
| **dsh-mobile-shell** (citrusli2026) | **Capacitor 8** for Android and iOS (WKWebView), plus `dsh-remote`, a zero-dependency Node token-guard reverse proxy | A pairing launcher, then the frontend the host serves ("app and host versions never diverge") | **None yet.** The roadmap lists push as a later, high-cost item. CI builds Android, iOS and a web artifact from a `v<version>` tag |
| **dsh-tether** (zexadev) | **Tauri 2 mobile** (`app/src-tauri`, `@tauri-apps/cli` 2.11) + a Rust iroh core; signed arm64 APK, unsigned iOS IPA (beta) | The DSH Web interface over an iroh P2P connection to a host sidecar (relay fallback carries ciphertext only); Android can also run DSH locally | A system notification when an approval is waiting while the app is alive; a foreground service keeps it up. No APNs or FCM |
| **DSHBox** remote mode (wsk-build) | Kotlin Android app with two renderers: system WebView or bundled GeckoView 158 | Pairs with dsh-mobile, dsh-pocket, dsh-full-remote, dsh-remote-web-gateway and others through a loopback proxy on the phone | Foreground service |
| Smaller ones | `qgx1992/dsh-mobile` (Capacitor iOS), `deimerjr/dsh-mobile` (Capacitor + Tailscale), `daetz-coder/DSH-Mobile`, `frankfurtlin/dsh-mobile` (WebView, superseded by dsh-pocket) | Same | Mostly none |

### 2.3 Family C — native client UI over a plugin API (mostly with a relay)

| Project | Stack | Connection | Notifications |
|---|---|---|---|
| **Rowel** (0x5446) — on the **App Store** | Native iOS (Swift, XcodeGen) + "Bridle" companion and DSH plugin on the Mac + relay (Cloudflare Worker) | WSS through a relay that sees only ciphertext; Noise_IK end-to-end encryption; QR pairing | **APNs**. The app sends its device token to Bridle through the tunnel. Bridle asks the relay to "wake" the phone. The relay signs an ES256 JWT with **the project's APNs key** and sends a **fixed sentence plus the machine name**. Their reasoning: putting the APNs key on every user's machine would let any user push to all users |
| **DeepPilot** (Mars-Sea/dsh-deeppilot) — TestFlight | Native iPhone app + host plugin | LAN TLS with a pinned host certificate, or embedded Tailscale Funnel; P-256 device key in the Secure Enclave | Live notifications while connected; optional **APNs while offline**, either *direct* (the user supplies their own APNs credentials) or through a *relay* (only the token and environment are sent). Also WidgetKit pushes |
| **DSHM** (jayantTang/DSH_Mobile) — TestFlight | Native Swift iOS + `dsh-plugin-mobile-link` + Go relay | WSS through a public relay with open enrollment | APNs through the relay, which holds the tokens; local audio keep-alive in the foreground |
| **AI-HUB** (WNLUO/dsh-mobile-plugin) — App Store, TestFlight, APK | Native iOS/Android app (its own UI with a `/api/mobile/v1` API; React parts) + plugin + `dsh-mobile-server` relay (Rust) | Tries several routes: relay v2 tunnel, LAN on :51887, IPv6, TCP or P2P | "iOS offline push is handled by the directory (the Apple key is configured only on the directory host)" |
| **DSH Remote** (201222-L/dsh-mobile-remote) | **Flutter** Android app + plugin (no iOS: no Apple account) | LAN, or the owner's own Tailscale, FRP or Pgyer | Local `flutter_local_notifications` while connected; **push bridge via ntfy, Bark or ServerChan**, configured per user |
| **DSH Mobile** (mrbeandev/dsh-app) | **Expo / React Native** native UI | Stock DSH Web API + the launch token; no server plugin | `expo-notifications` (local) |
| Others | Clarklevis1995 (Kotlin, WebSocket gateway plugin), pavel-logachev (Kotlin/Compose), solla-h, T1gerD/open-whale, monster-echo, KevinZjYang (Expo), april-jk (Flutter + outbound relay), DSH-Mizar (Swift) | — | — |

### 2.4 Family D — DSH running on the phone (out of scope, listed for completeness)

- **DSHBox** (wsk-build): Android with PRoot Debian; Node and DSH layers fetched at first run; WebView or GeckoView.
- **DeepSeek Harness for Android** (dphmoblie): a Capacitor + React management UI, a Kotlin runtime layer and an Ubuntu
  24.04 PRoot rootfs inside the APK, running `dsh web` on `127.0.0.1` with a per-launch token.
- **dsh-Go** (Flutter, about 40k stars).
- **kelai141/dsh-mobile-apk** (Termux snapshot).
- On iOS: fish-pocket, everettjf/dsh-ios, liulingfei-1/deepseek-harness-ios.

---

## 3. Cross-cutting observations

1. **Install paths by platform.**
   - Android: a GitHub-Releases APK is the norm (dsh-mobile, DSHBox, dsh-tether, DSH Bridge, AI-HUB). Play Store
     listings are rare.
   - iOS has three paths: Safari Home Screen web app (dsh-mobile, push-notify, zen-remote, maxxing), TestFlight or the
     App Store (Rowel, DeepPilot, DSHM, AI-HUB, dsh-tauri), or an unsigned IPA the user signs themselves (dsh-tether,
     dsh-tauri).
   - Every native iOS app distributed beyond the owner needs an Apple Developer Program account.
2. **Who holds the push credential decides the architecture.**

   | Channel | Who holds the key | Needs |
   |---|---|---|
   | Web Push (VAPID) | The user's own computer (a per-install key pair) | Only a stable HTTPS origin; iOS needs a Home Screen app on 16.4+ (18.4+ for declarative) |
   | APNs / FCM | The app publisher | Apple Developer or Firebase accounts, plus a relay or "directory" server that the publisher runs |
   | ntfy / Bark / webhook | A third-party app | Per-user setup; an extra app on the phone |
   | Foreground service + SSE/WS (Android only) | Nobody | A persistent notification; killed by OEM battery policy; no iOS equivalent |

3. **"The page is the product."** Families A and B avoid version skew by loading the UI the host serves. dsh-mobile goes
   further: the native app only adds pairing, TLS pinning, files, clipboard and notifications through a small,
   origin-checked bridge.
4. **Manifest and icon ownership.** DSH ships its own `manifest.webmanifest` ("DeepSeek Harness"). dsh-mobile replaces
   the manifest and `apple-touch-icon` links in the HTML it serves. Otherwise the home-screen app is named and drawn as
   DSH.
5. **Cookie hand-off on iOS.** A Home Screen web app has storage separate from Safari. dsh-mobile's recovery is a
   one-time pairing code typed into the installed app. This matches the P0 spike S2 question: does `?token=` sign-in in
   Safari carry over to the Home Screen app?
6. **Privacy defaults are the same everywhere:** generic lock-screen text, opaque tap references, taps never
   answer or approve anything, consent only on a user gesture.

---

## 4. Comparison

| | dsh-mobile | push-notify / zen / maxxing | DSH Bridge (Expo) | dsh-mobile-shell (Capacitor) | dsh-tether (Tauri) | Rowel / DeepPilot / DSHM (native + APNs) |
|---|---|---|---|---|---|---|
| Android packaging | Kotlin WebView APK + Chrome PWA | Chrome PWA | RN WebView APK | Capacitor APK | Tauri APK | Native (AI-HUB) |
| iOS packaging | Safari Home Screen web app | Safari Home Screen web app | IPA / TestFlight (dsh-tauri) | Capacitor WKWebView | Unsigned IPA | App Store / TestFlight |
| UI | DSH Web + mobile layout | DSH Web | DSH Web | DSH Web | DSH Web | Own native UI |
| Connection | Own HTTPS gateway; LAN CA pin; tunnels; iroh | Own gateway + quick tunnel | LAN scan / QR `?token=` | Token-guard proxy | iroh P2P | Relay (E2E) / LAN / Funnel |
| Closed-app notifications | iOS + Chrome Web Push; Android foreground service | Web Push | No (local only) | No | Foreground service (Android) | APNs through a project relay |
| Accounts needed | None | None | Apple for TestFlight | Apple for iOS | None (unsigned) | Apple Developer + a running relay |
| Plugin API for others | `ctx.mobilePush.notify` | — | — | — | — | — |

---

## 5. Recommendations for the Fishball phone app

Context: the app uses fishball-side packages only and is standalone. Fishball is reached at `https://fb.areel.org`
(Cloudflare named tunnel → nginx → follower → hosted child, DESIGN §37/§38). Sign-in is `?token=`, which sets a
partitioned cookie.

1. **Shell, phase 1: a PWA (family A), not a native wrapper.**
   - We already have what dsh-mobile builds most of its code for: a stable, publicly trusted HTTPS origin. We don't need
     the LAN CA, the tunnel managers or iroh.
   - Serve our own manifest and icons from routes outside `/api`, and replace DSH's `manifest`/`apple-touch-icon`
     links in the index (index-inject), as dsh-mobile does. The P0 S1 probe already shows the edge passes
     `/manifest.webmanifest` and the icons.
2. **Notifications: Web Push with VAPID, sent by the Fishball child, following dsh-mobile's design.**
   - **One VAPID key pair per Fishball instance**, stored privately. Treat loss as "repair required"; never silently
     rotate the keys.
   - **iOS: Declarative Web Push** through `window.pushManager` (18.4+), with no service worker. Decide (an owner
     question) whether 16.4–18.3 also matter. If they do, add a classic service worker on iOS too.
   - **Android Chrome: a notification-only service worker at its own non-root path and scope.** No `fetch` handler and
     no caches, so it can't conflict with DSH's page or caching. Use Prepare → Enable on a fresh user tap.
   - **One payload format for both:** the declarative `{web_push: 8030, notification:{title, body, lang, tag,
     navigate}}` document, rendered by the service worker on Chrome.
   - Allow-list the push endpoints (Apple, FCM), refuse redirects, bound retries and TTLs, and retire endpoints that
     return 404/410.
   - Lock-screen text is generic by default. Taps go to `/?<param>=<opaque ref>`, resolved after sign-in, and never
     answer a card.
   - Categories map to the design's `decision` / `done` / `reminder`. dsh-mobile's six categories show how far to split
     them.
   - Sender: the P0 kit's zero-dependency `webpush.mjs` already passes the RFC 8291 test vector. Using the `web-push`
     package (as dsh-mobile and push-notify do) is the alternative. Choosing between them is a dependency decision.
3. **Do not depend on the `dsh-mobile` plugin or its `ctx.mobilePush` service.**
   - It pushes to devices paired with *its* gateway origin, not `fb.areel.org`.
   - It requires the dsh-mobile gateway in front of DSH.
   - It would break the "fishball-side packages only" rule.
   - Copy the shape of its API for an internal Fishball notification-bus contract:
     `notify({target, category, title, body})` → queued count.
4. **Sign-in on iOS.** Keep the P0 S2 plan. If Safari's cookie isn't copied into the Home Screen app, add an in-app
   one-time sign-in form, as dsh-mobile does. Never put a reusable token in `start_url`.
5. **Native shell, phase 2, optional.** Only if the owner wants an APK, an App Store entry or features the web can't do
   (share sheet, files, PiP).
   - **Capacitor** (dsh-mobile-shell) or a **hand-written Kotlin WebView** (dsh-mobile) that loads `https://fb.areel.org`
     itself. Reuse the signing key and update channel of `org.areel.fishball` only if the owner decides so (design D2).
   - **Web Push will not work inside the shell.** Choose one:
     - FCM/APNs: needs a Firebase project and an Apple Developer account. The sender lives in the Fishball child, which
       is a single owner, so there is no shared-key problem: the owner's own keys can sit on the owner's machine.
     - **Android only:** a dsh-mobile-style foreground service holding the existing listen stream.
     - Keep the PWA for notifications and use the shell only as a launcher.
   - Expo/React Native (DSH Bridge) or Tauri mobile (dsh-tether) are heavier choices for a single WebView.
6. **Things to expect in practice.** dsh-mobile still lists physical Android Chrome delivery as *unverified*, and
   iOS was tested on one contributor's device. Plan our own device checks (the P0 phone run) before we claim
   "works on iOS/Android".

---

## 6. Sources

- dsh-mobile:
  - [repo](https://github.com/saya-ch/dsh-mobile)
  - `README.en.md` (What it does, Quick start, Connection guide, How it works, Security)
  - `apps/mobile/README.md`
  - [docs/WEB_PUSH.en.md](https://github.com/saya-ch/dsh-mobile/blob/main/docs/WEB_PUSH.en.md)
  - `docs/ANDROID_CHROME_WEB_PUSH.md`
  - `assets/mobile-push/sw.js`
  - `src/mobile-push/{assets,payload,sender,registry,service}.ts`
  - `src/gateway.ts`
  - `apps/mobile/android/app/{build.gradle.kts, src/main/AndroidManifest.xml, …/NativeBridge.kt, …/BackgroundNotificationService.kt}`
  - [PR #501 Chrome Web Push](https://github.com/saya-ch/dsh-mobile/pull/501)
  - npm registry `dsh-mobile`
- dsh-mobile-push-notify:
  - npm registry tarball 0.2.0 (`README.md`, `cordis.patch.yml`)
  - [DSH Hub page](https://dshhub.org/zh-CN/plugins/233fxr-collab/dsh-mobile-push-notify/)
- DeepSeek Harness Desktop (Tauri):
  - [mobile remote access](https://dshtauri.mintlify.site/en/guides/mobile-remote-access)
  - [installation](https://dshtauri.mintlify.site/en/installation)
  - [release v0.24.2](https://github.com/dsh-tauri/deepseek-harness-desktop/releases/tag/v0.24.2)
  - [dsh-bridge-mobile](https://github.com/dsh-tauri/dsh-bridge-mobile)
- Families A, B and C:
  - [dsh-mobile-shell](https://github.com/citrusli2026/dsh-mobile-shell)
  - [dsh-tether](https://github.com/zexadev/dsh-tether)
  - [DSHBox](https://github.com/wsk-build/dshbox)
  - [deepseek-harness-android](https://github.com/dphmoblie/deepseek-harness-android)
  - [Rowel](https://github.com/0x5446/rowel) (`SECURITY.md`, `docs/architecture.md`)
  - [dsh-deeppilot](https://github.com/Mars-Sea/dsh-deeppilot) (`README.md`, `PRIVACY.md`)
  - [DSH_Mobile / DSHM](https://github.com/jayantTang/DSH_Mobile)
  - [AI-HUB](https://github.com/WNLUO/dsh-mobile-plugin)
  - [DSH Remote](https://github.com/201222-L/dsh-mobile-remote)
  - [dsh-app](https://github.com/mrbeandev/dsh-app)
  - [dsh-zen-remote](https://github.com/KyoMio/dsh-zen-remote)
  - [dsh-mobile-maxxing](https://github.com/kuraneko1/dsh-mobile-maxxing)
  - [dsh-pocket listing](https://www.dshplugin.store/plugin/shaobeichen/dsh-pocket)
- The project list came from GitHub repository search (queries: "dsh mobile", "deepseek harness ios", "dsh pwa push",
  "deepseek-harness capacitor", "dsh expo react-native", "dsh flutter").
- Platform: [Apple — Web Push for web apps](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers),
  [WebKit — Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/).

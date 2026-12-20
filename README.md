# Duet FM

Duet FM lets friends listen to music together in a room. Share the invite link, then use either device to pause or change songs when everyone has playback controls.

[Open the web player](https://duet-fm.pages.dev/) · [Download Android 3.2.8](https://github.com/Ayush-0311/duet-fm/releases/download/v3.2.8/DuetFM-3.2.8.apk)

The APK requires Android 8 or later. Anyone can download it without a GitHub account. Install over 3.2.7 to share Cloudflare links. Use Copy link or the QR code privately for encrypted chat. The WhatsApp button shares a music-only link. Some tracks require the Android app.

## Source

- `duet-fm-lab/` contains the Android player, bundled WebView interface, audio assets and tests.
- `duet-fm-private/` contains the web player, Cloudflare Pages adapter, room API, database migrations and local Node server.

Keep these folders side by side for the room tests. The installed Android app uses the hosted room API configured in `Music.java`. Starting a local web server leaves that endpoint unchanged.

## Cloudflare Pages

The web player and Android share links under `https://duet-fm.pages.dev/`. Pages serves the player and audio assets. Its two API routes forward to the existing Duet FM backend so older installations can join the same rooms. Keep that service running.

In a clean checkout, run `node scripts/build-pages.mjs` from `duet-fm-private/`. Only `dist/pages` is the upload directory for Pages. The build includes the range-playback audio parts, routing rules and Worker.

## Run the web player locally

Use Node.js 22.13 or later. From the repository root, run

```sh
cd duet-fm-private
node server.mjs
```

Open [the local player](http://127.0.0.1:4173/). The local server uses an in-memory room database by default. External catalogues depend on provider availability.

## Run tests and build Android

Use JDK 21, Android SDK 36 and Gradle 8.14.3. Set `ANDROID_HOME` to the SDK location. From the repository root, run

```sh
cd duet-fm-lab
node queue-test.mjs
node features-test.mjs
node room-start-test.mjs
gradle testDebugUnitTest assembleRelease
```

The release build produces an unsigned APK. Keep the original signing key and password outside Git. They are required to sign future updates over the existing installation.

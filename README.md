# Duet FM

Duet FM lets friends listen to music together in a room. Share the invite link, then use either device to pause or change songs when everyone has playback controls.

[Open the web player](https://duet-fm.pages.dev/) · [Download Android 3.2.10](https://github.com/Ayush-0311/duet-fm/releases/download/v3.2.10/DuetFM-3.2.10.apk)

The APK requires Android 8 or later. Anyone can download it without a GitHub account. Share [the latest Android download](https://duet-fm.pages.dev/download) with friends. Versions 3.2.9 and 3.2.10 use the same room service. For 3.2.8 or earlier, update and create a fresh room. Use Copy link or the QR code privately for encrypted chat. The WhatsApp button shares a music-only link. Some tracks require the Android app.

## Source

- `duet-fm-lab/` contains the Android player, bundled WebView interface, audio assets and tests.
- `duet-fm-private/` contains the web player, Cloudflare Pages adapter, room API, database migrations and local Node server.

Keep these folders side by side for the room tests. The installed Android app uses the hosted room API configured in `Music.java`. Starting a local web server leaves that endpoint unchanged.

## Cloudflare Pages and D1

Pages serves the player and audio assets. The Pages Worker handles search and rooms directly. D1 holds temporary room state, including encrypted chat. Ending a room or having the last member leave removes the active row. Rooms expire after three minutes without activity. The room API and a scheduled Worker clean up expired rows. [D1 backups](https://developers.cloudflare.com/d1/reference/time-travel/) can retain older data for seven days on Free.

For your own deployment, use Node.js 22.13 or later and a Cloudflare account. Create a Pages project and a D1 database named duet-fm-rooms. Set DUET_D1_ID in the build environment to the database UUID. Change the project names in scripts/build-pages.mjs and the public origin in both clients if you use another domain. From the repository root, run

```sh
cd duet-fm-private
npm ci
node scripts/build-pages.mjs
npx wrangler d1 execute duet-fm-rooms --config dist/duet-cloudflare/wrangler.jsonc --remote --file cloudflare/rooms.sql
cd dist/duet-cloudflare
npx wrangler pages deploy site --project-name duet-fm --branch main
npx wrangler deploy --config cleanup.jsonc
```

Upload only the generated site folder to Pages. Keep the sibling config files outside the public directory. The second Worker runs every five minutes and needs Workers initialized on the account. Configure JAMENDO_CLIENT_ID and optionally YOUTUBE_API_KEY as Pages secrets before deploying. Omitting the YouTube key disables extra web results. Search and streaming depend on the external providers. The [Workers](https://developers.cloudflare.com/pages/functions/pricing/) and [D1](https://developers.cloudflare.com/d1/platform/pricing/) free quotas apply.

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

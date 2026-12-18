# Duet FM

Duet FM lets friends listen to music together in a room. Share the invite link, then use either device to pause or change songs when everyone has playback controls.

[Open the web player](https://duet-fm-together.marvelousverbena512.chatgpt.site/) · [Download Android 3.2.7](https://github.com/Ayush-0311/duet-fm/releases/download/v3.2.7/DuetFM-3.2.7.apk)

The APK requires Android 8 or later. GitHub release downloads require access to this private repository. The package is signed with the same certificate as 3.2.6.

## Source

- `duet-fm-lab/` contains the Android player, bundled WebView interface, audio assets and tests.
- `duet-fm-private/` contains the web player, room API, database migrations and local Node server. The initial snapshot matches the published website version 11.

Keep these folders side by side for the room tests. The installed Android app uses the hosted room API configured in `Music.java`. Starting a local web server leaves that endpoint unchanged.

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

# Duet FM 3.2.1 for Android

This build uses the room service at https://duet-fm-together.marvelousverbena512.chatgpt.site. It updates the previous Lab package in place on Android 8 and newer. For coordinated starts everyone in the room should use 3.2.1 or later. An older listener may disable the shared countdown. Rooms on older sites are separate.

## Room updates in 3.2.1

When the host chooses Leave, the remaining listeners can control the music. The room lock stays in place and ownership stays with the host. Leaving during a pending start releases that listener's wait. A queue edit keeps the current song's start time.

The APK connects to the existing public server. The updated server code remains local. With the existing server, the app releases playback controls before leaving and sends queue edits after a scheduled start. Keep both phones online and use Leave in the app. Losing connectivity or force-stopping the app can prevent delivery. On the new local server, room departure updates membership and the playback schedule in one transaction.

## Audio playback

Version 3.2.1 uses AndroidX Media3 ExoPlayer 1.11.1 for online, device and bundled music. The service retains lock-screen controls and manages audio focus. Online playback targets a 24–65 second forward buffer with a 1.8 second initial threshold and a 3.5 second rebuffer threshold. Availability depends on the network and source. Recovery uses a temporary in-memory playhead checkpoint. An explicit seek still moves the playhead. Solo settings changes no longer move a playing track to a stale UI position. Rooms use small speed corrections with pitch preserved. A larger gap after a stall can require a seek.

When a track is already playing, room creation shares the sampled playhead and clock without interrupting the host. In compatible rooms the players prepare the next track or resume from pause, report readiness and use a common start time. A timeout keeps one slow or disconnected device from blocking everyone. The player smooths small drift, including recovery after a Bluetooth switch.

No sound settings are required. The Android app automatically requests the highest JioSaavn quality up to 320 kbps. Some versions of a recording offer less and retries may use a lower bitrate. The playing screen reports source metadata as available. Bluetooth transmission quality and delay vary by phone and headphones.

Leave Bluetooth room sync at zero unless you hear a consistent delay. Raise it in 25 ms steps if your beat sounds late, lower it if early. Reset restores zero. The preference stays on this phone and applies to all its Bluetooth devices in rooms. It does not affect solo or speaker playback. Use a stable connection for dropouts. An offset only adjusts timing.

## Search and room alerts

Search shows song titles and artist names. To review or switch music providers, open Profile & settings. The Android app shows a banner and plays a short two-note chime for new listeners while the app is open. The chime respects notification sound, silent mode and Do Not Disturb. In the background, enable Duet FM notifications and the Room joins channel in Android settings. Android controls background notification sound. The app does not chime for yourself, members already present at entry or repeated updates about the same join.

## Room messages

Join with a private invite link to use chat. With the chat panel closed, new messages from other listeners update a badge and a tappable banner. A 200 ms sound distinguishes a message from a new listener. Tap the banner or the Android notification to open chat and clear the unread count. The Android notification shows only a count. Message text, sender names and room codes stay off the lock screen.

For screen-off alerts, allow Duet FM notifications, enable the Room messages channel with sound, and permit notifications on the lock screen. Sound follows system volume, silent mode and Do Not Disturb. The phone must be online and the listening room must still be active in the playback service. Force-stopping the app ends delivery. The service checks the latest 40 messages supplied by the server, so prolonged outages can leave an incomplete count. Alerts are cleared on leaving the room.

## Listening with friends

1. Start playback, create a room and tap Invite friend.
2. Send the six-character code for shared music controls, or privately send the full invite for encrypted chat. The WhatsApp shortcut shares just the code. The recipient can paste a full invite directly into Join a room. YouTube tracks require both listeners to enable YouTube in Duet FM and have access to that recording.
3. After everyone arrives, the host can lock the room. Choose Host controls only to restrict playback controls.
4. From the chat menu choose Leave to clear your own chat screen. The host can select End room and confirm to delete the active room for everyone. A successful final leave also removes the room.

## Privacy and limits

Settings → Privacy & data lets you opt in to history for this session. History starts off each time. Names, photos, likes and playlists are session-only. Rooms use temporary guest names. Preferences for audio, theme and music sources may remain. The device reset removes local Duet data, including prior local library and backup keys. This action does not remove backups on old sites. The new cloud library endpoint is disabled.

Encrypted chat uses a random 256-bit room key shared by invite fragment. Only share that link with trusted participants. Keep it out of public posts and screenshots. The server stores encrypted messages and temporary playback and membership information. Active room deletion covers the app database. Inactive rooms expire after three minutes. The hosted server checks on access and sweeps during traffic. Old sites, participant copies, clipboard history and infrastructure backups are outside this deletion.

The six offline originals are FLAC. Internet music availability and quality depend on each provider. Search, song and artwork requests reach the relevant services. YouTube playback uses NewPipeExtractor directly on the phone. JioSaavn uses an unofficial API. Both sources can be disabled. Online synced lyrics use LRCLIB. Use content and services only where permitted.

## Build and tests

Use JDK 21, Android SDK 36 and Gradle 8.14.3. Set ANDROID_HOME to the installed SDK. Run `gradle labDeps testDebugUnitTest lintDebug assembleRelease`. The unsigned APK appears under build/outputs/apk/release. This bundle omits signing material.

Run `node audio-ui.cjs` with Playwright and CHROME for the offline mobile WebView layout and settings checks. Run `node features-test.mjs` for local feature checks. Install Playwright and set CHROME to a Chrome executable. Set DUET_URL to the local web service origin. Run `node privacy-smoke.cjs`, `node privacy-settings.cjs` and `node timing-smoke.cjs` to test temporary browser rooms. The Android simulation uses the bundled UI and a simulated player bridge. The tests create temporary rooms and some test messages. Inspect test results before making claims about actual speaker or lock-screen behavior.

To generate fresh search samples for room-smoke.cjs on Windows after labDeps, run

```powershell
javac -encoding UTF-8 -proc:none -cp "build/labDeps/*" -d build/probe src/fm/duet/player/LabSource.java Probe.java
java "-Dlab.fixture=true" -cp "build/probe;build/labDeps/*" fm.duet.player.Probe "Pal Pal Afusic" "Pasoori"
node room-smoke.cjs
```

Set SLOW_JOIN=1 to delay guest registration by 1.8 seconds during privacy-settings.cjs. This exercises immediate chat and leave while the registration request is in flight.

The Android tests include real Media3 with bundled FLAC, service play/pause and track changes, and a loopback FLAC server that returns HTTP 503 on the first request. Further timing, route changes, background events and stalls use a simulated decoder. Browser room checks use simulated phone clients. These checks cannot establish actual Bluetooth audio quality, OEM battery management or physical lock-screen behavior.

The release used Android signature schemes v2 and v3 and matched the 3.2.0 signing certificate. APK SHA-256 is D57A5687AEF8942113239DB67D31FC21784CBB3CFA4056A25C09D58D0929787A.

## Third-party components

[NewPipeExtractor v0.27.1](https://github.com/TeamNewPipe/NewPipeExtractor/tree/v0.27.1) is a GPL-3.0 library. Its license is included in LICENSE-NewPipe.txt. Gradle fetches this and other dependencies listed in build.gradle. The QR generator retains its upstream notice in assets/ui/qr.js. This private test package does not grant rights to third-party music, artwork or distribution. Before sharing or publishing builds, review the applicable licenses, including corresponding source obligations, and provider terms.

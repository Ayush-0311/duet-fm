# Duet FM

Start locally with Node 22.13 or newer using `node server.mjs`. Use `DUET_DB=:memory:` for an isolated demo. Run `node --test scripts/room-test.mjs` before publishing. The hosted build uses Vinext and the DB binding in .openai/hosting.json.

## Room privacy

- Room codes allow music control unless the host restricts it. Lock the room after joining. Guests receive a random session identity and a room nickname.
- The invite fragment carries a random 256-bit AES-GCM key. The client binds each encrypted message to the room and sender ID, using a new 96-bit IV. Invitations are bearer links. Everyone with the secret and room access can read the messages available to them. Invite links, clipboard contents and screenshots need to be protected by participants.
- The active database holds playback metadata, membership, explicitly shared picks and encrypted chat. Host end and last leave remove the room row. Abandoned rooms expire after 180 seconds. Local Node sweeps every five seconds. Hosted requests sweep stale rows on traffic and verify expiry on access. This does not promise physical erasure from provider logs or backups.
- Profile edits, library changes and optional history stay in memory. Preferences may persist. External music providers receive requests. The legacy cloud library API is disabled. There is no import of past rooms, local libraries or backups from other deployments.

"""Render Duet FM's original stereo demo arrangements (NumPy and FFmpeg)."""

from pathlib import Path
import json
import subprocess

import numpy as np


RATE = 44100
TAU = 2 * np.pi
PUBLIC = Path(__file__).resolve().parents[1] / "public"

# Title, genre, tempo, tonic, root movements, chord qualities, lead phrase.
COMPOSITIONS = [
    ("Violet Hour", "Dream Pop", 96, 58, [0, -5, -2, -7], ["M", "M", "m", "m"],
     [7, 9, 12, 14, 12, 7, 4, 2], "#ad86ff"),
    ("Neon Transit", "Synthwave", 112, 54, [0, -5, -2, -7], ["m", "m", "M", "m"],
     [12, 7, 10, 14, 15, 10, 7, 5], "#fb7959"),
    ("Rain on Glass", "Lo-fi Jazz", 84, 60, [0, -3, -5, -7], ["m", "M", "m", "7"],
     [3, 7, 10, 14, 10, 7, 5, 2], "#86c6ad"),
    ("Afterimage", "UK Garage", 128, 59, [0, -4, -2, -7], ["m", "M", "M", "m"],
     [14, 12, 7, 10, 5, 7, 3, 2], "#ed93bc"),
    ("Lunar Tide", "Ambient", 72, 57, [0, -5, -2, -7], ["m", "M", "M", "m"],
     [7, 12, 14, 15, 14, 7, 10, 5], "#81bcd6"),
    ("First Light", "Downtempo", 102, 62, [0, -5, -7, -2], ["M", "M", "m", "m"],
     [4, 7, 9, 14, 12, 9, 7, 2], "#e6b96f"),
]
CHORDS = {"M": [0, 4, 7, 11], "m": [0, 3, 7, 10], "7": [0, 4, 7, 10]}


def axis(duration):
    return np.arange(round(RATE * duration)) / RATE


def pitched(note, duration, voice, style):
    t = axis(duration)
    frequency = 440 * 2 ** ((note - 69) / 12)
    phase = TAU * frequency * t
    env = np.minimum(1, (duration - t) / min(.17, duration * .38))
    if voice == "bass":
        tone = np.sin(phase) + .30 * np.sin(2 * phase) + .13 * np.sin(3 * phase)
        tone += .1 * np.exp(-14 * t) * np.sin(5 * phase)
        attack, decay = .014, .7
    elif voice == "pad":
        tone = .68 * np.sin(phase) + .28 * np.sin(phase * 1.0019) + .19 * np.sin(2 * phase)
        tone *= .84 + .15 * np.sin(TAU * .58 * t)
        attack, decay = (.34 if style == 4 else .096), .52
    elif voice == "keys":
        mod = [1.1, .8, 1.8, 2.3, 1.0, 1.6][style]
        tone = np.sin(phase + mod * np.exp(-6 * t) * np.sin(phase * 2))
        tone += .19 * np.sin(phase * 3.001) * np.exp(-4 * t)
        attack, decay = .009, [2.6, 3.9, 2.8, 5.0, 1.8, 3.3][style]
    else:
        vib = .07 * np.sin(TAU * 4.8 * t) * np.minimum(1, t * 3)
        tone = np.sin(phase + vib + .37 * np.exp(-1.8 * t) * np.sin(2 * phase))
        tone += [.16, .32, .08, .22, .08, .13][style] * np.sin(2 * phase + vib)
        attack, decay = (.065 if style == 4 else .018), 1.65
    env *= np.minimum(1, t / attack) * np.exp(-decay * t)
    return (tone * env).astype(np.float32)


def render(index, composition):
    title, genre, bpm, tonic, roots, qualities, melody, color = composition
    beat = 60 / bpm
    bars = [24, 24, 20, 26, 16, 24][index]
    duration = round(bars * 4 * beat + 1.75)
    mix = np.zeros((RATE * duration, 2), dtype=np.float32)
    rng = np.random.default_rng(2781 + index)

    def add(start, wave, gain, pan=0, delay=False):
        def layer(offset, amplitude, stereo):
            first = round((start + offset) * RATE)
            size = min(len(wave), len(mix) - first)
            if size > 0:
                angle = (stereo + 1) * np.pi / 4
                mix[first:first + size, 0] += wave[:size] * (amplitude * np.cos(angle))
                mix[first:first + size, 1] += wave[:size] * (amplitude * np.sin(angle))
        layer(0, gain, pan)
        if delay:
            layer(.75 * beat, gain * .20, .62)
            layer(1.50 * beat, gain * .105, -.55)
            layer(2.25 * beat, gain * .05, .4)

    t = axis(.52)
    kick = np.sin(TAU * (49 * t + 3.9 * (1 - np.exp(-34 * t)))) * np.exp(-10 * t)
    kick *= np.minimum(1, t / .002)
    t = axis(.24)
    noise = rng.normal(0, .60, len(t))
    snare = (.39 * np.sin(TAU * 178 * t) * np.exp(-24 * t) +
             noise * (np.exp(-24 * t) + .3 * np.exp(-((t - .027) / .013) ** 2)))
    snare *= np.minimum(1, t / .003)
    t = axis(.14)
    hat = np.diff(rng.normal(0, .45, len(t) + 1)) * np.exp(-47 * t) * np.minimum(1, t / .001)
    groove = [.018, 0, .092, .088, .02, .045][index]

    for bar in range(bars):
        start = bar * 4 * beat
        chord_index = (bar // 2) % 4
        root = tonic + roots[chord_index]
        pitches = CHORDS[qualities[chord_index]]
        intensity = min(1, .46 + bar * .18, .4 + (bars - bar) * .15)
        breakdown = bars // 2 <= bar < bars // 2 + 2
        # Soft, sustained chords anchor the opening, break and return.
        for n, step in enumerate(pitches):
            add(start + n * .017, pitched(root + step, 4.18 * beat, "pad", index),
                .093 * intensity, [-.55, -.24, .32, .55][n])

        # Chiming keys give each arrangement its own swing and chord voicing.
        key_steps = [[0, 1.5, 2.5, 3.5], [0, .5, 1, 1.5, 2, 2.5, 3, 3.5],
                     [.5, 1.75, 3], [.5, 1.25, 2.5, 3.25], [0, 2.5],
                     [0, .75, 1.5, 2.5, 3.5]][index]
        for j, step in enumerate(key_steps):
            degree = pitches[(j + bar % 3) % 4]
            onset = start + (step + (groove if step % 1 else 0)) * beat
            add(onset, pitched(root + degree + 12, beat * 1.62, "keys", index),
                (.13 if j == 0 else .105) * intensity, [-.48, .34, -.18, .5][j % 4], True)

        if bar >= 2 and bar < bars - 1:
            bass = [[0, 1.75, 2.5], [0, .75, 1.5, 2, 2.75, 3.5], [0, 2.5, 3.5],
                    [0, 1.5, 2.75, 3.5], [0, 2.75], [0, 1.5, 2.5, 3.75]][index]
            for j, step in enumerate(bass[:1] if breakdown else bass):
                note = root - 12 + (7 if j == len(bass) - 1 and bar % 2 else 0)
                add(start + step * beat, pitched(note, (.92 if j == 0 else .55) * beat, "bass", index),
                    .36 * intensity)
        if 2 <= bar < bars - 1 and not breakdown:
            kicks = [[0, 2, 2.75], [0, 1, 2, 3], [0, 1.75, 2.5],
                     [0, 1.75, 2.5, 3.75], [0, 2.5], [0, 2, 3.5]][index]
            for j, step in enumerate(kicks):
                add(start + step * beat, kick, (.69 if j == 0 else .54) * intensity *
                    (.58 if index == 4 else 1))
            for step in ([3] if index == 4 else [1, 3]):
                add(start + (step + .009) * beat, snare, .25 * intensity, .10)
            for tick in range(4 if index == 4 else 8):
                step = tick * (1 if index == 4 else .5)
                add(start + (step + (groove if tick % 2 else 0)) * beat, hat,
                    (.091 if tick % 2 else .053) * intensity * rng.uniform(.78, 1.12),
                    .17 if tick % 2 else -.25)
            if bar % 8 == 7:
                for j, step in enumerate([3.25, 3.5, 3.75]):
                    add(start + step * beat, snare, (.055 + .04 * j) * intensity, -.15)

        if 3 <= bar < bars - 1 and bar % 4 != 3:
            phrase = [[.5, 1.5, 2.25, 3.5], [0, .75, 2, 3], [.75, 2, 3.25],
                      [.5, 1.75, 2.75, 3.5], [.25, 2.5], [0, 1.5, 2.75]][index]
            for j, step in enumerate(phrase):
                pitch = melody[(j + (bar % 4) * 2) % len(melody)]
                # The B section answers the opening melody in a higher register.
                if bar > bars // 2 + 1 and j == len(phrase) - 1 and bar % 2 == 0:
                    pitch += 12
                length = beat * (1.82 if j == len(phrase) - 1 else .87)
                add(start + step * beat, pitched(root + pitch + 12, length, "lead", index),
                    .20 * intensity, .12, True)

    # A short stereo ambience, gentle bus saturation and a natural final fade.
    dry = mix.copy()
    for ms, gain in [(31, .068), (47, .055), (79, .035), (131, .027)]:
        samples = round(ms * RATE / 1000)
        mix[samples:] += dry[:-samples, ::-1] * gain
    mix = np.tanh(1.3 * mix)
    mix *= .89 / np.abs(mix).max()
    fade = round(beat * 3 * RATE)
    mix[-fade:] *= np.linspace(1, 0, fade)[:, None]
    filename = title.lower().replace(" ", "-") + ".flac"
    path = PUBLIC / "audio" / filename
    path.parent.mkdir(exist_ok=True, parents=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE),
                    "-ac", "2", "-i", "pipe:0", "-c:a", "flac", "-compression_level", "8",
                    "-metadata", f"title={title}", "-metadata", "artist=Duet FM",
                    "-metadata", f"genre={genre}", str(path)],
                   input=np.rint(mix * 32767).astype("<i2").tobytes(), check=True)
    print(f"{title} | {duration}s | {path.stat().st_size:,} bytes", flush=True)
    return dict(id=index, title=title, genre=genre, duration=duration,
                file="/audio/" + filename, color=color)


if __name__ == "__main__":
    tracks = [render(i, track) for i, track in enumerate(COMPOSITIONS)]
    (PUBLIC / "tracks.json").write_text(json.dumps(tracks, indent=2) + "\n", encoding="utf-8")

"""
Reads the built-in guided sessions aloud with Kokoro, an open neural voice, and
writes public/voice/*.mp3 plus src/guided/recordings.json. Run it again after
changing a script in src/guided/library.ts.

    python3 -m venv venv && venv/bin/pip install kokoro-onnx soundfile
    venv/bin/python tools/record.py MODEL_FOLDER [SESSION...]

Naming sessions, such as `scan night`, redoes only those.

MODEL_FOLDER holds model.onnx and voices/*.bin from
https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX. Needs ffmpeg and Node 22.
"""
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import soundfile
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'voice'
# id, name in Settings, Kokoro voice, accent, speed
VOICES = [
    ('heart', 'Heart, warm', 'af_heart', 'en-us', 0.82),
    ('nicole', 'Nicole, almost a whisper', 'af_nicole', 'en-us', 0.95),
    ('michael', 'Michael, low and steady', 'am_michael', 'en-us', 0.84),
]
PAUSE = 0.85  # Seconds between sentences within a line. Reading aloud needs far less.
GAP = 0.4  # Silence between lines in the file, so none runs into the next.
LOUDNESS = -20  # LUFS


def scripts() -> dict[str, list[str]]:
    code = (
        "import('./src/guided/library.ts').then(({GUIDES, parseScript}) => console.log(JSON.stringify("
        'Object.fromEntries(GUIDES.map((g) => [g.id, parseScript(g.text).map((l) => l.text)])))))'
    )
    run = subprocess.run(['node', '--no-warnings', '-e', code], cwd=ROOT, check=True, capture_output=True, text=True)
    return json.loads(run.stdout)


def load(folder: Path) -> Kokoro:
    bundle = Path(tempfile.mkdtemp()) / 'voices.npz'
    np.savez(bundle, **{v[2]: np.fromfile(folder / 'voices' / f'{v[2]}.bin', dtype=np.float32).reshape(-1, 1, 256) for v in VOICES})
    return Kokoro(str(folder / 'model.onnx'), str(bundle))


def quiet_stretches(audio: np.ndarray, rate: int) -> list[tuple[int, int]]:
    """Gaps of at least 60 ms between sounds, as sample ranges."""
    hop = rate // 100
    level = np.array([np.sqrt(np.mean(audio[i : i + hop] ** 2)) for i in range(0, len(audio) - hop, hop)])
    hushed = level < max(0.004, level.max() * 0.03)
    gaps, start = [], None
    for i, h in enumerate([*hushed, False]):
        if h and start is None:
            start = i
        elif not h and start is not None:
            if i - start >= 6 and start > 0:
                gaps.append((start * hop, i * hop))
            start = None
    return gaps


def sentence_gaps(text: str, audio: np.ndarray, rate: int) -> list[tuple[int, int]]:
    """
    Finds the gap after each sentence but the last. A long gap is a good sign,
    but commas get those too, so it also has to come about where that much of
    the text would have been said.
    """
    ends = [m.start() + 1 for m in re.finditer(r'[.?!]\s', text)]
    gaps = [g for g in quiet_stretches(audio, rate) if g[1] < len(audio) - rate // 5]
    silence = np.cumsum([0, *[end - start for start, end in gaps]])
    spoken = len(audio) - silence[-1]
    # best[k][i]: the best score, and its gaps, for the first k sentences using the first i gaps.
    best = [[(0.0, [])] * (len(gaps) + 1)] + [[(-np.inf, [])] * (len(gaps) + 1) for _ in ends]
    for k, end in enumerate(ends, 1):
        for i, (start, stop) in enumerate(gaps, 1):
            off = abs((start - silence[i - 1]) - spoken * end / len(text)) / rate
            before, picked = best[k - 1][i - 1]
            score = before + min(0.6, (stop - start) / rate) - 0.7 * off
            best[k][i] = max(best[k][i - 1], (score, [*picked, gaps[i - 1]]), key=lambda b: b[0])
    if ends and best[-1][-1][0] == -np.inf:
        print(f'  too few pauses found in: {text}')
        return sorted(gaps)
    return best[-1][-1][1]


def trim(audio: np.ndarray, rate: int) -> np.ndarray:
    loud = np.flatnonzero(np.abs(audio) > np.abs(audio).max() * 0.015)
    audio = audio[max(0, loud[0] - rate // 12) : loud[-1] + rate // 6].copy()
    ramp = np.linspace(0, 1, rate // 50)
    audio[: len(ramp)] *= ramp
    audio[-len(ramp) :] *= ramp[::-1]
    return audio


def read(kokoro: Kokoro, text: str, voice: str, accent: str, speed: float) -> tuple[np.ndarray, int]:
    """Says a whole line at once, which sounds more natural, then opens up the pauses between sentences."""
    if len(text.split()) < 3:
        speed += 0.08  # The model slurs one or two words said this slowly.
    audio, rate = kokoro.create(text, voice=voice, speed=speed, lang=accent, trim=False)
    audio = trim(audio.astype(np.float32), rate)
    chosen = sentence_gaps(text, audio, rate)
    parts, at = [], 0
    for start, end in chosen:
        middle = (start + end) // 2
        parts += [audio[at:middle], np.zeros(max(0, int(PAUSE * rate) - (end - start)), np.float32)]
        at = middle
    return np.concatenate([*parts, audio[at:]]), rate


def main() -> None:
    kokoro = load(Path(sys.argv[1]))
    OUT.mkdir(parents=True, exist_ok=True)
    everything = scripts()
    wanted = sys.argv[2:] or list(everything)
    manifest_file = ROOT / 'src' / 'guided' / 'recordings.json'
    guides = json.loads(manifest_file.read_text())['guides'] if sys.argv[2:] else {}

    def record(job):
        guide, lines, (voice, _, *how) = job
        clips, parts, at = [], [np.zeros(4800, np.float32)], 0.2
        for line in lines:
            audio, rate = read(kokoro, line, *how)
            seconds = len(audio) / rate
            clips.append([round(at, 3), round(seconds, 3)])
            parts += [audio, np.zeros(int(GAP * rate), np.float32)]
            at += seconds + int(GAP * rate) / rate
        made = OUT / f'{guide}-{voice}.mp3'
        with tempfile.NamedTemporaryFile(suffix='.wav') as wav:
            soundfile.write(wav.name, np.concatenate(parts), rate)
            measured = subprocess.run(
                ['ffmpeg', '-hide_banner', '-nostats', '-i', wav.name, '-af', 'ebur128', '-f', 'null', '-'],
                capture_output=True, text=True, check=True).stderr
            gain = LOUDNESS - float(re.findall(r'I:\s+(-?[\d.]+) LUFS', measured)[-1])
            subprocess.run(
                ['ffmpeg', '-v', 'error', '-y', '-i', wav.name, '-af', f'volume={gain}dB,alimiter=limit=0.89:level=false',
                 '-c:a', 'libmp3lame', '-b:a', '64k', '-ac', '1', str(made)], check=True)
        # Named after its contents, so browsers never play a stale copy.
        name = f'{guide}-{voice}-{hashlib.sha256(made.read_bytes()).hexdigest()[:8]}.mp3'
        made.rename(OUT / name)
        print(f'{name}: {len(lines)} lines, {at:.0f} s')
        words = hashlib.sha256(json.dumps(lines, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()[:8]
        return guide, voice, {'file': f'voice/{name}', 'words': words, 'clips': clips}

    jobs = [(guide, lines, v) for guide, lines in everything.items() if guide in wanted for v in VOICES]
    with ThreadPoolExecutor(2) as pool:
        for guide, voice, made in pool.map(record, jobs):
            guides.setdefault(guide, {})[voice] = made
    manifest = {'voices': [{'id': v[0], 'name': v[1]} for v in VOICES], 'guides': guides}
    manifest_file.write_text(json.dumps(manifest, separators=(',', ':')) + '\n')
    used = {made['file'].split('/')[-1] for by_voice in guides.values() for made in by_voice.values()}
    for old in OUT.glob('*.mp3'):
        if old.name not in used:
            old.unlink()


if __name__ == '__main__':
    main()

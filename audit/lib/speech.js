// Spoken test questions: text-to-speech, pauses, background noise, cached on disk.
// Output is what the app's capture produces: 24 kHz, 16-bit, mono PCM.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const RATE = 24000;
const CACHE = path.join(__dirname, '..', '.cache', 'speech');

function run(cmd, args, label) {
    const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
    if (r.error || r.status !== 0) throw new Error(`${label} failed: ${(r.error?.message || r.stderr || '').trim().slice(0, 300)}`);
    return r.stdout;
}

let engine = null;
function speechEngine() {
    if (engine) return engine;
    const python = spawnSync('python', ['-c', 'import edge_tts'], { windowsHide: true });
    const ffmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true });
    if (python.status === 0 && ffmpeg.status === 0) engine = 'edge-tts';
    else if (process.platform === 'win32') engine = 'windows-sapi';
    else throw new Error('Speech clips need edge-tts and ffmpeg (pip install edge-tts), or Windows.');
    return engine;
}

// Edge neural voices; Windows SAPI is the offline fallback (fewer accents).
function synthesize(voice, text) {
    fs.mkdirSync(CACHE, { recursive: true });
    const kind = speechEngine();
    const key = crypto.createHash('sha256').update(`${kind}|${voice}|${text}`).digest('hex').slice(0, 24);
    const pcmPath = path.join(CACHE, key + '.pcm');
    if (fs.existsSync(pcmPath)) return fs.readFileSync(pcmPath);
    if (kind === 'edge-tts') {
        const mp3 = path.join(CACHE, key + '.mp3');
        run('python', ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', mp3], `edge-tts (${voice})`);
        run('ffmpeg', ['-v', 'error', '-y', '-i', mp3, '-f', 's16le', '-ac', '1', '-ar', String(RATE), pcmPath], 'ffmpeg');
        fs.rmSync(mp3, { force: true });
    } else {
        const wav = path.join(CACHE, key + '.wav');
        const female = /female|jenny|aria|neerja|natasha|sonia/i.test(voice);
        const script = [
            'Add-Type -AssemblyName System.Speech',
            '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
            `try { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::${female ? 'Female' : 'Male'}) } catch {}`,
            `$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(${RATE}, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)`,
            '$s.SetOutputToWaveFile($env:HINTIO_AUDIT_WAV, $f)',
            '$s.Speak($env:HINTIO_AUDIT_TEXT)',
            '$s.Dispose()',
        ].join('; ');
        const r = spawnSync('powershell', ['-NoProfile', '-Command', script], {
            env: { ...process.env, HINTIO_AUDIT_WAV: wav, HINTIO_AUDIT_TEXT: text },
            windowsHide: true,
            timeout: 60_000,
        });
        if (r.status !== 0) throw new Error('Windows speech failed: ' + String(r.stderr).slice(0, 300));
        fs.writeFileSync(pcmPath, fs.readFileSync(wav).subarray(44));
        fs.rmSync(wav, { force: true });
    }
    return fs.readFileSync(pcmPath);
}

const silence = ms => Buffer.alloc(Math.round((RATE * ms) / 1000) * 2);

function rms(pcm) {
    let sum = 0;
    const n = Math.floor(pcm.length / 2);
    for (let i = 0; i < n; i++) {
        const v = pcm.readInt16LE(i * 2);
        sum += v * v;
    }
    return n ? Math.sqrt(sum / n) : 0;
}

// Adds noise at a signal-to-noise ratio in dB, over the whole clip (pauses included, as on a real call).
function addNoise(pcm, { type = 'white', snrDb = 10, babble = null, seed = 7 }) {
    // Speech level: loudness of the 100 ms windows that hold speech, not of the pauses.
    const windowBytes = (RATE / 10) * 2;
    const levels = [];
    for (let o = 0; o + windowBytes <= pcm.length; o += windowBytes) levels.push(rms(pcm.subarray(o, o + windowBytes)));
    const voiced = levels.filter(l => l > 300);
    const speechLevel = voiced.length ? Math.sqrt(voiced.reduce((s, l) => s + l * l, 0) / voiced.length) : 1000;
    const target = speechLevel / Math.pow(10, snrDb / 20);
    const n = Math.floor(pcm.length / 2);
    const noise = new Float64Array(n);
    let state = seed;
    const random = () => ((state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    if (type === 'babble' && babble) {
        const babbleSamples = Math.floor(babble.length / 2);
        for (let i = 0; i < n; i++) noise[i] = babble.readInt16LE((i % babbleSamples) * 2);
    } else {
        let b0 = 0;
        for (let i = 0; i < n; i++) {
            const white = random();
            b0 = type === 'hum' ? Math.sin((2 * Math.PI * 120 * i) / RATE) : 0.97 * b0 + 0.03 * white;
            noise[i] = type === 'white' ? white : b0;
        }
    }
    let noiseSum = 0;
    for (let i = 0; i < n; i++) noiseSum += noise[i] * noise[i];
    const scale = target / (Math.sqrt(noiseSum / n) || 1);
    const out = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
        const v = pcm.readInt16LE(i * 2) + noise[i] * scale;
        out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i * 2);
    }
    return out;
}

function gain(pcm, factor) {
    const out = Buffer.alloc(pcm.length);
    for (let i = 0; i + 1 < pcm.length; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i) * factor))), i);
    return out;
}

// spec: { voice, parts: [text | { pause: ms }], leadMs, tailMs, noise: {type, snrDb, babbleVoice}, volume }
function buildClip(spec) {
    const pieces = [silence(spec.leadMs ?? 1200)];
    for (const part of spec.parts) {
        pieces.push(typeof part === 'string' ? synthesize(spec.voice, part) : silence(part.pause));
    }
    pieces.push(silence(spec.tailMs ?? 2500));
    let pcm = Buffer.concat(pieces);
    if (spec.volume) pcm = gain(pcm, spec.volume);
    if (spec.noise) {
        const babble = spec.noise.type === 'babble' ? synthesize(spec.noise.babbleVoice || 'en-US-AriaNeural', spec.noise.babbleText || BABBLE) : null;
        pcm = addNoise(pcm, { ...spec.noise, babble });
    }
    return { pcm, durationMs: Math.round((pcm.length / 2 / RATE) * 1000), text: spec.parts.filter(p => typeof p === 'string').join(' ') };
}

const BABBLE =
    'So anyway I told him the meeting moved to Thursday and he said that was fine, but then the printer jammed again and nobody could find the spare toner, which honestly happens every single week.';

function toWav(pcm, rate = RATE) {
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
}

// 24 kHz PCM to 16 kHz WAV, the format the app sends for transcription.
function toWav16k(pcm24) {
    const inSamples = Math.floor(pcm24.length / 2);
    const outSamples = Math.floor((inSamples * 16000) / RATE);
    const out = Buffer.alloc(outSamples * 2);
    for (let i = 0; i < outSamples; i++) {
        const pos = (i * RATE) / 16000;
        const a = Math.floor(pos);
        const b = Math.min(a + 1, inSamples - 1);
        const t = pos - a;
        out.writeInt16LE(Math.round(pcm24.readInt16LE(a * 2) * (1 - t) + pcm24.readInt16LE(b * 2) * t), i * 2);
    }
    return toWav(out, 16000);
}

// Fraction of the expected words a transcript contains (case and punctuation ignored).
function wordRecall(transcript, expected) {
    const norm = s =>
        String(s || '')
            .toLowerCase()
            .replace(/(\w)-(\w)/g, '$1$2')
            .replace(/[^a-z0-9ऀ-෿ ]+/g, ' ')
            .split(/\s+/)
            .filter(Boolean);
    const have = new Set(norm(transcript));
    const want = norm(expected).filter(w => w.length > 2);
    if (!want.length) return 1;
    // "scaling" also counts inside "autoscaling": services differ on compound words.
    const heard = [...have];
    return want.filter(w => have.has(w) || heard.some(h => h.includes(w))).length / want.length;
}

// Streams PCM to a handler in 100 ms chunks at real-time pace, like the app's capture loop.
async function streamPcm(pcm, onChunk, { chunkMs = 100, speed = 1 } = {}) {
    const bytes = Math.round((RATE * chunkMs) / 1000) * 2;
    const started = Date.now();
    for (let offset = 0, i = 0; offset < pcm.length; offset += bytes, i++) {
        await onChunk(pcm.subarray(offset, offset + bytes).toString('base64'));
        const due = started + ((i + 1) * chunkMs) / speed;
        const wait = due - Date.now();
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
    }
}

module.exports = { RATE, buildClip, synthesize, silence, addNoise, toWav, toWav16k, wordRecall, streamPcm, rms, speechEngine };

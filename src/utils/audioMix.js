// In "both" audio mode the speaker (system audio) and the microphone arrive as two separate streams
// of 100 ms chunks. Feeding both into speech-to-text one after another interleaved them: whenever
// the microphone heard anything (the user, typing, or the call's own voice echoing from laptop
// speakers) one second of sound became two seconds of alternating slices, and Whisper heard
// stutter. This mixes them into one stream instead.

/** Sums two base64 16-bit PCM chunks sample by sample, clipping at the 16-bit range. */
function mixPcmBase64(a, b) {
    const x = Buffer.from(a, 'base64');
    const y = Buffer.from(b, 'base64');
    const length = Math.max(x.length, y.length) & ~1;
    const out = Buffer.alloc(length);
    for (let i = 0; i < length; i += 2) {
        const sum = (i + 1 < x.length ? x.readInt16LE(i) : 0) + (i + 1 < y.length ? y.readInt16LE(i) : 0);
        out.writeInt16LE(Math.max(-32768, Math.min(32767, sum)), i);
    }
    return out.toString('base64');
}

/**
 * The speaker stream sets the pace (system-audio capture delivers a chunk every 100 ms, silent or
 * not): each speaker chunk is mixed with the oldest waiting microphone chunk. If the speaker stream
 * stalls, microphone audio still goes through on its own once half a second has queued up.
 */
function createMicMixer({ push, maxWaiting = 5 }) {
    const waiting = [];
    return {
        speaker(data) {
            push(waiting.length ? mixPcmBase64(data, waiting.shift()) : data);
        },
        mic(data) {
            waiting.push(data);
            while (waiting.length > maxWaiting) push(waiting.shift());
        },
        reset() {
            waiting.length = 0;
        },
    };
}

module.exports = { mixPcmBase64, createMicMixer };

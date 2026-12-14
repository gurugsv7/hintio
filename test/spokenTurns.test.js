const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const speechStt = require('../src/utils/speechStt');

const wait = ms => new Promise(r => setTimeout(r, ms));
const chunk = loud => {
    const b = Buffer.alloc(4800); // 100 ms of 24 kHz 16-bit mono
    for (let i = 0; i < 2400; i++) b.writeInt16LE(loud ? Math.round(9000 * Math.sin(i / 3)) : (i % 3) - 1, i * 2);
    return b.toString('base64');
};
async function speak(chunks, loud) {
    for (let i = 0; i < chunks; i++) {
        speechStt.pushAudio(chunk(loud));
        await wait(100);
    }
}

test('a slow first piece and a fast second piece are both delivered, in order', async () => {
    const heard = [];
    let call = 0;
    // The first transcription is slow, the second fast: before, the slow first piece was thrown away.
    const transport = async () => {
        const n = call++;
        await wait(n === 0 ? 2500 : 20);
        return n === 0 ? 'So in your last project,' : 'how did you handle retries?';
    };
    speechStt.startSpeechSTT('', 'en-US', text => heard.push(text), transport);
    try {
        await speak(22, false); // noise-floor calibration
        await speak(6, true);
        await speak(6, false); // pause: the first piece is sent
        assert.equal(speechStt.isSpeechPending(), true, 'still transcribing the first piece');
        await speak(6, true);
        await speak(6, false);
        await wait(2600);
        assert.deepEqual(heard, ['So in your last project,', 'how did you handle retries?']);
        assert.equal(speechStt.isSpeechPending(), false);
    } finally {
        speechStt.stopSpeechSTT();
    }
});

test('spoken pieces wait for the speaker to finish before they are answered', () => {
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    const start = runtime.indexOf('const SPOKEN_SETTLE_COMPLETE_MS');
    const end = runtime.indexOf('function clearHeldSpokenTranscript');
    const delay = new Function(runtime.slice(start, end) + '\nreturn spokenSettleDelay;')();
    assert.equal(delay('What is an ECS target group?'), 500);
    assert.equal(delay('Explain the retry logic.'), 500);
    assert.equal(delay('Can you give me'), 1400);
    assert.equal(delay('So in your last project,'), 1400);
    // The transcript callback only holds; the gate runs on the whole joined question.
    assert.match(runtime, /transcription => \{[\s\S]{0,200}holdSpokenTranscript\(transcription\);/);
    assert.match(runtime, /speechStt\.isSpeechPending\(\) && Date\.now\(\) - heldSpokenSince < SPOKEN_TURN_MAX_HOLD_MS/);
    assert.match(runtime, /function dispatchSpokenTurn\(transcription\) \{\s*const gate = shouldDispatchInterviewerTurn\(transcription\);/);
});

test('non-interview profiles may write longer answers than spoken interview ones', () => {
    const { OUTPUT_BUDGET } = require('../src/utils/llmProvider');
    assert.ok(OUTPUT_BUDGET.detailed >= 1024 && OUTPUT_BUDGET.detailed <= 2000);
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.match(runtime, /maxTokens: isInterview \? OUTPUT_BUDGET\.live : OUTPUT_BUDGET\.detailed,/);
});

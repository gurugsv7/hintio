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

test('spoken pieces go to the turn taker with their timing, which decides what to answer', () => {
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    // The transcript callback only hands the piece over; pauses, context and follow-ups are
    // handled in turnTaking.js (see turnTaking.test.js).
    assert.match(runtime, /\(transcription, timing\) => \{[\s\S]{0,200}turnTaker\.addPiece\(transcription, timing\);/);
    // Talking and transcribing are separate checks, each with a bounded wait (see turnTaking.js).
    assert.match(runtime, /isSpeaking: \(\) => speechStt\.isSpeaking\(\)/);
    assert.match(runtime, /isTranscribing: \(\) => speechStt\.isTranscribing\(\)/);
    assert.match(runtime, /absorbStatements: \(\) => currentAudioMode === 'speaker_only'/);
    // Spoken turns are written as a reply to the speaker, never as the speaker's question repeated back.
    assert.match(runtime, /sendToGemini\(transcription, \{ replaceLast, spoken: true \}\)/);
    assert.match(runtime, /options\.spoken && !isInterview \? `\$\{profilePrompt\}\\n\\n\$\{SPOKEN_TURN_ROLES\}`/);
});

test('speech-to-text reports when each piece was spoken', async () => {
    const pieces = [];
    speechStt.startSpeechSTT(
        '',
        'en-US',
        (text, timing) => pieces.push({ text, timing }),
        async () => 'Why React?'
    );
    try {
        await speak(22, false);
        const startedAround = Date.now();
        await speak(5, true);
        const endedAround = Date.now();
        await speak(8, false);
        await wait(200);
        assert.equal(pieces.length, 1);
        assert.ok(Math.abs(pieces[0].timing.speechStartedAt - startedAround) < 250, 'start time');
        assert.ok(Math.abs(pieces[0].timing.speechEndedAt - endedAround) < 250, 'end time');
    } finally {
        speechStt.stopSpeechSTT();
    }
});

test('non-interview profiles may write longer answers than spoken interview ones', () => {
    const { OUTPUT_BUDGET } = require('../src/utils/llmProvider');
    assert.ok(OUTPUT_BUDGET.detailed >= 1024 && OUTPUT_BUDGET.detailed <= 2000);
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.match(runtime, /maxTokens: isInterview \? OUTPUT_BUDGET\.live : OUTPUT_BUDGET\.detailed,/);
});

test('a failed transcription is reported instead of leaving the user on "Listening..."', async () => {
    const errors = [];
    speechStt.startSpeechSTT(
        '',
        'en-US',
        () => {},
        async () => {
            throw new Error('AI service is busy. Try again shortly.');
        },
        message => errors.push(message)
    );
    try {
        await speak(22, false);
        await speak(5, true);
        await speak(8, false);
        await wait(100);
        assert.deepEqual(errors, ['AI service is busy. Try again shortly.']);
    } finally {
        speechStt.stopSpeechSTT();
    }
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.match(runtime, /Speech service is busy — some words may be missed/);
});

test('background sound that starts mid-session stops counting as speech', async () => {
    // A steady background (a video, a fan, a noisy line) at about 1/6 of speech level.
    const background = () => {
        const b = Buffer.alloc(4800);
        for (let i = 0; i < 2400; i++) b.writeInt16LE(Math.round(1500 * Math.sin(i / 5)), i * 2);
        return b.toString('base64');
    };
    const heard = [];
    speechStt.startSpeechSTT(
        '',
        'en-US',
        text => heard.push({ text, at: Date.now() }),
        async () => 'piece'
    );
    try {
        await speak(22, false); // calibrated in a quiet room
        for (let i = 0; i < 170; i++) speechStt.pushAudio(background()); // then the background starts
        await wait(1200);
        heard.length = 0;
        await speak(8, true); // someone speaks over it
        const spokeUntil = Date.now();
        for (let i = 0; i < 15; i++) {
            speechStt.pushAudio(background());
            await wait(100);
        }
        assert.equal(heard.length, 1, 'the speech was cut at the pause, not 15 s later');
        assert.ok(heard[0].at - spokeUntil < 1500, `sent ${heard[0].at - spokeUntil} ms after speaking`);
        assert.equal(speechStt.isSpeaking(), false, 'the background alone is not someone talking');
    } finally {
        speechStt.stopSpeechSTT();
    }
});

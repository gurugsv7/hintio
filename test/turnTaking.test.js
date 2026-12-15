const test = require('node:test');
const assert = require('node:assert/strict');
const { createTurnTaker, isQuestionLike, pauseToleranceMs } = require('../src/utils/turnTaking');

// A fake clock: pieces arrive at chosen times, and timers fire in order as time advances.
function harness({ absorbStatements = true } = {}) {
    let clock = 0;
    let speaking = false;
    const state = { transcribing: false, nothing: 0 };
    const timers = [];
    const sent = [];
    const taker = createTurnTaker({
        now: () => clock,
        schedule: (fn, ms) => {
            const timer = { at: clock + ms, fn };
            timers.push(timer);
            return timer;
        },
        cancel: timer => {
            const i = timers.indexOf(timer);
            if (i >= 0) timers.splice(i, 1);
        },
        isSpeaking: () => speaking,
        isTranscribing: () => state.transcribing,
        onNothingCaptured: () => state.nothing++,
        onDispatch: (text, info) => sent.push({ at: clock, text, replaceLast: info.replaceLast }),
        absorbStatements,
    });
    function advanceTo(t) {
        for (;;) {
            timers.sort((a, b) => a.at - b.at);
            if (!timers.length || timers[0].at > t) break;
            const timer = timers.shift();
            clock = timer.at;
            timer.fn();
        }
        clock = t;
    }
    // A piece spoken from `start` to `end` (seconds), transcribed and handed over `lag` later.
    // Speech counts as pending until its transcript arrives, as in speechStt.isSpeechPending.
    function piece(text, start, end, lag = 0.9) {
        advanceTo(start * 1000);
        speaking = true;
        advanceTo((end + lag) * 1000);
        speaking = false;
        taker.addPiece(text, { speechStartedAt: start * 1000, speechEndedAt: end * 1000 });
    }
    return { piece, advanceTo, sent, taker, state, now: () => clock };
}

test('a finished short question is answered about a second after the speaker stops', () => {
    const h = harness();
    h.piece("What's your notice period?", 0, 1.3, 0.5);
    h.advanceTo(5000);
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].at, 2300);
    assert.equal(h.sent[0].replaceLast, false);
});

test('a statement is held as context and sent with the question after a long pause', () => {
    const h = harness();
    h.piece('So in your last project you used Kafka for the event pipeline.', 0, 3.8);
    h.piece('Why Kafka and not RabbitMQ?', 6.0, 7.5);
    h.advanceTo(15000);
    assert.equal(h.sent.length, 1);
    assert.match(h.sent[0].text, /event pipeline\. Why Kafka/);
});

test('thinking pauses inside a multi-part question do not trigger early answers', () => {
    const h = harness();
    h.piece('Tell me about a time you handled a difficult client.', 0, 3.0);
    h.piece('What was the situation?', 4.4, 5.6);
    h.piece('What did you do?', 6.8, 7.7);
    h.piece('And what would you do differently next time?', 8.7, 11.0);
    h.advanceTo(20000);
    assert.equal(h.sent.length, 1, JSON.stringify(h.sent));
    assert.match(h.sent[0].text, /difficult client.*situation.*differently/);
});

test('fillers and trailing words wait for the rest of the question', () => {
    const h = harness();
    h.piece('Ah Guru', 0, 0.8);
    h.piece('How about', 1.7, 2.4);
    h.piece("I'm...", 3.2, 3.6);
    h.piece('What do you think about hiring two more engineers before the deadline?', 4.3, 8.0);
    h.advanceTo(15000);
    assert.equal(h.sent.length, 1);
    assert.match(h.sent[0].text, /hiring two more engineers/);
});

test('a whole sales pitch is answered once, after its final question', () => {
    const h = harness();
    const lines = [
        'Hi Guru, thanks for taking the call.',
        'We work with mid-size SaaS companies that are struggling with customer onboarding.',
        'Our platform cuts onboarding to under two weeks.',
        'For example, Zentrix went from forty days to nine days.',
        'Pricing starts at two thousand dollars a month.',
    ];
    let t = 0;
    for (const line of lines) {
        h.piece(line, t, t + 4);
        t += 4 + 2.3; // long, dramatic pauses
    }
    h.piece('So, would this be worth a deeper look for your team?', t, t + 2.5);
    h.advanceTo((t + 10) * 1000);
    assert.equal(h.sent.length, 1);
    assert.match(h.sent[0].text, /^Hi Guru.*onboarding.*deeper look/);
});

test('a constraint said right after a question re-answers it in the same window', () => {
    const h = harness();
    h.piece('How would you scale this API?', 0, 1.6);
    h.piece('Assume ten million daily users and the database is Postgres.', 3.8, 7.0);
    h.advanceTo(15000);
    assert.equal(h.sent.length, 2);
    assert.equal(h.sent[1].replaceLast, true);
    assert.match(h.sent[1].text, /scale this API\? Assume ten million/);
});

test('with the microphone captured too, statements after a question are not folded in', () => {
    const h = harness({ absorbStatements: false });
    h.piece('How would you scale this API?', 0, 1.6);
    h.piece('Sure, so I would start with read replicas.', 3.8, 6.0);
    h.advanceTo(25000);
    assert.equal(h.sent.length, 1);
});

test('a new question after a long silence opens a new answer window', () => {
    const h = harness();
    h.piece('What is the difference between a process and a thread?', 0, 3.0);
    h.piece('Okay. And how do threads share memory?', 19.0, 21.5);
    h.advanceTo(30000);
    assert.equal(h.sent.length, 2);
    assert.equal(h.sent[1].replaceLast, false);
    assert.equal(h.sent[1].text, 'Okay. And how do threads share memory?');
});

test('small talk and screen sharing get no answer', () => {
    const h = harness();
    h.piece('Yeah, that makes sense.', 0, 1.2);
    h.piece('Okay, cool.', 3.2, 3.9);
    h.piece('Let me share my screen real quick.', 5.9, 7.6);
    h.advanceTo(40000);
    assert.equal(h.sent.length, 0);
});

test('continuous background sound never holds an answer more than a few seconds', () => {
    const h = harness();
    h.piece('Why does our churn keep rising?', 0, 2.0);
    // A video or a noisy line keeps "someone is talking" true from here on.
    h.taker.addPiece('and also', { speechStartedAt: 2000, speechEndedAt: 2500 });
    h.advanceTo(30000);
    assert.equal(h.sent.length, 1);
    assert.ok(h.sent[0].at <= 2500 + 3500 + 6000, `answered at ${h.sent[0].at} ms`);
});

test('a greeting alone gets no answer, and a question after it is not merged into a greeting reply', () => {
    const h = harness();
    h.piece('Hi, how are you?', 0, 1.2);
    h.advanceTo(4000);
    assert.equal(h.sent.length, 0, 'no answer to a bare greeting');
    h.piece('Can you walk me through your last project?', 5.0, 7.5);
    h.advanceTo(15000);
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].replaceLast, false);
    assert.match(h.sent[0].text, /walk me through your last project/);
});

test('casual and request phrasings count as questions; chatter does not', () => {
    for (const asks of [
        'Guru, what do you think on this?',
        'I want your view on the Q3 numbers.',
        "I'd love to hear your thoughts on the new pricing.",
        'I need your input on whether we hire now.',
        'Okay, sell me this pen.',
        'Run me through the budget.',
        "Let's move on to system design.",
        'Why React?',
    ])
        assert.equal(isQuestionLike(asks), true, asks);
    assert.equal(isQuestionLike('Hello? Can you hear me? I wanted to ask what your pricing looks like.'), true);
    for (const chatter of [
        'Hello? Can you hear me?',
        'Is my screen visible?',
        'Yeah, that makes sense.',
        'Okay, cool.',
        'Let me share my screen.',
        "That's how we do it.",
        'Thank you.',
        'Go ahead.',
    ])
        assert.equal(isQuestionLike(chatter), false, chatter);
});

test('the pause allowed depends on how the speech ended', () => {
    assert.equal(pauseToleranceMs('What is your notice period?'), 1000);
    assert.equal(pauseToleranceMs('Is that a pricing problem?', 15000), 1600);
    assert.equal(pauseToleranceMs('Tell me about a difficult client.'), 2000);
    assert.equal(pauseToleranceMs('Can you walk me through'), 3500);
    assert.equal(pauseToleranceMs('Can you explain your pricing model'), 2200);
    assert.equal(pauseToleranceMs('Ahh Guru, how about'), 3500);
    assert.equal(pauseToleranceMs('Can you walk me through.'), 3500);
    assert.equal(pauseToleranceMs('You know the biggest problem? It is not leads.'), 3500);
    assert.equal(pauseToleranceMs('If you had to cut the budget by twenty percent,'), 3500);
});

test('capture key: nothing is answered between the presses, then everything at once', () => {
    const h = harness();
    h.taker.startCapture();
    h.piece('Hi Guru, quick context first.', 0, 2.0);
    h.piece('We lost two big clients this quarter.', 5.0, 7.5);
    h.piece('So what would you change in our onboarding?', 10.0, 12.5);
    h.advanceTo(30000);
    assert.equal(h.sent.length, 0, 'no automatic answer while capturing');
    h.taker.finishCapture();
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].replaceLast, false);
    assert.match(h.sent[0].text, /^Hi Guru.*two big clients.*onboarding\?$/);
    assert.equal(h.taker.isCapturing(), false);
});

test('capture key: a marked statement is answered even though it is not a question', () => {
    const h = harness();
    h.taker.startCapture();
    h.piece('Our churn went up after the price change.', 0, 2.5);
    h.taker.finishCapture();
    assert.equal(h.sent.length, 1);
});

test('capture key: the second press waits for the last piece to be transcribed', async () => {
    const h = harness();
    h.taker.startCapture();
    h.piece('Walk me through your', 0, 1.5);
    h.state.transcribing = true; // the rest is still at speech-to-text when the key is pressed
    const finished = h.taker.finishCapture();
    for (let t = 1600; t <= 2400; t += 100) {
        h.advanceTo(t);
        await Promise.resolve();
    }
    assert.equal(h.sent.length, 0);
    h.taker.addPiece('pricing model.', { speechStartedAt: 1500, speechEndedAt: 2300 });
    h.state.transcribing = false;
    for (let t = 2500; t <= 3000; t += 100) {
        h.advanceTo(t);
        await Promise.resolve();
    }
    await finished;
    assert.equal(h.sent.length, 1);
    assert.equal(h.sent[0].text, 'Walk me through your pricing model.');
});

test('capture key: answered automatically after 3 minutes, and nothing heard is reported', async () => {
    const h = harness();
    h.taker.startCapture();
    h.piece('Tell me about your biggest failure.', 0, 2.5);
    h.advanceTo(181000);
    await Promise.resolve();
    assert.equal(h.sent.length, 1);
    h.taker.startCapture();
    await h.taker.finishCapture();
    assert.equal(h.state.nothing, 1);
    assert.equal(h.sent.length, 1);
});

test('the capture key defaults to F9 and is only taken while a session listens', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const windowJs = fs.readFileSync(path.join(__dirname, '../src/utils/window.js'), 'utf8');
    assert.match(windowJs, /captureQuestion: 'F9'/);
    assert.match(windowJs, /if \(captureShortcutWanted\) registerCaptureShortcut\(\);/);
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.match(runtime, /notifyListening\(true\)/);
    assert.equal((runtime.match(/notifyListening\(false\)/g) || []).length, 2, 'released on close and on trial timeout');
    const index = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');
    assert.match(index, /onListeningChange: setQuestionCaptureShortcut/);
});

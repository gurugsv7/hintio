const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createErrorReporter, scrub, describeError } = require('../src/utils/errorReports');

const session = 'HGW-' + 'b'.repeat(64);

function reporter(overrides = {}) {
    const sent = [];
    let clock = 1_000_000;
    const instance = createErrorReporter({
        endpoint: 'https://example.supabase.co/functions/v1/report-error',
        isEnabled: () => true,
        getInstallId: () => '11111111-2222-4333-8444-555555555555',
        getSession: () => session,
        version: '1.0.21',
        distribution: 'installer',
        fetchImpl: async (url, init) => {
            sent.push({ url, body: JSON.parse(init.body), init });
            return { ok: true };
        },
        now: () => clock,
        ...overrides,
    });
    return { ...instance, sent, advance: ms => (clock += ms) };
}

test('an app error report carries what failed, where, the version and the session for the licence', async () => {
    const { report, sent } = reporter();
    const error = new TypeError('Cannot read properties of null');
    error.stack = [
        'TypeError: Cannot read properties of null',
        '    at sendToGemini (C:\\Users\\Priya Sharma\\AppData\\Local\\hintio\\app-1.0.21\\resources\\app.asar\\src\\utils\\providerRuntime.js:812:9)',
        '    at next (node:internal/x:1:1)',
    ].join('\n');
    assert.equal(await report('answer_failed', 'Live answer failed before it finished', { error }), true);
    assert.equal(sent.length, 1);
    const { url, body, init } = sent[0];
    assert.equal(url, 'https://example.supabase.co/functions/v1/report-error');
    assert.equal(init.redirect, 'error');
    assert.equal(body.source, 'desktop');
    assert.equal(body.code, 'answer_failed');
    assert.equal(body.severity, 'error');
    assert.equal(body.message, 'TypeError: Cannot read properties of null');
    assert.equal(body.stack, 'at sendToGemini (app/src/utils/providerRuntime.js:812:9)\nat next (node:internal/x:1:1)');
    assert.equal(body.appVersion, '1.0.21');
    assert.equal(body.session, session);
    assert.equal(body.installId, '11111111-2222-4333-8444-555555555555');
    assert.match(body.os, /^\w+ /);
    assert.equal(body.test, undefined);
});

test('nothing is sent while analytics is off, without an endpoint, or for a malformed code', async () => {
    let enabled = false;
    const { report, sent } = reporter({ isEnabled: () => enabled });
    assert.equal(await report('answer_failed', 'x'), false);
    enabled = true;
    assert.equal(await report('Bad Code', 'x'), false);
    const noEndpoint = reporter({ endpoint: undefined });
    assert.equal(await noEndpoint.report('answer_failed', 'x'), false);
    assert.equal(sent.length + noEndpoint.sent.length, 0);
    assert.equal(await report('answer_failed', 'x'), true);
});

test('the same error is sent at most once a minute, and at most 30 reports in ten minutes', async () => {
    const { report, sent, advance } = reporter();
    await report('speech_failed', 'Speech could not be transcribed');
    await report('speech_failed', 'Speech could not be transcribed');
    advance(61_000);
    await report('speech_failed', 'Speech could not be transcribed');
    assert.equal(sent.length, 2);
    for (let i = 0; i < 40; i++) await report(`burst_${i}`, 'x');
    assert.equal(sent.length, 30);
    advance(601_000);
    assert.equal(await report('later', 'x'), true);
});

test('a failing network or reporter never throws into the app', async () => {
    const { report } = reporter({
        fetchImpl: async () => {
            throw new Error('offline');
        },
    });
    assert.equal(await report('answer_failed', 'x'), false);
    const broken = reporter({
        isEnabled: () => {
            throw new Error('storage gone');
        },
    });
    assert.equal(await broken.report('answer_failed', 'x'), false);
});

test('audit runs are marked so their errors are stored, not sent to Telegram', async () => {
    const { report, sent } = reporter({ audit: true });
    await report('answer_failed', 'x');
    assert.equal(sent[0].body.test, true);
});

test('secrets, emails and user folders are removed before anything leaves the app', () => {
    const cleaned = scrub('sk-abcdef1234567890 gsk_ABCDEFGH12345678 HGW-' + 'c'.repeat(64) + ' me@example.com C:\\Users\\Ravi Kumar\\Desktop\\notes.txt /home/ravi/x');
    for (const leaked of ['abcdef123', 'ABCDEFGH', 'cccccccc', 'me@example', 'Ravi', 'ravi']) assert.ok(!cleaned.includes(leaked), `${leaked}: ${cleaned}`);
    assert.equal(describeError('plain text').message, 'plain text');
    const coded = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    assert.equal(describeError(coded).message, 'Error: socket hang up (ECONNRESET)');
});

test('every failure point the audit found is wired to a report', () => {
    const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const runtime = read('src/utils/providerRuntime.js');
    for (const code of [
        'answer_stalled',
        'answer_failed',
        'answer_http_',
        'screenshot_http_',
        'screenshot_failed',
        'speech_failed',
        'speech_busy',
        'session_start_failed',
        'session_no_answer_service',
        'session_no_speech_service',
        'send_text_failed',
        'close_session_failed',
    ])
        assert.ok(runtime.includes(`'${code}`) || runtime.includes(`\`${code}`), code);
    const main = read('src/index.js');
    for (const hook of ["'uncaughtExceptionMonitor'", "'unhandledRejection'", "'render-process-gone'", "'child-process-gone'", "'unresponsive'", "'preload-error'", "'did-fail-load'", "'errors:report'", 'update_check_failed'])
        assert.ok(main.includes(hook), hook);
    assert.match(main, /isEnabled: \(\) => storage\.getPreferences\(\)\.usageAnalytics === true/);
    const renderer = read('src/utils/renderer.js');
    for (const code of ['capture_failed', 'mic_failed', 'screenshot_capture_failed', 'screenshot_answer_failed', 'key_check_failed', 'window_error', 'window_promise_failed'])
        assert.ok(renderer.includes(code), code);
    assert.match(read('src/preload.js'), /'errors:report'/);
    assert.match(read('src/utils/window.js'), /shortcut_taken/);
});

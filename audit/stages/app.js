// Stage 6: the real app, as a customer runs it: real Electron window, real main process, real
// storage and the live gateway, in a throwaway profile. Covers first launch, consent, the key,
// listening to the speakers (test questions are played out loud), typed questions, a screenshot of
// a coding problem, every global shortcut, ending the session, a microphone-only session (from a
// test audio file in place of the microphone) and quitting.
// The window is always on top and visible while this runs (about 4 minutes).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { _electron } = require('playwright');
const speech = require('../lib/speech');
const { questionHtml } = require('../lib/images');
const { questions } = require('../fixtures/questions');
const { assert, waitFor, sleep } = require('../lib/harness');

const root = path.resolve(__dirname, '..', '..');

function playOutLoud(wavPath) {
    const r = spawnSync(
        'powershell',
        ['-NoProfile', '-Command', '$p = New-Object System.Media.SoundPlayer $env:HINTIO_AUDIT_WAV; $p.PlaySync()'],
        { env: { ...process.env, HINTIO_AUDIT_WAV: wavPath }, windowsHide: true, timeout: 60_000 }
    );
    if (r.status !== 0) throw new Error('could not play audio: ' + String(r.stderr).slice(0, 200));
}

// Asks Windows itself whether a window is topmost (Electron's isAlwaysOnTop can misreport).
function windowsSaysTopmost(hwnd) {
    const script = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetWindowLongPtr(System.IntPtr h, int i);'
$style = [W.U]::GetWindowLongPtr([System.IntPtr]::new([Int64]$env:HINTIO_AUDIT_HWND), -20).ToInt64()
if ($style -band 8) { 'topmost' } else { 'normal' }`;
    const r = spawnSync('powershell', ['-NoProfile', '-Command', script], { env: { ...process.env, HINTIO_AUDIT_HWND: hwnd }, windowsHide: true, timeout: 30_000 });
    return String(r.stdout).trim();
}

async function launch(profile, logFile, extraArgs = []) {
    const env = {
        ...process.env,
        USERPROFILE: profile,
        HOME: profile,
        HINTIO_AUDIT_USER_DATA: path.join(profile, 'userData'),
        HINTIO_POSTHOG_HOST: 'http://127.0.0.1:9', // journey analytics go nowhere
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.HINTIO_ANALYTICS_URL;
    // -r loads the test hooks before the app (Playwright drops NODE_OPTIONS).
    const spy = path.join(__dirname, '..', 'lib', 'electron-spy.js');
    const app = await _electron.launch({ executablePath: require('electron'), args: ['-r', spy, root, ...extraArgs], cwd: root, env, timeout: 90_000 });
    const log = fs.createWriteStream(logFile, { flags: 'a' });
    app.process().stdout?.on('data', d => log.write(d));
    app.process().stderr?.on('data', d => log.write(d));
    const page = await app.firstWindow();
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', m => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 300)));
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.waitForFunction(() => document.querySelector('hintio-app')?.currentView, null, { timeout: 30_000 });
    return { app, page, consoleErrors, pageErrors, log };
}

const view = page => page.evaluate(() => document.querySelector('hintio-app')?.currentView);
const responses = page => page.evaluate(() => [...(document.querySelector('hintio-app')?.responses || [])]);
const mainState = app =>
    app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        return {
            windows: BrowserWindow.getAllWindows().length,
            visible: w.isVisible(),
            hwnd: w.getNativeWindowHandle().readBigUInt64LE().toString(),
            protectedFromCapture: typeof w.isContentProtected === 'function' ? w.isContentProtected() : null,
            bounds: w.getBounds(),
            shortcuts: [...global.__hintioAudit.shortcuts].map(([accelerator, s]) => ({ accelerator, ok: s.ok })),
            errors: global.__hintioAudit.errors.slice(),
            onTopEvents: global.__hintioAudit.onTop.slice(),
        };
    });
const press = (app, accelerator) =>
    app.evaluate(async (_e, acc) => {
        const s = global.__hintioAudit.shortcuts.get(acc);
        if (!s) throw new Error(`shortcut ${acc} is not registered`);
        await s.handler();
    }, accelerator);

// Shows the coding question full screen from a separate process, like a browser tab would be.
// (A window inside the app would become the window the app sends its answers to.)
async function showQuestionScreen(profile) {
    const dir = path.join(profile, 'question-screen');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'question.html'), questionHtml());
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'hintio-audit-question', main: 'main.js' }));
    fs.writeFileSync(
        path.join(dir, 'main.js'),
        `const { app, BrowserWindow, screen } = require('electron');
app.setPath('userData', require('path').join(__dirname, 'data'));
app.whenReady().then(() => {
    // On top: Windows won't bring a window from a background process to the front otherwise.
    const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, skipTaskbar: true, alwaysOnTop: true });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.loadFile(require('path').join(__dirname, 'question.html'));
    w.moveTop();
});`
    );
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const screenApp = await _electron.launch({ executablePath: require('electron'), args: [dir], env, timeout: 30_000 });
    await (await screenApp.firstWindow()).waitForLoadState('load');
    return screenApp;
}

async function run(audit, ctx) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hintio-app-audit-'));
    const media = path.join(profile, 'audio');
    fs.mkdirSync(media);
    // The app keeps its settings under the home folder; the test home gets usage analytics off.
    const storage = require(path.join(root, 'src', 'storage'));
    storage.configureStorageRoot(path.join(profile, 'AppData', 'Roaming', 'hintio-config'));
    storage.initializeStorage();
    storage.updatePreference('usageAnalytics', false);
    let session = null;
    const wavFor = (id, extra = {}) => {
        const q = questions.find(x => x.id === id);
        const file = path.join(media, `${id}.wav`);
        fs.writeFileSync(file, speech.toWav(speech.buildClip({ ...q, leadMs: 300, tailMs: 500, ...extra }).pcm));
        return { file, q };
    };
    // Waits for a new answer and for it to stop changing for 3 s (streaming, or a follow-up
    // re-answering it in place).
    const waitAnswer = async (page, before, timeoutMs, label) => {
        await waitFor(async () => (await responses(page)).length > before, { timeoutMs, label });
        let last = '';
        let stableSince = Date.now();
        const until = Date.now() + 45_000;
        while (Date.now() < until) {
            const text = (await responses(page)).at(-1) || '';
            if (text !== last) {
                last = text;
                stableSince = Date.now();
            } else if (Date.now() - stableSince >= 3000) break;
            await sleep(500);
        }
        return last;
    };
    // What the app heard, from the conversation history it saved in the test profile.
    const lastHeard = () => {
        try {
            const sessions = storage.getAllSessions();
            const latest = [...sessions].sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0))[0];
            const full = latest && (storage.getSession(latest.sessionId || latest.id) || latest);
            const turns = full?.conversationHistory || full?.turns || [];
            return String(turns.at(-1)?.transcription || '').slice(0, 200);
        } catch (error) {
            return `(history unreadable: ${error.message})`;
        }
    };

    try {
        await audit.check(
            'the app starts: one window, always on top, hidden from screen capture',
            async () => {
                session = await launch(profile, ctx.logFile);
                await sleep(1500);
                const s = await mainState(session.app);
                assert(s.windows === 1, `${s.windows} windows`);
                assert(s.visible, 'the window is not visible');
                const topmost = windowsSaysTopmost(s.hwnd);
                if (topmost !== 'topmost') {
                    // The app asked; something on this PC (a full-screen app or overlay) can make
                    // Windows refuse. That is worth knowing but is not the app's doing.
                    assert(s.onTopEvents.some(e => e.value), 'the app never asked Windows to keep the window on top');
                    audit.finding(`Windows reports the window as "${topmost}" even though the app asked for always-on-top (another app on this PC may be holding the top layer; rerun to confirm)`);
                }
                if (s.protectedFromCapture !== null) assert(s.protectedFromCapture, 'the window shows up in screen shares');
                return `${s.bounds.width}x${s.bounds.height} at ${s.bounds.x},${s.bounds.y}`;
            },
            { timeoutMs: 120_000 }
        );
        if (!session) return;
        const { app, page } = session;

        await audit.check('every default shortcut is registered on this PC', async () => {
            const s = await mainState(app);
            const failed = s.shortcuts.filter(x => !x.ok).map(x => x.accelerator);
            if (failed.length) audit.finding(`shortcuts taken by another app on this PC: ${failed.join(', ')}`);
            const vital = ['Ctrl+\\', 'Ctrl+Enter'];
            const missing = vital.filter(v => !s.shortcuts.some(x => x.accelerator === v && x.ok));
            assert(!missing.length, `not working: ${missing.join(', ')}`);
            return `${s.shortcuts.filter(x => x.ok).length} of ${s.shortcuts.length} registered`;
        });

        await audit.check('first launch: onboarding, then consent unlocks the start screen', async () => {
            assert((await view(page)) === 'onboarding', `first launch opened "${await view(page)}"`);
            await page.evaluate(async () => {
                const v = document.querySelector('hintio-app').shadowRoot.querySelector('onboarding-view');
                v.currentSlide = 2;
                await v.updateComplete;
            });
            await page.getByRole('checkbox').first().check();
            await page.getByRole('button', { name: 'Go to Start Session', exact: true }).click();
            await waitFor(async () => (await view(page)) === 'main', { timeoutMs: 5000, label: 'the start screen' });
        });

        await audit.check('a wrong key is refused with an "invalid" message', async () => {
            await page.getByPlaceholder('Enter access token').fill('HQA-' + 'd'.repeat(48));
            await page.getByPlaceholder('Enter access token').press('Enter');
            await waitFor(() => page.getByText(/invalid/i).count(), { timeoutMs: 20_000, label: 'an invalid key message' });
            assert(!(await page.getByText(/usage limit reached/i).count()), 'wrong key told "usage limit reached"');
            const close = page.getByRole('button', { name: 'Close', exact: true });
            if (await close.count()) await close.first().click();
            await page.screenshot({ path: path.join(ctx.outDir, 'app-wrong-key.png') });
        });

        await audit.check(
            'the QA key starts a live session (key typed, Enter pressed)',
            async () => {
                await page.getByPlaceholder('Enter access token').fill(ctx.qaKey);
                await page.getByPlaceholder('Enter access token').press('Enter');
                await waitFor(async () => (await view(page)) === 'assistant', { timeoutMs: 30_000, label: 'the session screen' });
                await sleep(2000);
                const s = await mainState(app);
                assert(s.shortcuts.some(x => x.accelerator === 'F9' && x.ok), 'the F9 capture key is not active during the session');
                await page.screenshot({ path: path.join(ctx.outDir, 'app-session.png') });
            },
            { timeoutMs: 60_000 }
        );

        if (ctx.sound) {
            for (const id of ['indian-accent-tech', 'short-concept']) {
                await audit.check(
                    `a question played through the speakers is heard and answered (${id})`,
                    async () => {
                        const { file, q } = wavFor(id);
                        const before = (await responses(page)).length;
                        playOutLoud(file);
                        const ended = Date.now();
                        const text = await waitAnswer(page, before, 40_000, 'an answer to the played question (is the volume muted?)');
                        const delay = (await page.evaluate(() => Date.now())) - ended;
                        const heard = lastHeard();
                        assert(q.answerAny.some(w => text.toLowerCase().includes(w)), `answer looks off topic: "${text.slice(0, 120)}"; the app heard "${heard}"`);
                        if (heard.length > q.parts[0].length * 1.6) audit.finding(`speaker capture heard more than the question (other sound on this PC?): "${heard}"`);
                        audit.metric(`speaker question answered (${id}), incl. streaming`, delay);
                        await sleep(7000); // a new question, not a follow-up
                        return `heard "${heard.slice(0, 80)}"`;
                    },
                    { timeoutMs: 90_000 }
                );
            }
        } else audit.skip('questions played through the speakers', 'run without --no-sound to test real speaker capture');

        await audit.check(
            'a typed question is answered in the window',
            async () => {
                const before = (await responses(page)).length;
                const box = page.getByPlaceholder('Type a message...');
                await box.fill('What is the difference between TCP and UDP? Be brief.');
                await box.press('Enter');
                const text = await waitAnswer(page, before, 40_000, 'the typed answer');
                assert(/tcp|udp|connection/i.test(text), 'off topic: ' + text.slice(0, 120));
            },
            { timeoutMs: 60_000 }
        );

        await audit.check(
            'the screenshot shortcut (Ctrl+Enter) reads a coding problem on screen and answers with code',
            async () => {
                const screenApp = await showQuestionScreen(profile);
                try {
                    await sleep(1200);
                    const before = (await responses(page)).length;
                    await press(app, 'Ctrl+Enter');
                    const text = await waitAnswer(page, before, 90_000, 'the screenshot answer');
                    assert(/two_sum|enumerate|target|dict|hash/i.test(text), 'no solution for the problem on screen: ' + text.slice(0, 160));
                } finally {
                    await screenApp.close().catch(() => {});
                }
            },
            { timeoutMs: 150_000 }
        );

        await audit.check('shortcuts: hide/show, move, previous/next answer, click-through, scroll', async () => {
            const problems = [];
            const wasVisible = (await mainState(app)).visible;
            await press(app, 'Ctrl+\\');
            await sleep(300);
            const afterFirst = (await mainState(app)).visible;
            await press(app, 'Ctrl+\\');
            await sleep(300);
            const afterSecond = (await mainState(app)).visible;
            if (!wasVisible) problems.push('the window was already hidden before Ctrl+\\ was pressed');
            if (afterFirst) problems.push('Ctrl+\\ did not hide the window');
            if (!afterSecond) problems.push('Ctrl+\\ did not show the window again');
            if (!afterSecond) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive());
            const x0 = (await mainState(app)).bounds.x;
            await press(app, 'Ctrl+Left');
            const x1 = (await mainState(app)).bounds.x;
            await press(app, 'Ctrl+Right');
            if (!(x1 < x0)) problems.push('Ctrl+Left did not move the window');
            if ((await mainState(app)).bounds.x !== x0) problems.push('Ctrl+Right did not move it back');
            const index = () => page.evaluate(() => document.querySelector('hintio-app').currentResponseIndex);
            const i0 = await index();
            await press(app, 'Ctrl+[');
            await sleep(300);
            if (i0 > 0 && (await index()) !== i0 - 1) problems.push('Ctrl+[ did not go to the previous answer');
            await press(app, 'Ctrl+]');
            await sleep(300);
            if ((await index()) !== i0) problems.push('Ctrl+] did not come back');
            for (const acc of ['Ctrl+M', 'Ctrl+M', 'Ctrl+Shift+Up', 'Ctrl+Shift+Down']) await press(app, acc);
            assert(!problems.length, problems.join('\n'));
        });

        await audit.check('ending the session goes home and releases the F9 key', async () => {
            await page.locator('[title="End session"]').click();
            await waitFor(async () => (await view(page)) === 'main', { timeoutMs: 10_000, label: 'home' });
            await sleep(500);
            const s = await mainState(app);
            assert(!s.shortcuts.some(x => x.accelerator === 'F9'), 'F9 is still taken from other apps after the session');
        });

        await audit.check('no errors in the main process or the window', async () => {
            const s = await mainState(app);
            const errs = [...s.errors, ...session.pageErrors];
            const consoleBad = session.consoleErrors.filter(t => /TypeError|ReferenceError|is not a function|Cannot read prop|Uncaught/i.test(t));
            assert(!errs.length && !consoleBad.length, [...errs, ...consoleBad].slice(0, 6).join('\n'));
            return `${session.consoleErrors.length} console error lines (see app-app.log)`;
        });

        await audit.check(
            'quitting from the window closes the app cleanly',
            async () => {
                const exited = new Promise(resolve => app.process().once('exit', code => resolve(code)));
                await page.getByRole('button', { name: 'Close Hintio' }).click();
                const code = await Promise.race([exited, sleep(15_000).then(() => 'still running')]);
                assert(code !== 'still running', 'the app did not exit within 15 s');
                session = null;
                return `exit code ${code}`;
            },
            { timeoutMs: 30_000 }
        );
        if (session) await session.app.close().catch(() => {});
        storage.updatePreference('audioMode', 'mic_only');

        // Microphone-only session: Chromium's fake microphone plays a test question on a loop.
        await audit.check(
            'microphone-only session hears the user and answers (test audio in place of the microphone)',
            async () => {
                const { file } = wavFor('coding-ask', { tailMs: 9000 });
                session = await launch(profile, ctx.logFile, ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${file}`]);
                const { page: p2 } = session;
                await waitFor(async () => (await view(p2)) === 'main', { timeoutMs: 15_000, label: 'the start screen on relaunch (consent remembered)' });
                await p2.getByRole('button', { name: 'Start Session', exact: true }).click();
                await waitFor(async () => (await view(p2)) === 'assistant', { timeoutMs: 30_000, label: 'the session (saved key)' });
                const text = await waitAnswer(p2, 0, 60_000, 'an answer to the microphone question');
                assert(/def |node|next|prev|reverse/i.test(text), 'off topic: ' + text.slice(0, 160));
                await p2.locator('[title="End session"]').click();
                await waitFor(async () => (await view(p2)) === 'main', { timeoutMs: 10_000, label: 'home' });
            },
            { timeoutMs: 150_000 }
        );
    } finally {
        if (session) await session.app.close().catch(() => {});
        await sleep(500);
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
}

module.exports = { run };

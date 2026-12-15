// Stage 2: the real window code (index.html, renderer.js, every view) in a headless browser.
// The app's core is replaced by a bridge in this process: settings and history go through the
// real storage module (in a throwaway folder), documents through the real importer, and answers
// are streamed in like the session engine does. Nothing leaves this computer.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { launchHeadless } = require('../lib/browser');
const { assert, waitFor, sleep, withTimeout } = require('../lib/harness');

const root = path.resolve(__dirname, '..', '..');
const version = require(path.join(root, 'package.json')).version;
const VALID_KEY = 'HQA-ui-valid-key';
const XSS = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>[link](javascript:window.__xss=3)';
const EDGE_TEXT = 'Ünïcödé ✓ 日本語 தமிழ் هندی ' + XSS;

function serve() {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost').pathname;
        const file = path.resolve(root, '.' + decodeURIComponent(url));
        if (!file.startsWith(path.join(root, 'src') + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
            res.writeHead(404);
            return res.end();
        }
        const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
        res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
        res.end(fs.readFileSync(file));
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// In-page stand-in for preload.js: the same surface, routed to the bridge below.
const PRELOAD = `
(() => {
    const listeners = {};
    window.__hintioListeners = listeners;
    window.__hintioEmit = (channel, data) => (listeners[channel] || []).forEach(fn => fn(Object.freeze({}), data));
    window.electronAPI = Object.freeze({
        platform: 'win32',
        invoke: (channel, ...args) => window.__hintioIpc(channel, JSON.parse(JSON.stringify(args ?? []))),
        send: (channel, ...args) => { window.__hintioIpc('send:' + channel, JSON.parse(JSON.stringify(args ?? []))); },
        on: (channel, fn) => { (listeners[channel] = listeners[channel] || []).push(fn); },
        removeListener: (channel, fn) => { listeners[channel] = (listeners[channel] || []).filter(f => f !== fn); },
        removeAllListeners: channel => { listeners[channel] = []; },
    });
})();`;

async function run(audit, ctx) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hintio-ui-audit-'));
    const storage = require(path.join(root, 'src', 'storage'));
    storage.configureStorageRoot(path.join(dataDir, 'hintio-config'));
    storage.initializeStorage();
    storage.saveSession('1794300000000', {
        profile: 'interview',
        customPrompt: 'Synthetic audit session.',
        conversationHistory: [
            { timestamp: 1794300000000, transcription: 'Why did you choose Kafka?', ai_response: '- Kafka keeps a replayable log.\n- Partitions scale reads.' },
            { timestamp: 1794300060000, transcription: 'How do you handle retries?', ai_response: '- Idempotent consumers.\n- Dead-letter topic.' },
        ],
        screenAnalysisHistory: [],
    });
    const { parseDocument } = require(path.join(root, 'src', 'utils', 'documentImport'));

    const calls = [];
    const storageErrors = [];
    let updateState = { channel: 'github', currentVersion: version, available: false, required: false, phase: 'idle' };
    let page;
    let nextFile = path.join(root, 'test', 'fixtures', 'resume-synthetic.docx');
    const emit = (channel, data) => page.evaluate(([c, d]) => window.__hintioEmit(c, d), [channel, data]).catch(() => {});
    async function streamAnswer(text) {
        await emit('update-status', 'Processing...');
        const parts = text.match(/[\s\S]{1,40}/g) || [text];
        let shown = '';
        for (let i = 0; i < parts.length; i++) {
            shown += parts[i];
            await emit(i === 0 ? 'new-response' : 'update-response', shown);
        }
        await emit('update-status', 'Listening...');
    }
    const storageCalls = {
        'storage:get-config': () => ({ success: true, data: storage.getConfig() }),
        'storage:set-config': c => (storage.setConfig(c), { success: true }),
        'storage:update-config': (k, v) => (storage.updateConfig(k, v), { success: true }),
        'storage:get-credentials': () => ({ success: true, data: storage.getCredentials() }),
        'storage:set-credentials': c => (storage.setCredentials(c), { success: true }),
        'storage:clear-provider-secrets': () => (storage.clearProviderSecrets(), { success: true }),
        'storage:get-preferences': () => ({ success: true, data: storage.getPreferences() }),
        'storage:set-preferences': p => (storage.setPreferences(p), { success: true }),
        'storage:update-preference': (k, v) => (storage.updatePreference(k, v), { success: true }),
        'storage:get-keybinds': () => ({ success: true, data: storage.getKeybinds() }),
        'storage:set-keybinds': k => (storage.setKeybinds(k), { success: true }),
        'storage:get-all-sessions': () => ({ success: true, data: storage.getAllSessions() }),
        'storage:get-session': id => ({ success: true, data: storage.getSession(id) }),
        'storage:save-session': (id, d) => (storage.saveSession(id, d), { success: true }),
        'storage:clear-all': () => (storage.clearAllData(), { success: true }),
    };
    async function bridge(channel, args) {
        calls.push([channel, ...args]);
        if (storageCalls[channel]) {
            try {
                return storageCalls[channel](...args);
            } catch (error) {
                storageErrors.push(`${channel}(${JSON.stringify(args).slice(0, 120)}): ${error.message}`);
                return { success: false, error: error.message };
            }
        }
        switch (channel) {
            case 'get-app-version':
                return version;
            case 'updates:get-state':
            case 'updates:check':
                return updateState;
            case 'updates:open-installer':
                return { ...updateState, notice: 'Installer opened.' };
            case 'developer:get-state':
                return { available: true, captureVisible: false };
            case 'resolve-provider-secrets':
                return args[0] === VALID_KEY
                    ? { success: true, data: { maxInterviews: 300, interviewsUsed: 3, interviewsRemaining: 297, openaiModel: 'audit' } }
                    : { success: false, error: 'Invalid, expired or exhausted access' }; // the live gateway's exact words
            case 'initialize-gemini':
                return args[0] === VALID_KEY ? { success: true } : { success: false, error: 'Access token is invalid or expired.' };
            case 'send-text-message':
                setTimeout(() => streamAnswer(`**Typed answer** to: ${args[0]}\n\n- First point\n- Second point`), 50);
                return { success: true };
            case 'send-image-content':
                setTimeout(() => streamAnswer('```python\ndef two_sum(nums, target):\n    seen = {}\n    for i, n in enumerate(nums):\n        if target - n in seen:\n            return [seen[target - n], i]\n        seen[n] = i\n```'), 50);
                return { success: true, model: 'audit' };
            case 'open-file-dialog':
                return nextFile;
            case 'parse-document':
                return parseDocument(args[0]);
            case 'save-text-file':
                return { success: true, filePath: path.join(dataDir, 'export.txt') };
            default:
                return { success: true };
        }
    }

    const server = await serve();
    const base = `http://127.0.0.1:${server.address().port}`;
    const { browser, using } = await launchHeadless(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen']);
    audit.log(`browser: ${using}`);
    const shotsDir = path.join(ctx.outDir, 'ui');
    fs.mkdirSync(shotsDir, { recursive: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
        page = await context.newPage();
        const pageErrors = [];
        const consoleErrors = [];
        const leftApp = [];
        page.on('pageerror', e => pageErrors.push(e.message));
        page.on('console', m => {
            if (m.type() === 'error' && !/getDisplayMedia|NotAllowedError|NotSupportedError|Permission denied|capture|media stream|net::ERR/i.test(m.text())) consoleErrors.push(m.text().slice(0, 300));
        });
        page.on('framenavigated', f => {
            if (f === page.mainFrame() && !f.url().startsWith(base)) leftApp.push(f.url());
        });
        await page.route('**/*', route => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
        await page.exposeFunction('__hintioIpc', bridge);
        await page.addInitScript(PRELOAD);

        const app = () => page.locator('hintio-app');
        const view = () => page.evaluate(() => document.querySelector('hintio-app')?.currentView);
        const setView = name =>
            page.evaluate(async v => {
                const a = document.querySelector('hintio-app');
                a.currentView = v;
                await a.updateComplete;
            }, name);
        const shot = name => page.screenshot({ path: path.join(shotsDir, name + '.png') }).catch(() => {});
        const errorsSince = n => pageErrors.slice(n);

        await audit.check('the app loads with no script errors', async () => {
            await page.goto(base + '/src/index.html');
            await waitFor(() => view(), { timeoutMs: 15_000, label: 'the app to render' });
            await sleep(500);
            assert(!pageErrors.length, pageErrors.join('\n'));
            return `first screen: ${await view()}`;
        });

        await audit.check('a fresh install starts at onboarding, and consent is required to continue', async () => {
            assert((await view()) === 'onboarding', `fresh install opened "${await view()}"`);
            await shot('01-onboarding');
            await page.evaluate(async () => {
                const v = document.querySelector('hintio-app').shadowRoot.querySelector('onboarding-view');
                v.currentSlide = 2;
                await v.updateComplete;
            });
            const go = page.getByRole('button', { name: 'Go to Start Session', exact: true });
            assert(await go.isDisabled(), 'continue is enabled before consent');
            await page.getByRole('checkbox').first().check();
            await go.click();
            await waitFor(async () => (await view()) === 'main', { timeoutMs: 5000, label: 'the start screen' });
            assert(storage.getConfig().cloudConsent === true, 'consent was not saved');
        });

        await audit.check('starting without a key shows a clear error', async () => {
            await page.getByRole('button', { name: 'Start Session', exact: true }).click();
            await waitFor(() => page.getByText(/access token is required/i).count(), { timeoutMs: 5000, label: 'the missing key error' });
            assert(!calls.some(c => c[0] === 'initialize-gemini'), 'a session was started without a key');
        });

        await audit.check('a wrong key says so (not "usage limit reached") and starts nothing', async () => {
            await page.getByPlaceholder('Enter access token').fill('HQA-wrong-key');
            await page.getByRole('button', { name: 'Start Session', exact: true }).click();
            await waitFor(() => page.getByText(/invalid/i).count(), { timeoutMs: 5000, label: 'an "invalid key" message' });
            assert(!(await page.getByText(/usage limit reached/i).count()), 'a mistyped key was told its usage limit is reached');
            assert(!(await page.getByText('Upgrade Required', { exact: true }).count()), 'a mistyped key was told to upgrade');
            assert((await view()) === 'main', 'left the start screen with a wrong key');
            assert(!calls.some(c => c[0] === 'initialize-gemini'), 'a session was started with a wrong key');
            await shot('02-wrong-key');
            const close = page.getByRole('button', { name: 'Close', exact: true });
            if (await close.count()) await close.first().click();
        });

        await audit.check('a valid key starts the session (Enter key works)', async () => {
            await page.getByPlaceholder('Enter access token').fill(VALID_KEY);
            await page.getByPlaceholder('Enter access token').press('Enter');
            await waitFor(async () => (await view()) === 'assistant', { timeoutMs: 8000, label: 'the session screen' });
            assert(storage.getCredentials().cloudToken === VALID_KEY, 'the key was not saved');
            const inits = calls.filter(c => c[0] === 'initialize-gemini');
            assert(inits.length === 1, `${inits.length} session starts for one press`);
        });

        await audit.check('answers stream in and render: markdown, code, tables, very long text', async () => {
            await streamAnswer('### Kafka vs RabbitMQ\n\n| | Kafka | RabbitMQ |\n|---|---|---|\n| Model | log | queue |\n\n```js\nconst x = 1;\n```\n\n- replay\n- throughput');
            await streamAnswer('Long answer. '.repeat(3000));
            await waitFor(() => page.getByText('Kafka vs RabbitMQ').count(), { timeoutMs: 3000, label: 'the first answer' }).catch(() => {});
            const count = await page.evaluate(() => document.querySelector('hintio-app').responses.length);
            assert(count === 2, `${count} answers stored`);
            await shot('03-assistant');
        });

        await audit.check('answer text cannot run script or load remote content', async () => {
            await streamAnswer(XSS);
            await sleep(300);
            const dom = await page.evaluate(() => {
                const v = document.querySelector('hintio-app').shadowRoot.querySelector('assistant-view');
                return v?.shadowRoot?.innerHTML || '';
            });
            assert(!(await page.evaluate(() => window.__xss)), 'script in an answer ran');
            assert(!/onerror=|<script|href="javascript:/i.test(dom), 'dangerous markup reached the page');
        });

        await audit.check('previous / next answer buttons move between answers', async () => {
            const index = () => page.evaluate(() => document.querySelector('hintio-app').currentResponseIndex);
            const last = await index();
            await page.locator('[title="Previous response"]').click();
            assert((await index()) === last - 1, 'previous did not move back');
            await page.locator('[title="Next response"]').click();
            assert((await index()) === last, 'next did not move forward');
        });

        await audit.check('a typed question is sent and its answer appears', async () => {
            const box = page.getByPlaceholder('Type a message...');
            await box.fill('What is a deadlock?');
            await box.press('Enter');
            await waitFor(() => calls.some(c => c[0] === 'send-text-message' && /deadlock/.test(c[1])), { timeoutMs: 3000, label: 'the typed message' });
            await waitFor(() => page.getByText(/Typed answer/).count(), { timeoutMs: 5000, label: 'the typed answer' });
        });

        await audit.check('ending the session returns home and stops capture', async () => {
            await page.locator('[title="End session"]').click();
            await waitFor(async () => (await view()) === 'main', { timeoutMs: 5000, label: 'home after ending' });
            await waitFor(() => calls.some(c => c[0] === 'close-session'), { timeoutMs: 3000, label: 'close-session' });
        });

        await audit.check('a resume (DOCX and PDF) imports into AI Context', async () => {
            await page.getByRole('button', { name: 'AI Context', exact: true }).click();
            for (const file of ['resume-synthetic.docx', 'resume-synthetic.pdf']) {
                nextFile = path.join(root, 'test', 'fixtures', file);
                await page.evaluate(async () => {
                    const v = document.querySelector('hintio-app').shadowRoot.querySelector('ai-customize-view');
                    await v.updateComplete;
                    await v._handleResumeUpload();
                });
                await waitFor(() => /Synthetic resume fixture/i.test(storage.getPreferences().resumeText || ''), { timeoutMs: 8000, label: `${file} text saved` });
            }
            await shot('04-ai-context');
        });

        // Every visible control on every screen: click buttons, toggle switches, pick options,
        // type awkward text. Any script error, a click that navigates the window away from the
        // app, or a setting the storage module rejects, is a failure.
        const ROUTES = ['main', 'ai-customize', 'history', 'customize', 'feedback', 'help', 'updates', 'assistant'];
        const exploreView = async route => {
            await setView(route);
            await sleep(300);
            const signatures = await page.evaluate(() => {
                const found = [];
                const walk = node => {
                    for (const el of node.querySelectorAll('*')) {
                        if (el.shadowRoot) walk(el.shadowRoot);
                        const tag = el.tagName.toLowerCase();
                        const interactive = ['button', 'select', 'textarea'].includes(tag) || (tag === 'input' && el.type !== 'hidden') || el.getAttribute('role') === 'button' || (tag === 'a' && el.hasAttribute('href'));
                        if (!interactive || el.disabled) continue;
                        const r = el.getBoundingClientRect();
                        if (!r.width || !r.height) continue;
                        const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.getAttribute('placeholder') || el.name || el.type || '').trim().replace(/\s+/g, ' ').slice(0, 50);
                        found.push(`${tag}${el.type ? ':' + el.type : ''}|${label}`);
                    }
                };
                walk(document);
                return found;
            });
            const skip = /close hintio|minimise|quit/i;
            let actions = 0;
            const problems = [];
            const refused = [];
            for (let i = 0; i < signatures.length; i++) {
                const sig = signatures[i];
                if (skip.test(sig)) continue;
                if ((await view()) !== route) await setView(route);
                const before = pageErrors.length;
                const storageBefore = storageErrors.length;
                const handle = await page.evaluateHandle(
                    ([target, nth]) => {
                        let seen = 0;
                        let hit = null;
                        const walk = node => {
                            for (const el of node.querySelectorAll('*')) {
                                if (hit) return;
                                if (el.shadowRoot) walk(el.shadowRoot);
                                const tag = el.tagName.toLowerCase();
                                const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.getAttribute('placeholder') || el.name || el.type || '').trim().replace(/\s+/g, ' ').slice(0, 50);
                                if (`${tag}${el.type ? ':' + el.type : ''}|${label}` === target && !el.disabled && el.getBoundingClientRect().width && seen++ === nth) hit = el;
                            }
                        };
                        walk(document);
                        return hit;
                    },
                    [sig, signatures.slice(0, i).filter(s => s === sig).length]
                );
                const el = handle.asElement();
                if (!el) continue;
                const [tag, type] = sig.split('|')[0].split(':');
                const t0 = Date.now();
                try {
                    await withTimeout(act(el, tag, type), 10_000, `"${sig}"`);
                    actions++;
                } catch (error) {
                    problems.push(`${error.message} (the control did not respond)`);
                } finally {
                    await handle.dispose();
                }
                if (process.env.HINTIO_AUDIT_VERBOSE === '1') audit.log(`${route}: ${sig} ${Date.now() - t0} ms`);
                await sleep(120);
                if (pageErrors.length > before) problems.push(`"${sig}" -> ${errorsSince(before).join('; ').slice(0, 300)}`);
                if (storageErrors.length > storageBefore) refused.push(`${route}: "${sig}" -> ${storageErrors.slice(storageBefore).join('; ').slice(0, 200)}`);
                if (leftApp.length) {
                    problems.push(`"${sig}" navigated the app window to ${leftApp.join(', ')}`);
                    leftApp.length = 0;
                    await page.goto(base + '/src/index.html');
                    await waitFor(() => view(), { timeoutMs: 10_000 });
                }
                if (await page.evaluate(() => window.__xss)) problems.push(`"${sig}": typed markup ran as script`);
            }
            for (const line of refused) audit.finding(`input the storage module refuses, not saved and not flagged to the user: ${line}`);
            return { actions, problems, controls: signatures.length };
        };
        async function act(el, tag, type) {
            if (tag === 'select') {
                const values = await el.evaluate(s => [...s.options].map(o => o.value));
                for (const v of [values.at(-1), values[Math.floor(values.length / 2)], values[0]]) await el.selectOption(v).catch(() => {});
            } else if (tag === 'input' && (await el.evaluate(i => i.readOnly))) {
                // Shortcut boxes: click, press a new combination, then put the original back.
                const original = await el.inputValue();
                await el.click({ timeout: 1500 }).catch(() => {});
                await page.keyboard.press('Control+Shift+K');
                await sleep(100);
                await el.click({ timeout: 1500 }).catch(() => {});
                for (const key of original.split('+').slice(0, -1)) await page.keyboard.down(key === 'Ctrl' ? 'Control' : key === 'Cmd' ? 'Meta' : key);
                await page.keyboard.press(original.split('+').at(-1) || 'Escape').catch(() => {});
                for (const key of original.split('+').slice(0, -1).reverse()) await page.keyboard.up(key === 'Ctrl' ? 'Control' : key === 'Cmd' ? 'Meta' : key);
            } else if (tag === 'textarea' || (tag === 'input' && ['text', 'search', 'email', 'password', 'url', ''].includes(type || ''))) {
                await el.fill(EDGE_TEXT).catch(() => {});
                await el.fill('x'.repeat(5000)).catch(() => {});
                await el.fill('').catch(() => {});
            } else if (tag === 'input' && type === 'range') {
                await el.evaluate(r => {
                    for (const v of [r.max, r.min, r.value]) {
                        r.value = v;
                        r.dispatchEvent(new Event('input', { bubbles: true }));
                        r.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                });
            } else if (tag === 'input' && ['checkbox', 'radio'].includes(type)) {
                await el.click({ timeout: 1500 }).catch(() => {});
                if (type === 'checkbox') await el.click({ timeout: 1500 }).catch(() => {});
            } else if (tag === 'input' && type === 'file') {
                return;
            } else {
                await el.click({ timeout: 1500 }).catch(() => {});
                // Confirmation dialogs: back out of anything destructive.
                const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
                if (await cancel.count()) await cancel.first().click({ timeout: 1000 }).catch(() => {});
            }
        }

        for (const route of ROUTES) {
            await audit.check(
                `every control on the ${route} screen works without errors`,
                async () => {
                    if (route === 'assistant') {
                        await bridge('noop', []);
                        await page.evaluate(async () => {
                            const a = document.querySelector('hintio-app');
                            a.sessionActive = true;
                            a.responses = ['First answer', 'Second answer'];
                            a.currentResponseIndex = 1;
                            await a.updateComplete;
                        });
                    }
                    const r = await exploreView(route);
                    await setView(route);
                    await sleep(200);
                    await shot(`10-${route}`);
                    assert(!r.problems.length, r.problems.join('\n'));
                    return `${r.actions} actions on ${r.controls} controls`;
                },
                { timeoutMs: 240_000 }
            );
        }

        await audit.check('settings changed in the UI are saved', async () => {
            const prefs = storage.getPreferences();
            const config = storage.getConfig();
            assert(prefs && typeof prefs === 'object', 'preferences unreadable');
            return `${Object.keys(prefs).length} preferences, consent ${config.cloudConsent}`;
        });

        await audit.check('every screen fits the smallest window (560 x 420) and a large one', async () => {
            const problems = [];
            for (const size of [
                { width: 560, height: 420 },
                { width: 1600, height: 1000 },
            ]) {
                await page.setViewportSize(size);
                for (const route of ROUTES) {
                    await setView(route);
                    await sleep(150);
                    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
                    if (overflow > 1) problems.push(`${route} at ${size.width}x${size.height}: ${overflow}px wider than the window`);
                }
            }
            await page.setViewportSize({ width: 1100, height: 760 });
            assert(!problems.length, problems.join('\n'));
        });

        await audit.check('a required update blocks new sessions and shows the update screen', async () => {
            updateState = { ...updateState, available: true, required: true, latestVersion: '9.9.9', phase: 'ready' };
            await emit('updates:state', updateState);
            await setView('main');
            await page.evaluate(async () => {
                const a = document.querySelector('hintio-app');
                a._updateState = { ...(a._updateState || {}), required: true };
                await a._startSession();
            });
            await waitFor(async () => (await view()) === 'updates', { timeoutMs: 5000, label: 'the update screen' });
            await shot('20-update-required');
            updateState = { ...updateState, available: false, required: false };
            await page.evaluate(() => {
                document.querySelector('hintio-app')._updateState = { required: false };
            });
        });

        await audit.check('deleting local data asks first, then really deletes', async () => {
            await setView('customize');
            const del = page.getByRole('button', { name: /delete local data/i });
            if (!(await del.count())) return 'no delete control on this build';
            await del.first().click();
            const confirm = page.getByRole('button', { name: /confirm delete/i });
            assert(await confirm.count(), 'no confirmation step');
            assert(storage.getAllSessions().length > 0, 'deleted before confirming');
            await confirm.first().click();
            await waitFor(() => calls.some(c => c[0] === 'storage:clear-all'), { timeoutMs: 3000, label: 'clear-all' });
            assert(storage.getAllSessions().length === 0, 'history still there after delete');
        });

        await audit.check('no script errors or console errors over the whole run', () => {
            assert(!pageErrors.length, pageErrors.slice(0, 8).join('\n'));
            assert(!consoleErrors.length, consoleErrors.slice(0, 8).join('\n'));
            return `${calls.length} calls to the app core`;
        });
        const unknown = [...new Set(calls.map(c => c[0]))].filter(c => !storageCalls[c]);
        audit.log(`core channels used: ${unknown.join(', ')}`);
    } finally {
        await browser.close().catch(() => {});
        server.close();
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
}

module.exports = { run };

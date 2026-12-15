// Runs the app's real main-process session code (src/utils/providerRuntime.js) in Node,
// with a small stand-in for Electron. The renderer is replaced by an observer that records
// what the app would show: answers, status lines and saved turns.
// Each stage that uses this runs in its own process (modules here are singletons).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const root = path.resolve(__dirname, '..', '..');

function installElectronStub(userData) {
    const handlers = new Map();
    const bus = new EventEmitter();
    bus.setMaxListeners(100);
    const webContents = {
        id: 1,
        send(channel, data) {
            bus.emit('send', channel, data);
        },
        isDestroyed: () => false,
        getURL: () => 'file:///audit/index.html',
    };
    const win = {
        webContents,
        isDestroyed: () => false,
        isVisible: () => true,
        getBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
    };
    const noop = () => {};
    const electron = {
        ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), removeHandler: ch => handlers.delete(ch), on: noop, once: noop },
        BrowserWindow: Object.assign(function BrowserWindow() {}, { getAllWindows: () => [win], fromWebContents: () => win }),
        app: {
            isPackaged: false,
            getPath: () => userData,
            getVersion: () => require(path.join(root, 'package.json')).version,
            getName: () => 'Hintio',
            on: noop,
            whenReady: () => Promise.resolve(),
        },
        globalShortcut: { register: () => true, unregister: noop, unregisterAll: noop, isRegistered: () => false },
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1040 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }) },
        shell: { openExternal: async () => {} },
        dialog: { showErrorBox: noop, showMessageBox: async () => ({ response: 0 }) },
        net: { fetch: (...args) => fetch(...args) },
        desktopCapturer: { getSources: async () => [] },
        session: { defaultSession: { setDisplayMediaRequestHandler: noop } },
        safeStorage: { isEncryptionAvailable: () => false },
    };
    const id = require.resolve('electron', { paths: [root] });
    require.cache[id] = { id, filename: id, loaded: true, exports: electron };
    let senderSeq = 1;
    // Each invoke looks like it came from the app window. newSender gives a fresh window id,
    // which resets the per-window IPC rate limits (as a new app launch would).
    const sender = { id: 1, getURL: () => 'file:///audit/index.html' };
    async function invoke(channel, ...args) {
        const fn = handlers.get(channel);
        if (!fn) throw new Error(`No IPC handler for ${channel}`);
        return fn({ sender, senderFrame: { url: 'file:///audit/index.html' } }, ...args);
    }
    function newSender() {
        sender.id = ++senderSeq;
    }
    return { electron, handlers, bus, invoke, newSender };
}

// Records what the renderer would receive.
class Observer {
    constructor(bus) {
        this.answers = [];
        this.statuses = [];
        this.turns = [];
        this.events = [];
        bus.on('send', (channel, data) => this.onSend(channel, data));
    }
    onSend(channel, data) {
        const at = Date.now();
        this.events.push({ channel, at });
        if (channel === 'new-response') this.answers.push({ startedAt: at, updatedAt: at, text: String(data), updates: 1 });
        else if (channel === 'update-response') {
            const last = this.answers.at(-1);
            if (last) Object.assign(last, { text: String(data), updatedAt: at, updates: last.updates + 1 });
            else this.answers.push({ startedAt: at, updatedAt: at, text: String(data), updates: 1, replacedWithoutAnswer: true });
        } else if (channel === 'update-status') this.statuses.push({ at, text: String(data) });
        else if (channel === 'save-conversation-turn') this.turns.push({ at, ...data.turn });
    }
    mark() {
        return { answers: this.answers.length, statuses: this.statuses.length, turns: this.turns.length, at: Date.now() };
    }
    since(mark) {
        return {
            answers: this.answers.slice(mark.answers),
            statuses: this.statuses.slice(mark.statuses).map(s => s.text),
            turns: this.turns.slice(mark.turns),
        };
    }
    lastStatus() {
        return this.statuses.at(-1)?.text || '';
    }
}

// Sends the app's console output to a file so the audit output stays readable.
function captureAppLog(file) {
    const stream = fs.createWriteStream(file, { flags: 'a' });
    const lines = [];
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
        console[level] = (...args) => {
            const text = args.map(a => (typeof a === 'string' ? a : a instanceof Error ? a.stack : safeJson(a))).join(' ');
            lines.push({ level, text, at: Date.now() });
            stream.write(`${new Date().toISOString()} ${level.toUpperCase()} ${text}\n`);
        };
    }
    return { lines, close: () => stream.end() };
}
function safeJson(value) {
    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

function loadRuntime({ supabaseUrl, prefs = {}, logFile }) {
    if (supabaseUrl) process.env.SUPABASE_URL = supabaseUrl;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hintio-audit-'));
    const stub = installElectronStub(dataDir);
    const appLog = logFile ? captureAppLog(logFile) : { lines: [], close() {} };
    const storage = require(path.join(root, 'src', 'storage'));
    storage.configureStorageRoot(path.join(dataDir, 'hintio-config'));
    storage.initializeStorage();
    for (const [key, value] of Object.entries({ usageAnalytics: false, ...prefs })) storage.updatePreference(key, value);
    const runtime = require(path.join(root, 'src', 'utils', 'providerRuntime'));
    runtime.setupProviderRuntimeIpcHandlers({});
    const observer = new Observer(stub.bus);
    return {
        ...stub,
        storage,
        runtime,
        observer,
        appLog,
        dataDir,
        cleanup() {
            appLog.close();
            try {
                fs.rmSync(dataDir, { recursive: true, force: true });
            } catch {}
        },
    };
}

module.exports = { loadRuntime, installElectronStub, Observer, root };

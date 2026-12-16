const test = require('node:test'),
    assert = require('node:assert/strict'),
    fs = require('node:fs'),
    path = require('node:path'),
    vm = require('node:vm');
function windowHarness(sources, preferences = {}, platform = 'win32') {
    let displayHandler;
    const events = new Map(),
        once = new Map(),
        ipc = new Map();
    let options;
    const methods = [];
    const contents = {
        setWindowOpenHandler() {},
        once(name, fn) {
            once.set(name, fn);
        },
        on() {},
        send(...args) {
            methods.push(['send', ...args]);
        },
    };
    let window;
    class BrowserWindow {
        constructor(opts) {
            options = opts;
            window = new Proxy(
                {
                    webContents: contents,
                    on(name, fn) {
                        events.set(name, fn);
                    },
                    isDestroyed: () => false,
                    isVisible: () => true,
                    getBounds: () => ({ width: 1080, height: 560, x: 0, y: 0 }),
                },
                {
                    get(target, name) {
                        return target[name] || ((...args) => methods.push([name, ...args]));
                    },
                }
            );
            return window;
        }
    }
    const electron = {
        app: { isPackaged: true, getVersion: () => '1.0.16' },
        BrowserWindow,
        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 }, workArea: { width: 1920, height: 1080, x: 0, y: 0 } }) },
        globalShortcut: { register: () => true, unregisterAll() {} },
        ipcMain: { handle: (name, fn) => ipc.set(name, fn), on() {} },
        session: {
            defaultSession: {
                setDisplayMediaRequestHandler: fn => {
                    displayHandler = fn;
                },
            },
        },
        desktopCapturer: {
            getSources: async () => {
                if (sources instanceof Error) throw sources;
                return sources;
            },
        },
        shell: { openExternal: async () => {}, openPath: async folder => (methods.push(['openPath', folder]), '') },
    };
    const context = {
        module: { exports: {} },
        require: name =>
            name === 'electron'
                ? electron
                : name === '../storage'
                  ? { getKeybinds: () => null, getPreferences: () => preferences, getConfigDir: () => 'C:\\data\\hintio-config' }
                  : name === './errorReports'
                    ? { reportAppError: () => Promise.resolve(false) }
                    : require(name),
        process: { platform, arch: 'x64', versions: { electron: '1', chrome: '2', node: '3' }, execPath: 'C:\\Hintio\\app-1.0.16\\Hintio.exe', env: {} },
        console,
        setTimeout() {},
        clearTimeout() {},
        setInterval() {
            throw Error('Unexpected enforcement loop');
        },
        clearInterval() {},
        __dirname: path.resolve(__dirname, '../src/utils'),
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/utils/window.js'), 'utf8'), context);
    context.module.exports.createWindow(() => {}, { current: null });
    return { options, events, methods, displayHandler, ipc };
}
test('Windows taskbar visibility follows the saved preference with no enforcement loops', () => {
    const h = windowHarness([]);
    assert.equal(h.options.skipTaskbar, true);
    assert.equal(windowHarness([], { hideFromTaskbar: false }).options.skipTaskbar, false);
    assert.equal(windowHarness([], { hideFromTaskbar: true }, 'linux').options.skipTaskbar, false);
    assert.equal(h.events.has('minimize'), false);
    assert.equal(h.events.has('blur'), false);
    assert.ok(!h.methods.some(row => row[0] === 'restore'));
});
test('screen capture handles no sources and capture denial without unhandled errors', async () => {
    for (const sources of [[], new Error('capture denied')]) {
        const h = windowHarness(sources);
        await new Promise(resolve =>
            h.displayHandler({}, value => {
                assert.equal(Object.keys(value).length, 0);
                resolve();
            })
        );
    }
});
test('screen capture includes loopback only when audio was requested', async () => {
    for (const audioRequested of [false, true]) {
        const h = windowHarness([{ id: 'screen:0' }]);
        const chosen = await new Promise(resolve => h.displayHandler({ audioRequested }, resolve));
        assert.equal(chosen.video.id, 'screen:0');
        assert.equal(chosen.audio, audioRequested ? 'loopback' : undefined);
    }
});
test('the window starts hidden from screen capture, and only developer mode can show it', async () => {
    const off = windowHarness([]);
    assert.deepEqual(off.methods.find(row => row[0] === 'setContentProtection'), ['setContentProtection', true]);
    const refused = await off.ipc.get('developer:set-capture-visible')({}, true);
    assert.equal(refused.success, false);
    assert.equal(off.methods.filter(row => row[0] === 'setContentProtection').length, 1);
    assert.equal((await off.ipc.get('developer:open-data-folder')()).success, false);

    const on = windowHarness([], { developerMode: true });
    assert.deepEqual({ ...(await on.ipc.get('developer:set-capture-visible')({}, true)) }, { success: true, captureVisible: true });
    assert.deepEqual(on.methods.slice(-2), [
        ['setContentProtection', false],
        ['send', 'developer:capture-visible', true],
    ]);
    const state = await on.ipc.get('developer:get-state')();
    assert.equal(state.captureVisible, true);
    assert.equal(state.version, '1.0.16');
    assert.equal(state.dataFolder, 'C:\\data\\hintio-config');

    // Anything but true hides it again.
    assert.equal((await on.ipc.get('developer:set-capture-visible')({}, 'yes')).captureVisible, false);
    assert.deepEqual(on.methods.slice(-2), [
        ['setContentProtection', true],
        ['send', 'developer:capture-visible', false],
    ]);
    assert.equal((await on.ipc.get('developer:open-data-folder')()).success, true);
    assert.deepEqual(on.methods.at(-1), ['openPath', 'C:\\data\\hintio-config']);
});

test('a new window is hidden from screen capture even after developer mode showed the last one', async () => {
    const first = windowHarness([], { developerMode: true });
    await first.ipc.get('developer:set-capture-visible')({}, true);
    const next = windowHarness([], { developerMode: true });
    assert.deepEqual(next.methods.find(row => row[0] === 'setContentProtection'), ['setContentProtection', true]);
    assert.equal((await next.ipc.get('developer:get-state')()).captureVisible, false);
});

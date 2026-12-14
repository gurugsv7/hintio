const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

// The renderer imports developerTaps.js as an ES module; strip the keyword to run it here.
function loadTaps(hintio) {
    const source = fs.readFileSync(require.resolve('../src/utils/developerTaps.js'), 'utf8').replace(/^export /gm, '');
    const context = vm.createContext({ hintio, Date });
    vm.runInContext(source, context);
    return context;
}

test('seven taps in a row unlock developer mode, and a pause starts the count again', () => {
    const context = loadTaps({});
    const { createTapCounter } = context;
    assert.equal(vm.runInContext('DEVELOPER_TAPS', context), 7);
    let clock = 0;
    const tap = createTapCounter({ now: () => clock });

    for (let i = 1; i <= 6; i++) {
        clock += 300;
        assert.deepEqual({ ...tap() }, { unlocked: false, remaining: 7 - i });
    }
    clock += 300;
    assert.equal(tap().unlocked, true);

    // The count restarts after unlocking, and after a pause longer than the gap.
    clock += 300;
    assert.equal(tap().remaining, 6);
    clock += 300;
    assert.equal(tap().remaining, 5);
    clock += 2000;
    assert.equal(tap().remaining, 6);
});

test('tap messages stay quiet at first, then count down', () => {
    const { tapMessage } = loadTaps({});
    assert.equal(tapMessage({ unlocked: false, remaining: 6 }, false), '');
    assert.equal(tapMessage({ unlocked: false, remaining: 5 }, false), '');
    assert.equal(tapMessage({ unlocked: false, remaining: 4 }, false), '4 taps away from developer mode.');
    assert.equal(tapMessage({ unlocked: false, remaining: 1 }, false), '1 tap away from developer mode.');
    assert.match(tapMessage({ unlocked: true, remaining: 0 }, false), /^Developer mode is on/);
    assert.equal(tapMessage({ unlocked: false, remaining: 6 }, true), '');
    assert.match(tapMessage({ unlocked: false, remaining: 3 }, true), /already on/);
});

test('the seventh tap saves developer mode once, and a failed save says so', async () => {
    const saved = [];
    let succeed = true;
    const { createTapCounter, handleDeveloperTap } = loadTaps({
        storage: {
            updatePreference: async (key, value) => {
                saved.push([key, value]);
                return { success: succeed };
            },
        },
    });
    let clock = 0;
    const counter = createTapCounter({ now: () => (clock += 100) });
    for (let i = 0; i < 6; i++) assert.equal((await handleDeveloperTap(counter, false)).enabled, false);
    const unlocked = await handleDeveloperTap(counter, false);
    assert.equal(unlocked.enabled, true);
    assert.deepEqual(saved, [['developerMode', true]]);

    // Already on: tapping again saves nothing.
    for (let i = 0; i < 7; i++) await handleDeveloperTap(counter, true);
    assert.equal(saved.length, 1);

    succeed = false;
    for (let i = 0; i < 6; i++) await handleDeveloperTap(counter, false);
    assert.deepEqual({ ...(await handleDeveloperTap(counter, false)) }, { enabled: false, message: 'Could not turn on developer mode.' });
});

test('developer mode is a saved preference that starts off and only takes true or false', () => {
    const storage = require('../src/storage');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hintio-developer-'));
    try {
        storage.configureStorageRoot(root);
        assert.equal(storage.getPreferences().developerMode, false);
        storage.updatePreference('developerMode', true);
        assert.equal(storage.getPreferences().developerMode, true);
        assert.throws(() => storage.updatePreference('developerMode', 'yes'));
        assert.equal(storage.getPreferences().developerMode, true);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

// Stage 1: the repo's own checks, plus wiring that only fails at runtime.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assert } = require('../lib/harness');

const root = path.resolve(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const allJs = dir =>
    fs
        .readdirSync(path.join(root, dir), { recursive: true })
        .filter(f => f.endsWith('.js'))
        .map(f => path.join(dir, f));

function channelSet(source, name) {
    const block = source.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
    if (!block) throw new Error(`preload.js: ${name} not found`);
    return new Set([...block[1].matchAll(/'([^']+)'/g)].map(m => m[1]));
}

async function run(audit) {
    await audit.check(
        'every source file parses',
        () => {
            const r = spawnSync(process.execPath, ['scripts/check-syntax.js'], { cwd: root, encoding: 'utf8' });
            assert(r.status === 0, (r.stdout + r.stderr).trim().slice(-1500));
            return r.stdout.trim().split('\n').at(-1);
        },
        { timeoutMs: 60_000 }
    );

    await audit.check(
        'unit tests (npm test)',
        () => {
            const files = fs
                .readdirSync(path.join(root, 'test'))
                .filter(f => f.endsWith('.test.js'))
                .map(f => path.join('test', f));
            const r = spawnSync(process.execPath, ['--test', ...files], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
            const out = r.stdout + r.stderr;
            const count = k => Number(out.match(new RegExp(`ℹ ${k} (\\d+)`))?.[1] || 0);
            const failed = out
                .split('\n')
                .filter(l => /^\s*✖/.test(l))
                .slice(0, 15);
            audit.metric('unit tests', count('tests'), 'tests');
            assert(r.status === 0 && count('fail') === 0, `${count('fail')} of ${count('tests')} failed:\n${failed.join('\n')}`);
            return `${count('pass')} of ${count('tests')} passed`;
        },
        { timeoutMs: 300_000 }
    );

    // A channel missing from preload.js throws in the window; a handler nobody registered
    // leaves an invoke hanging or rejecting. Neither shows up until someone clicks it.
    const preload = read('src/preload.js');
    const invokeAllowed = channelSet(preload, 'invokeChannels');
    const sendAllowed = channelSet(preload, 'sendChannels');
    const receiveAllowed = channelSet(preload, 'receiveChannels');
    const mainFiles = ['src/index.js', ...allJs('src/utils')].filter(f => !/renderer\.js$/.test(f));
    const rendererFiles = ['src/utils/renderer.js', ...allJs('src/components')];
    const mainSource = mainFiles.map(read).join('\n');
    const rendererSource = rendererFiles.map(read).join('\n');
    const handled = new Set([...mainSource.matchAll(/ipcMain\.(?:handle|on|once)\(\s*'([^']+)'/g)].map(m => m[1]));
    const sentToWindow = new Set([...mainSource.matchAll(/(?:sendToRenderer|webContents\.send|sendToWindow)\(\s*'([^']+)'/g)].map(m => m[1]));
    const invokedByWindow = new Set([...rendererSource.matchAll(/(?:ipcRenderer|electronAPI)\.invoke\(\s*'([^']+)'/g)].map(m => m[1]));
    const sentByWindow = new Set([...rendererSource.matchAll(/(?:ipcRenderer|electronAPI)\.send\(\s*'([^']+)'/g)].map(m => m[1]));
    const listenedByWindow = new Set([...rendererSource.matchAll(/(?:ipcRenderer|electronAPI)\.on\(\s*'([^']+)'/g)].map(m => m[1]));

    await audit.check('every channel the window invokes is allowed and handled', () => {
        const problems = [];
        for (const c of invokedByWindow) {
            if (!invokeAllowed.has(c)) problems.push(`${c}: not in preload invokeChannels (throws in the window)`);
            if (!handled.has(c)) problems.push(`${c}: no ipcMain handler`);
        }
        for (const c of sentByWindow) {
            if (!sendAllowed.has(c)) problems.push(`${c}: not in preload sendChannels`);
            if (!handled.has(c)) problems.push(`${c}: no ipcMain listener`);
        }
        assert(!problems.length, problems.join('\n'));
        return `${invokedByWindow.size} invoke + ${sentByWindow.size} send channels`;
    });

    await audit.check('every message the app sends to the window can reach it', () => {
        const problems = [];
        for (const c of sentToWindow) {
            if (!receiveAllowed.has(c)) problems.push(`${c}: sent by the app but not in preload receiveChannels (silently dropped)`);
            else if (!listenedByWindow.has(c)) problems.push(`${c}: allowed but nothing in the window listens`);
        }
        assert(!problems.length, problems.join('\n'));
        return `${sentToWindow.size} channels`;
    });

    await audit.check('no allowed channel is left without a handler', () => {
        const orphans = [...invokeAllowed].filter(c => !handled.has(c));
        if (orphans.length) audit.finding(`preload allows invoke channels with no handler: ${orphans.join(', ')}`);
        return orphans.length ? `${orphans.length} unused` : 'none';
    });

    await audit.check(
        'production dependencies have no known high or critical vulnerabilities',
        () => {
            const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['audit', '--omit=dev', '--json'], {
                cwd: root,
                encoding: 'utf8',
                shell: process.platform === 'win32',
                timeout: 90_000,
            });
            let report;
            try {
                report = JSON.parse(r.stdout);
            } catch {
                return 'npm audit unavailable (offline?)';
            }
            const v = report.metadata?.vulnerabilities || {};
            const names = Object.entries(report.vulnerabilities || {})
                .filter(([, x]) => ['high', 'critical'].includes(x.severity))
                .map(([n, x]) => `${n} (${x.severity})`);
            if ((v.moderate || 0) + (v.low || 0)) audit.finding(`npm audit: ${v.moderate || 0} moderate, ${v.low || 0} low in production dependencies`);
            assert(!names.length, names.join(', '));
            return `high ${v.high || 0}, critical ${v.critical || 0}`;
        },
        { timeoutMs: 120_000 }
    );

    await audit.check('release files agree on the version', () => {
        const version = require(path.join(root, 'package.json')).version;
        const lock = JSON.parse(read('package-lock.json')).version;
        assert(lock === version, `package-lock.json says ${lock}, package.json says ${version}`);
        return version;
    });
}

module.exports = { run };

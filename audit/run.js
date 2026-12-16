#!/usr/bin/env node
// Hintio full audit. See audit/README.md.
//   npm run audit                      every stage
//   npm run audit -- --offline         no network, no AI calls, no windows
//   npm run audit -- --only=ui,app     chosen stages
//   npm run audit -- --skip=app        all but these
//   npm run audit -- --no-sound        app stage without playing audio out loud
//   npm run audit -- --full-speech     every accent, noise and language (uses more speech allowance)
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Audit } = require('./lib/harness');
const { readQaKey } = require('./lib/qa-key');

const STAGES = [
    { id: 'static', title: 'Syntax check and unit tests', live: false },
    { id: 'ui', title: 'Every screen and control, headless', live: false },
    { id: 'runtime-offline', title: 'Session engine against a fake gateway with failures', live: false },
    { id: 'gateway-live', title: 'Live gateway: keys, sessions, speech, answers, limits', live: true },
    { id: 'runtime-live', title: 'Session engine with real speech and real answers', live: true },
    { id: 'app', title: 'The real app window: onboarding, key, speakers, mic, shortcuts', live: true },
];

function parseArgs(argv) {
    const args = { only: null, skip: new Set(), offline: false, sound: true, verbose: false };
    for (const a of argv) {
        if (a.startsWith('--only=')) args.only = new Set(a.slice(7).split(',').filter(Boolean));
        else if (a.startsWith('--skip=')) for (const s of a.slice(7).split(',')) args.skip.add(s);
        else if (a === '--offline') args.offline = true;
        else if (a === '--no-sound') args.sound = false;
        else if (a === '--full-speech') args.fullSpeech = true;
        else if (a === '--verbose') args.verbose = true;
        else if (a === '--help' || a === '-h') args.help = true;
        else throw new Error(`Unknown option ${a}. Try --help.`);
    }
    return args;
}

function stamp() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function runStage(stage, outDir, env) {
    return new Promise(resolve => {
        const child = spawn(process.execPath, [path.join(__dirname, 'stage-runner.js'), stage.id, outDir], {
            stdio: 'inherit',
            env,
            windowsHide: true,
        });
        child.on('exit', code => resolve(code));
    });
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 8).join('\n').replace(/^\/\/ ?/gm, ''));
        console.log('\nStages: ' + STAGES.map(s => s.id).join(', '));
        return;
    }
    const root = path.resolve(__dirname, '..');
    const version = require(path.join(root, 'package.json')).version;
    const startedAt = new Date().toISOString();
    const outDir = path.join(root, 'out', 'audit', stamp());
    const audit = new Audit({ outDir });
    const qaKey = readQaKey();
    const selected = STAGES.filter(s => (!args.only || args.only.has(s.id)) && !args.skip.has(s.id));
    if (args.only) for (const id of args.only) if (!STAGES.some(s => s.id === id)) throw new Error(`No stage "${id}"`);

    console.log(`Hintio ${version} audit -> ${path.relative(root, outDir)}`);
    const env = {
        ...process.env,
        HINTIO_AUDIT_SOUND: args.sound ? '1' : '0',
        HINTIO_AUDIT_VERBOSE: args.verbose ? '1' : '0',
        HINTIO_AUDIT_FULL_SPEECH: args.fullSpeech ? '1' : '0',
        // Marks the app's and stages' gateway requests and error reports as audit traffic: stored, never sent to Telegram.
        HINTIO_AUDIT_RUN: '1',
    };
    if (qaKey) env.HINTIO_QA_KEY = qaKey;
    const ran = [];
    const started = Date.now();
    for (const stage of selected) {
        audit.stage = stage.id;
        if (stage.live && args.offline) {
            audit.skip(stage.title, 'offline run');
            continue;
        }
        if (stage.live && !qaKey) {
            audit.skip(stage.title, 'no QA key: set HINTIO_QA_KEY or create ~/.hintio-audit/qa-key.txt (see audit/README.md)');
            continue;
        }
        console.log(`\n== ${stage.id}: ${stage.title}`);
        const t0 = Date.now();
        const code = await runStage(stage, outDir, env);
        const file = path.join(outDir, `${stage.id}.json`);
        if (fs.existsSync(file)) {
            const part = JSON.parse(fs.readFileSync(file, 'utf8'));
            audit.results.push(...part.results);
            Object.assign(audit.metrics, part.metrics);
            audit.findings.push(...part.findings);
        }
        if (code !== 0 && !fs.existsSync(file)) {
            audit.results.push({ stage: stage.id, name: 'stage finished', status: 'fail', ms: Date.now() - t0, detail: `stage process exited with code ${code} before reporting` });
        }
        ran.push(stage.id);
    }
    const report = audit.write({ appVersion: version, startedAt, stages: ran, durationMs: Date.now() - started });
    const { pass, fail, skip } = report.counts;
    console.log(`\n${fail ? 'FAILED' : 'PASSED'}: ${pass} passed, ${fail} failed, ${skip} skipped in ${Math.round((Date.now() - started) / 1000)} s`);
    console.log(`Report: ${path.join(outDir, 'report.md')}`);
    if (fail) {
        for (const r of report.results.filter(r => r.status === 'fail')) console.log(`  - ${r.stage}: ${r.name}: ${r.detail.split('\n')[0].slice(0, 200)}`);
    }
    process.exitCode = fail ? 1 : 0;
}

main().catch(error => {
    console.error(error.message || error);
    process.exitCode = 2;
});

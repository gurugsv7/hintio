// Records every check of an audit run and writes the report.
const fs = require('node:fs');
const path = require('node:path');

// Writes straight to stdout: stages that run the app redirect console.* into the app log.
const out = line => process.stdout.write(line + '\n');

function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)} s`)), ms);
        }),
    ]).finally(() => clearTimeout(timer));
}

class Audit {
    constructor({ outDir, verbose = false }) {
        this.outDir = outDir;
        this.verbose = verbose;
        this.results = [];
        this.metrics = {};
        this.findings = [];
        this.stage = '';
        fs.mkdirSync(outDir, { recursive: true });
    }

    log(...args) {
        out(`  [${this.stage}] ` + args.join(' '));
    }

    // One check: passes if fn resolves, fails if it throws or runs past timeoutMs.
    // fn may return a short string, which is kept as the check's detail.
    async check(name, fn, { timeoutMs = 120_000 } = {}) {
        const started = Date.now();
        const entry = { stage: this.stage, name, status: 'pass', ms: 0, detail: '' };
        try {
            const detail = await withTimeout(Promise.resolve().then(fn), timeoutMs, name);
            if (typeof detail === 'string') entry.detail = detail;
        } catch (error) {
            entry.status = 'fail';
            entry.detail = String(error?.message || error).slice(0, 1500);
        }
        entry.ms = Date.now() - started;
        this.results.push(entry);
        const mark = entry.status === 'pass' ? 'ok  ' : 'FAIL';
        out(`  ${mark} ${name} (${(entry.ms / 1000).toFixed(1)} s)${entry.detail ? ' - ' + entry.detail.split('\n')[0].slice(0, 160) : ''}`);
        return entry.status === 'pass';
    }

    skip(name, reason) {
        this.results.push({ stage: this.stage, name, status: 'skip', ms: 0, detail: reason });
        out(`  skip ${name} - ${reason}`);
    }

    // A number worth tracking between runs, such as a latency.
    metric(name, value, unit = 'ms') {
        this.metrics[`${this.stage}.${name}`] = { value, unit };
    }

    // Something that works but deserves attention (not a failure).
    finding(text) {
        this.findings.push({ stage: this.stage, text });
        out(`  note ${text}`);
    }

    counts() {
        const c = { pass: 0, fail: 0, skip: 0 };
        for (const r of this.results) c[r.status]++;
        return c;
    }

    write(meta) {
        const counts = this.counts();
        const report = { ...meta, counts, results: this.results, metrics: this.metrics, findings: this.findings };
        fs.writeFileSync(path.join(this.outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
        const lines = [
            `# Hintio audit ${meta.startedAt}`,
            '',
            `App ${meta.appVersion} | stages: ${meta.stages.join(', ')} | ${counts.pass} passed, ${counts.fail} failed, ${counts.skip} skipped | ${Math.round(meta.durationMs / 1000)} s`,
            '',
        ];
        const failed = this.results.filter(r => r.status === 'fail');
        if (failed.length) {
            lines.push('## Failed', '');
            for (const r of failed) lines.push(`- **${r.stage}: ${r.name}**  `, `  ${r.detail.replace(/\n/g, '\n  ')}`);
            lines.push('');
        }
        if (this.findings.length) {
            lines.push('## Worth a look', '');
            for (const f of this.findings) lines.push(`- ${f.stage}: ${f.text}`);
            lines.push('');
        }
        if (Object.keys(this.metrics).length) {
            lines.push('## Numbers', '', '| Metric | Value |', '| --- | --- |');
            for (const [k, v] of Object.entries(this.metrics)) lines.push(`| ${k} | ${v.value}${v.unit ? ' ' + v.unit : ''} |`);
            lines.push('');
        }
        lines.push('## Every check', '', '| Stage | Check | Result | Time | Detail |', '| --- | --- | --- | --- | --- |');
        for (const r of this.results) {
            const detail = r.detail.split('\n')[0].replace(/\|/g, '/').slice(0, 140);
            lines.push(`| ${r.stage} | ${r.name.replace(/\|/g, '/')} | ${r.status} | ${(r.ms / 1000).toFixed(1)} s | ${detail} |`);
        }
        fs.writeFileSync(path.join(this.outDir, 'report.md'), lines.join('\n') + '\n');
        return report;
    }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Waits until test() returns something truthy; returns that value.
async function waitFor(test, { timeoutMs = 30_000, intervalMs = 100, label = 'condition' } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const value = await test();
        if (value) return value;
        if (Date.now() > deadline) throw new Error(`Waited ${Math.round(timeoutMs / 1000)} s for ${label}`);
        await sleep(intervalMs);
    }
}

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

module.exports = { Audit, sleep, waitFor, assert, withTimeout };

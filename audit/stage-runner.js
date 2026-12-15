// Runs one audit stage in its own process and writes <outDir>/<stage>.json.
const fs = require('node:fs');
const path = require('node:path');
const { Audit } = require('./lib/harness');

async function main() {
    const [id, outDir] = process.argv.slice(2);
    const stage = require(path.join(__dirname, 'stages', `${id}.js`));
    const audit = new Audit({ outDir, verbose: process.env.HINTIO_AUDIT_VERBOSE === '1' });
    audit.stage = id;
    // Anything that escapes the app's own error handling is a failure, not a crash of the audit.
    process.on('unhandledRejection', error => {
        audit.results.push({ stage: id, name: 'no unhandled promise rejections', status: 'fail', ms: 0, detail: String(error?.stack || error).slice(0, 1500) });
    });
    process.on('uncaughtException', error => {
        audit.results.push({ stage: id, name: 'no uncaught exceptions', status: 'fail', ms: 0, detail: String(error?.stack || error).slice(0, 1500) });
    });
    const ctx = {
        outDir,
        qaKey: process.env.HINTIO_QA_KEY || '',
        sound: process.env.HINTIO_AUDIT_SOUND !== '0',
        logFile: path.join(outDir, `${id}-app.log`),
    };
    try {
        await stage.run(audit, ctx);
    } catch (error) {
        audit.results.push({ stage: id, name: 'stage ran to the end', status: 'fail', ms: 0, detail: String(error?.stack || error).slice(0, 1500) });
    }
    fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify({ results: audit.results, metrics: audit.metrics, findings: audit.findings }, null, 2));
    // Stages leave app timers behind on purpose (the app's own); end the process here.
    process.exit(0);
}

main();

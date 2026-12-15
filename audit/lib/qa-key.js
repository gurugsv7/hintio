// The access key the live stages use. Never a customer's key: starting a session on a key
// ends any other session on it. Kept outside the repo so it is never committed or synced.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function qaKeyPath() {
    return process.env.HINTIO_QA_KEY_FILE || path.join(os.homedir(), '.hintio-audit', 'qa-key.txt');
}

function readQaKey() {
    if (process.env.HINTIO_QA_KEY) return process.env.HINTIO_QA_KEY.trim();
    try {
        return fs.readFileSync(qaKeyPath(), 'utf8').trim();
    } catch {
        return '';
    }
}

module.exports = { readQaKey, qaKeyPath };

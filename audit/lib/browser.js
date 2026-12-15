// Starts a headless Chromium for UI checks without downloading anything:
// Playwright's own build if installed, else any installed Playwright headless shell, else Microsoft Edge.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

function installedShells() {
    const base = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
    if (!fs.existsSync(base)) return [];
    return fs
        .readdirSync(base)
        .filter(d => /^chromium(_headless_shell)?-\d+$/.test(d))
        .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
        .flatMap(d => [
            path.join(base, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
            path.join(base, d, 'chrome-win', 'chrome.exe'),
            path.join(base, d, 'chrome-win64', 'chrome.exe'),
        ])
        .filter(f => fs.existsSync(f));
}

async function launchHeadless(extraArgs = []) {
    const tries = [];
    if (process.env.HINTIO_TEST_CHROMIUM) tries.push({ executablePath: process.env.HINTIO_TEST_CHROMIUM });
    tries.push({});
    for (const executablePath of installedShells()) tries.push({ executablePath });
    tries.push({ channel: 'msedge' });
    let lastError;
    for (const option of tries) {
        try {
            const browser = await chromium.launch({ headless: true, args: extraArgs, ...option });
            return { browser, using: option.executablePath ? path.basename(path.dirname(path.dirname(option.executablePath))) : option.channel || 'playwright chromium' };
        } catch (error) {
            lastError = error;
        }
    }
    throw new Error('No headless browser available: ' + String(lastError?.message).split('\n')[0]);
}

module.exports = { launchHeadless };

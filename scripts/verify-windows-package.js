const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const appDir = path.join(rootDir, 'out', 'Hintio-win32-x64');
const requiredEntries = ['Hintio.exe', 'ffmpeg.dll', 'd3dcompiler_47.dll', path.join('resources', 'app.asar')];
// Packages the app no longer uses. Finding them means the build picked up stale dependencies.
const removedPackages = ['onnxruntime-node', 'onnxruntime-web', '@huggingface', '@google', 'microsoft-cognitiveservices-speech-sdk', 'ollama'];

function main() {
    if (!fs.existsSync(appDir)) {
        console.error(`[verify] Missing packaged app directory: ${appDir}`);
        console.error('[verify] Run `npm run package:win` or `npm run make:win` first.');
        process.exit(1);
    }

    const failures = [];
    const missing = requiredEntries.filter(entry => !fs.existsSync(path.join(appDir, entry)));
    if (missing.length > 0) failures.push(`Missing packaged files:\n- ${missing.join('\n- ')}`);

    const asar = require('@electron/asar');
    const entries = asar.listPackage(path.join(appDir, 'resources', 'app.asar'));
    const stale = removedPackages.filter(name => entries.some(entry => entry.replace(/\\/g, '/').startsWith(`/node_modules/${name}`)));
    if (stale.length > 0) failures.push(`Unused packages were bundled:\n- ${stale.join('\n- ')}`);
    if (fs.existsSync(path.join(appDir, 'resources', 'app.asar.unpacked')))
        failures.push('Unexpected app.asar.unpacked folder: the app has no native modules.');

    if (failures.length > 0) {
        console.error('[verify] Windows package verification failed.');
        for (const failure of failures) console.error(`\n${failure}`);
        process.exit(1);
    }

    console.log('[verify] Windows package verification passed.');
    console.log(`[verify] Checked app directory: ${appDir}`);
}

main();

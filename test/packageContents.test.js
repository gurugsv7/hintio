const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { packagerConfig } = require('../forge.config');

// The engine pdf-parse loads when the caller does not choose one.
const pdfEngine = fs.readFileSync(require.resolve('pdf-parse/lib/pdf-parse.js'), 'utf8').match(/version: '(v[\d.]+)'/)[1];

test('desktop release excludes the website, local data, credentials, and development artifacts', () => {
    const ignored = file => packagerConfig.ignore.some(pattern => pattern.test(file));
    for (const file of [
        '/hintio-website',
        '/hintio-website/.env.local',
        '/design',
        '/src/data',
        '/src/profiles/customer.local.js',
        '/.env',
        '/.env.production',
        '/.git',
        '/supabase',
        '/test',
        '/scripts',
        '/audit',
        '/audit/.cache/speech/clip.pcm',
        '/node_modules/pdf-parse/test',
        '/node_modules/pdf-parse/lib/pdf.js/v2.0.550',
        '/signing.pfx',
    ]) {
        assert.equal(ignored(file), true, `${file} must not ship`);
    }
    for (const file of [
        '/src/index.js',
        '/src/preload.js',
        '/src/storage.js',
        '/src/components/app/HintioApp.js',
        '/node_modules/dotenv/lib/main.js',
        '/node_modules/pdf-parse/lib/pdf-parse.js',
        '/node_modules/pdf-parse/lib/pdf.js',
        `/node_modules/pdf-parse/lib/pdf.js/${pdfEngine}/build/pdf.js`,
        '/src/assets/logo.ico',
        '/package.json',
        '/LICENSE',
    ]) {
        assert.equal(ignored(file), false, `${file} is required by the app`);
    }
});

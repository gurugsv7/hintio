const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('the Windows installer shows no loading animation', () => {
    const config = require('../forge.config');
    const squirrel = config.makers.find(m => m.name === '@electron-forge/maker-squirrel');
    const gifPath = squirrel.config.loadingGif;
    assert.equal(gifPath, path.join(__dirname, '..', 'packaging', 'windows', 'installer-loading.gif'));

    const gif = fs.readFileSync(gifPath);
    assert.equal(gif.subarray(0, 6).toString('latin1'), 'GIF89a');
    assert.equal(gif.readUInt16LE(6), 1, 'one pixel wide');
    assert.equal(gif.readUInt16LE(8), 1, 'one pixel high');

    // The graphic control extension marks colour 0 transparent, and the only pixel uses colour 0.
    const gce = gif.indexOf(Buffer.from([0x21, 0xf9, 0x04]));
    assert.ok(gce > 0, 'has a graphic control extension');
    assert.equal(gif[gce + 3] & 1, 1, 'transparency is on');
    assert.equal(gif[gce + 6], 0, 'colour 0 is transparent');
    // LZW data: clear code, colour 0, end code; then the GIF trailer.
    assert.deepEqual([...gif.subarray(-6)], [0x02, 0x02, 0x44, 0x01, 0x00, 0x3b], 'the only pixel is colour 0');

    assert.ok(config.packagerConfig.ignore.some(pattern => pattern.test('/packaging/windows/installer-loading.gif')), 'stays out of the app package');
});

test('the Windows installer file carries the Hintio icon', () => {
    const config = require('../forge.config');
    const squirrel = config.makers.find(m => m.name === '@electron-forge/maker-squirrel');
    assert.equal(squirrel.config.setupIcon, path.join(__dirname, '..', 'src', 'assets', 'logo.ico'));
    assert.ok(fs.existsSync(squirrel.config.setupIcon));
});

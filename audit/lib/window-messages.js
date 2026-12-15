// The window's own wording for key errors, taken from src/utils/renderer.js so live replies can be
// checked against what a customer would actually read.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let parse = null;
function accessTokenMessage(errorText) {
    if (!parse) {
        const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'utils', 'renderer.js'), 'utf8');
        const fn = source.match(/function parseAccessTokenErrorMessage\([\s\S]*?\r?\n}\r?\n/);
        if (!fn) throw new Error('parseAccessTokenErrorMessage not found in renderer.js');
        parse = vm.runInNewContext(`(${fn[0]})`);
    }
    return parse(errorText);
}

module.exports = { accessTokenMessage };

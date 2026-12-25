const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const roots = ['src', 'scripts', 'test'];
const excludedDirectories = new Set(['assets', 'data']);

function collectJavaScript(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        if (entry.isDirectory() && excludedDirectories.has(entry.name)) return [];
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) return collectJavaScript(fullPath);
        return entry.isFile() && entry.name.endsWith('.js') ? [fullPath] : [];
    });
}

const files = roots.flatMap(root => collectJavaScript(path.join(repoRoot, root)));
const failures = [];

// Compiles the file the way Node loads a CommonJS module, without running it.
function parsesAsCommonJS(filePath) {
    try {
        vm.compileFunction(fs.readFileSync(filePath, 'utf8'), ['exports', 'require', 'module', '__filename', '__dirname']);
        return true;
    } catch {
        return false;
    }
}

for (const filePath of files) {
    // Starting Node for every file is slow, so only ES modules and broken files get a full check.
    if (parsesAsCommonJS(filePath)) continue;
    const result = spawnSync(process.execPath, ['--check', filePath], { encoding: 'utf8' });
    if (result.status !== 0) failures.push(`${path.relative(repoRoot, filePath)}\n${result.stderr || result.stdout}`);
}

if (failures.length > 0) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
} else {
    console.log(`Syntax checked ${files.length} JavaScript files.`);
}

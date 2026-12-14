const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// The renderer imports this as an ES module; strip the keyword to run it here.
const source = fs.readFileSync(require.resolve('../src/utils/answerMarkers.js'), 'utf8').replace(/^export /gm, '');
const context = vm.createContext({});
vm.runInContext(source, context);
const { cleanAnswer, cleanSavedAnswer } = context;

const answer = 'Multiply by the quantity.\n\n===CODE_ISSUE_START===\n- qty is ignored\n===CODE_ISSUE_END===\n';

test('no marker text is ever visible while an answer streams in', () => {
    for (let length = 1; length <= answer.length; length++) {
        for (const keepDiagnosis of [false, true]) {
            const shown = cleanAnswer(answer.slice(0, length), { keepDiagnosis }).text;
            assert.ok(!/===|CODE_ISSUE/.test(shown), `after ${length} characters: ${JSON.stringify(shown)}`);
        }
    }
});

test('the finished answer hides the block, or keeps its contents for a debug screenshot', () => {
    assert.equal(cleanAnswer(answer).text, 'Multiply by the quantity.');
    const debug = cleanAnswer(answer, { keepDiagnosis: true });
    assert.equal(debug.text, 'Multiply by the quantity.\n\n\nDebug Fix Details:\n- qty is ignored');
    assert.equal(debug.diagnosis, '- qty is ignored');
});

test('comparisons in code and layout hints are handled', () => {
    assert.equal(cleanAnswer('if (a === b) return;').text, 'if (a === b) return;');
    assert.equal(cleanAnswer('a ===').text, 'a ===');
    assert.equal(cleanAnswer('Hello\n===LAYOUT:left===\nthere').text, 'Hello\nthere');
    assert.equal(cleanAnswer('Hello\n===LAYOUT:le').text, 'Hello');
});

test('saved history shows a diagnosis that was the whole answer', () => {
    assert.equal(cleanSavedAnswer(answer), 'Multiply by the quantity.');
    assert.equal(cleanSavedAnswer('===CODE_ISSUE_START===\n- qty is ignored\n===CODE_ISSUE_END==='), 'Debug Fix Details:\n- qty is ignored');
});

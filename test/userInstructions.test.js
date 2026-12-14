const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { splitUserContext, userInstructionsBlock } = require('../src/utils/userInstructions');
const { getSystemPrompt } = require('../src/utils/prompts');

const RULE = 'During code answers, give it with explanation. Draw a diagram for infra questions.';

test('AI Context text is separated from the resume', () => {
    assert.deepEqual(splitUserContext(`${RULE}\n\n--- Resume ---\nFive years at Acme`), { instructions: RULE, resume: 'Five years at Acme' });
    assert.deepEqual(splitUserContext('--- Resume ---\nOnly a resume'), { instructions: '', resume: 'Only a resume' });
    assert.equal(userInstructionsBlock('--- Resume ---\nOnly a resume'), '');
});

test('every profile prompt ends with the user instructions, marked as overriding the format', () => {
    for (const profile of ['interview', 'technical-interview', 'exam', 'sales', 'meeting', 'negotiation']) {
        const prompt = getSystemPrompt(profile, RULE);
        assert.ok(prompt.endsWith(userInstructionsBlock(RULE)), profile);
        assert.match(prompt, /follow it over every format and length rule above/);
    }
    assert.ok(!getSystemPrompt('exam', '').includes("USER'S OWN INSTRUCTIONS"));
});

test('spoken, typed and screenshot routes all add the block last', () => {
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.match(runtime, /never long paragraphs\.\*\*\$\{ownBlock\}`/);
    assert.match(runtime, /\$\{String\(prompt \|\| ''\)\}\$\{userInstructionsBlock\(currentCustomPrompt\)\}`/);
    assert.match(runtime, /systemPrompt = systemPrompt\.replace\(ownBlock, ''\) \+ ownBlock/);
});

test('the code checker keeps explanations', () => {
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.ok(!runtime.includes('Return only the final code/answer text with no explanation.'));
    assert.match(runtime, /keeping its explanation, diagrams and wording exactly as they are/);
});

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
    assert.match(runtime, /ask for something else\. Blank lines between parts\.\*\*\$\{ownBlock\}`/);
    assert.match(runtime, /\$\{String\(prompt \|\| ''\)\}\$\{screenSettingsLine\(describeSpokenLanguage\(currentLanguage\), currentInterviewDomain\)\}\$\{userInstructionsBlock\(currentCustomPrompt\)\}`/);
    assert.match(runtime, /systemPrompt = systemPrompt\.replace\(ownBlock, ''\) \+ ownBlock/);
});

test('the code checker keeps explanations', () => {
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.ok(!runtime.includes('Return only the final code/answer text with no explanation.'));
    assert.match(runtime, /keeping its explanation, diagrams and wording exactly as they are/);
});

test('a length request in AI Context is honoured and its paragraphs are not split', () => {
    assert.match(userInstructionsBlock('Give long answers in full paragraphs.'), /if it asks for long answers, full paragraphs or more detail, write them that way/);
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.match(runtime, /isInterview && !userInstructionsBlock\(currentCustomPrompt\) \? formatInterviewAnswer/);
});

test('each question also carries the AI Context reminder', () => {
    const { userInstructionsReminder } = require('../src/utils/userInstructions');
    assert.equal(userInstructionsReminder(''), '');
    assert.match(userInstructionsReminder('Use full paragraphs.'), /Answer the way my AI Context says[\s\S]*Use full paragraphs\./);
    const runtime = fs.readFileSync(path.join(__dirname, '../src/utils/providerRuntime.js'), 'utf8');
    assert.match(runtime, /content: transcription\.trim\(\) \+ userInstructionsReminder\(currentCustomPrompt\)/);
    assert.match(runtime, /\[\.\.\.userContent, \{ type: 'text', text: userInstructionsReminder\(currentCustomPrompt\)\.trim\(\) \}\]/);
});

test('screenshot answers get the chosen language and field', () => {
    const { screenSettingsLine } = require('../src/utils/userInstructions');
    assert.equal(screenSettingsLine('natural spoken English', ''), '');
    assert.match(screenSettingsLine('natural spoken hi-in', 'Backend engineering'), /Write explanations in hi-in\. Never translate code[\s\S]*field is Backend engineering/);
});

test('a long AI Context plus a resume still fits the 16,000-character session limit', () => {
    const vm = require('node:vm');
    const src = fs.readFileSync(path.join(__dirname, '../src/utils/renderer.js'), 'utf8');
    const start = src.indexOf('const MAX_COMBINED_CONTEXT');
    const end = src.indexOf('function deriveSessionLimitMs', start);
    const build = vm.runInNewContext(src.slice(start, end) + '\nbuildCombinedContext');
    for (const [c, r] of [[9000, 20000], [30000, 0], [30000, 30000], [100, 100]]) {
        const out = build({ customPrompt: 'c'.repeat(c), resumeText: 'r'.repeat(r) });
        assert.ok(out.length <= 16000, `${c}+${r} gave ${out.length}`);
        assert.ok(out.startsWith('c'));
    }
    assert.equal(build({ customPrompt: 'Explain code.', resumeText: 'Five years at Acme' }), 'Explain code.\n\n--- Resume ---\nFive years at Acme');
});

test('answers do not end with unasked-for practice questions', () => {
    const exam = getSystemPrompt('exam', '');
    assert.ok(!/offer one practice question/i.test(exam));
    assert.match(exam, /Do not add practice questions/);
});

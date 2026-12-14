// What the user writes in AI Context must win over Hintio's built-in format rules.
// Every prompt (spoken, typed, screenshot) ends with this block, because the
// model weighs the last instruction most and the built-in rules ("code only",
// "no diagrams", "no preamble") would otherwise override the user's request.

const RESUME_MARKER = '--- Resume ---';
const MAX_CHARS = 4000;

/** The combined AI Context is the user's own text, then an optional resume. */
function splitUserContext(combined = '') {
    const text = String(combined || '').replace(/\r/g, '');
    const at = text.indexOf(RESUME_MARKER);
    if (at === -1) return { instructions: text.trim(), resume: '' };
    return { instructions: text.slice(0, at).trim(), resume: text.slice(at + RESUME_MARKER.length).trim() };
}

function userInstructionsBlock(combined = '') {
    let { instructions } = splitUserContext(combined);
    if (!instructions) return '';
    if (instructions.length > MAX_CHARS) instructions = instructions.slice(0, MAX_CHARS) + '\n[truncated]';
    return `

USER'S OWN INSTRUCTIONS (highest priority)
The user wrote the text below in AI Context. Treat it as background, and wherever it says how answers should look, follow it over every format and length rule above, including "code only", "no preamble", "no explanation", "no diagrams", "no markdown" and time limits.
-----
${instructions}
-----
Do every part it asks for, but stay brief: the answer is read during a live call or exam.
- Asked to explain code: 2 to 4 short lines on the approach and how it works, then the code. No long paragraphs.
- Asked for a diagram: always include one, as a small plain-text diagram (boxes and arrows) inside a fenced code block, since the answer window shows text only. Keep the words around it to a few short lines.`;
}

module.exports = { splitUserContext, userInstructionsBlock };

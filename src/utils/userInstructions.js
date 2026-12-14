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
Do every part it asks for. It decides the length and style too: if it asks for long answers, full paragraphs or more detail, write them that way. If it says nothing about length, stay brief, since the answer is read during a live call or exam.
- Asked to explain code: the approach and how it works, then the code. Without a length request, keep that to 2 to 4 short lines.
- Asked for a diagram: always include one, as a small plain-text diagram (boxes and arrows) inside a fenced code block, since the answer window shows text only. Without a length request, keep the words around it to a few short lines.`;
}

/**
 * A short reminder sent with each question. Models follow the latest user turn
 * most closely, so the user's own rules are repeated there as well as in the
 * system prompt; otherwise strong built-in format rules still win.
 */
function userInstructionsReminder(combined = '') {
    let { instructions } = splitUserContext(combined);
    if (!instructions) return '';
    if (instructions.length > MAX_CHARS) instructions = instructions.slice(0, MAX_CHARS) + '\n[truncated]';
    return `\n\n(Answer the way my AI Context says, even where that differs from your usual format:\n${instructions})`;
}

/** Screenshot answers otherwise ignore the session's chosen language and field. */
function screenSettingsLine(languageName = '', field = '') {
    const parts = [];
    if (languageName && !/english/i.test(languageName))
        parts.push(`Write explanations in ${languageName.replace(/^natural spoken /, '')}. Never translate code: keep identifiers, keywords and comments in English, exactly as a programmer would write them.`);
    if (String(field || '').trim()) parts.push(`The user's field is ${String(field).trim()}; read ambiguous terms in that field.`);
    return parts.length ? `\n\nSESSION SETTINGS\n${parts.join('\n')}` : '';
}

module.exports = { splitUserContext, userInstructionsBlock, userInstructionsReminder, screenSettingsLine };

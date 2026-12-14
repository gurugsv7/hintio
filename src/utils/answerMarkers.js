// The model wraps code diagnoses and layout hints in ===MARKERS===. They are instructions for the app,
// never text for the user, including while an answer is still streaming and a marker is only half there.
const START = '===CODE_ISSUE_START===';
const END = '===CODE_ISSUE_END===';
const HEADING = 'Debug Fix Details:';

// Drops a last line that is the beginning of a marker, such as "===CODE_ISS".
function withoutPartialMarker(text) {
    const cut = text.lastIndexOf('\n') + 1;
    const last = text.slice(cut).trim().toUpperCase();
    const partial = last.startsWith('===') && [START, END, '===LAYOUT:'].some(marker => marker.startsWith(last) || last.startsWith('===LAYOUT:'));
    return partial ? text.slice(0, cut) : text;
}

/**
 * @param {string} text the answer so far
 * @param {{keepDiagnosis?: boolean}} options keep the diagnosis inside the markers (debug screenshots)
 * @returns {{text: string, diagnosis: string}}
 */
export function cleanAnswer(text, { keepDiagnosis = false } = {}) {
    let cleaned = withoutPartialMarker(String(text || '')).replace(/\n?===LAYOUT:[a-z-]+===\n?/gi, '\n');
    let diagnosis = '';
    // A block runs to its end marker, or to the end of the text while that marker has not arrived.
    cleaned = cleaned.replace(/\n?===CODE_ISSUE_START===([\s\S]*?)(?:===CODE_ISSUE_END===\n?|$)/gi, (_, body) => {
        diagnosis = body.trim();
        return keepDiagnosis && diagnosis ? `\n\n${HEADING}\n${diagnosis}\n\n` : '';
    });
    cleaned = cleaned.replace(/\n?===CODE_ISSUE_END===\n?/gi, '\n');
    return { text: cleaned.trim(), diagnosis };
}

// Saved answers have no record of the screenshot mode: if the diagnosis was the whole answer, show it.
export function cleanSavedAnswer(text) {
    const plain = cleanAnswer(text);
    return plain.text || (plain.diagnosis ? cleanAnswer(text, { keepDiagnosis: true }).text : '');
}

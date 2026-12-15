// Decides when the other person has finished speaking, and exactly what to answer.
//
// Speech-to-text hands over a piece every time the speaker pauses. A real question often
// arrives as several pieces: "So in your last project you used Kafka." (pause) "Why Kafka?",
// a sales pitch with a dozen sentences and one question at the end, or "How would you scale
// this?" (pause) "Assume ten million users." The rules below keep all of that together:
//
// - A piece is answered only once the speaker has been quiet for long enough, measured from
//   when they actually stopped talking. A finished question waits 1 s. A sentence that trails
//   off ("how about", "and", "...") waits 2.6 s, because they are clearly not done.
// - Statements are not answered on their own. They are held as context and sent with the
//   question that follows, so the answer knows what "this" or "it" means.
// - Anything said soon after a question (within 6 s of silence) belongs to that question: the
//   whole thing is re-answered in the same window instead of opening a second one.

const MIN_TURN_WORDS = 2;
const MIN_MEANINGFUL_WORDS = 2;
const QUESTION_LEAD_PATTERN = /^(what|why|how|when|where|who|which|can|could|would|do|does|did|is|are|was|were|should|will|have|has)\b/;
const PROMPT_LEAD_PATTERN =
    /^(tell me|tell us|walk me through|take me through|talk me through|run me through|explain|describe|compare|implement|write|build|design|solve|give me|can you|could you|would you|let s|lets|let us|move on|next question|now |suppose|imagine|consider|sell me|pitch me|convince me|help me|share)\b/;
// "I want your view on the Q3 numbers", "I'd love to hear your thoughts", "I need your input".
const REQUEST_CUE_PATTERN =
    /\b(your|ur) (view|views|take|thoughts|thought|opinion|input|perspective|read|advice|recommendation|feedback|suggestion|suggestions|honest take)\b|\b(thoughts on|hear your|hear what you|sell me|convince me|pitch me|run me through|elaborate|clarify|go deeper|what about|how about)\b|\b(wanted to ask|want to ask|wanted to know|want to know|like to know|was wondering|i wonder|curious (about|to know|how|why|what)|quick question|one question|my question is|can i ask)\b/;
const COMPARISON_STYLE_PATTERNS = [
    /\b(flexbox|grid)\b.*\b(vs|versus|or)\b.*\b(flexbox|grid)\b/,
    /\b(which one|which)\b.*\b(better|best|prefer|recommended)\b/,
    /\b(when|where) (should|do) i use\b.*\b(flexbox|grid|memo|memoization|callback)\b/,
    /\b(difference between|compare|comparison between)\b/,
    /\b(choose|pick|use|go with|opt for)\b.*\b(flexbox|grid|memo|memoization|callback)\b/,
];
const DECISION_STYLE_PATTERNS = [
    /\b(which|what)\b.*\b(should|could|would|can)\b.*\b(i|we|you)\b/,
    /\b(should|could|would|can)\b.*\b(i|we|you)\b.*\b(choose|pick|use|go with|opt for|recommend|prefer)\b/,
    /\b(which|what)\b.*\b(better|best|recommended|prefer)\b/,
    /\b(compare|difference between|between|versus|vs)\b/,
    /\b(help me decide|suggest|recommend|advise)\b/,
];
const FILLER_WORDS = new Set(['huh', 'yeah', 'yep', 'nope', 'okay', 'ok', 'right', 'like', 'guru']);
const FILLER_PATTERN = /^(a+h+|u+m+|u+h+|h+m+|m+|e+r+m*|o+h+|e+h+)$/;

function normalizeTranscriptForGate(text = '') {
    let normalized = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s?]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!normalized) return '';
    const replacements = [
        [/\bflex board\b/g, 'flexbox'],
        [/\bflexboards\b/g, 'flexbox'],
        [/\bflexboard\b/g, 'flexbox'],
        [/\buse memo\b/g, 'usememo'],
        [/\buse effect\b/g, 'useeffect'],
        [/\buse callback\b/g, 'usecallback'],
        [/\breact memo\b/g, 'reactmemo'],
    ];
    for (const [pattern, replacement] of replacements) normalized = normalized.replace(pattern, replacement);
    return normalized;
}

function isFiller(word) {
    return FILLER_WORDS.has(word) || FILLER_PATTERN.test(word);
}

function getGateWordStats(normalizedText = '') {
    const words = String(normalizedText || '')
        .split(' ')
        .filter(Boolean);
    const contentWords = words.filter(word => /[a-z]/.test(word));
    const meaningfulWords = contentWords.filter(word => word.length >= 3 && !isFiller(word.replace(/\?/g, '')));
    const likelyNoiseTokens = meaningfulWords.filter(word => word.length >= 5 && !/[aeiou]/.test(word));
    return { words, contentWords, meaningfulWords, likelyNoiseTokens };
}

// Words people put before a question: "Ahh Guru, what do you think?", "So, okay, how about..."
const SOFT_LEAD_PATTERN =
    /^(?:(?:a+h+|u+m+|u+h+|h+m+|so|okay|ok|and|but|guru|hey|hi|hello|well|now|right|alright|yeah|listen|look|also|then|oh|sir|madam)\s+)+/;
const IMPERATIVE_LEAD_PATTERN =
    /^(explain|describe|compare|implement|write|build|design|solve|show|list|define|outline|summarize|summarise|draw|code|debug|optimize|optimise|estimate|calculate|justify|prove|elaborate|clarify)\b/;
const TOPIC_SWITCH_PATTERN =
    /\b(next question|moving on|move on to|let s talk about|lets talk about|let s move to|now the [a-z]+ (part|round|question))\b/;

// Greetings and call check-ins that need no answer: "Hi, how are you?", "Can you hear me?". In
// 1.0.19 a greeting got its own answer ("Hi, how can I help you") that later questions were folded into.
const PHATIC_SENTENCE_PATTERN =
    /^(?:(?:hello|hi|hey|okay|ok|so|guru)\s*)*(?:(?:can|could) (?:you|everyone) (?:hear|see) (?:me|us|my screen)(?: now| okay| clearly| properly)?|am i audible|are you there|is (?:my|the) (?:screen|voice|audio|mic) (?:visible|clear|okay|fine|working)|is this working|is my screen showing|can you see my screen|you there|how are you(?: doing| today)?|how s it going|how have you been|good (?:morning|afternoon|evening)|nice to meet you|thanks for (?:joining|having me|your time)|thank you)?\s*\??$/;

function withoutPhatic(text = '') {
    return String(text)
        .split(/(?<=[.?!])\s+/)
        .filter(sentence => !PHATIC_SENTENCE_PATTERN.test(normalizeTranscriptForGate(sentence)))
        .join(' ');
}

/** True when the text asks for something: a question, a prompt or a request for an opinion. */
function isQuestionLike(rawText = '') {
    const text = withoutPhatic(rawText);
    const normalized = normalizeTranscriptForGate(text);
    if (!normalized) return false;
    const stats = getGateWordStats(normalized);
    if (stats.meaningfulWords.length > 0 && stats.likelyNoiseTokens.length / stats.meaningfulWords.length >= 0.6) return false;
    if (stats.words.length < MIN_TURN_WORDS || stats.meaningfulWords.length < MIN_MEANINGFUL_WORDS) return false;
    if (normalized.includes('?')) return true;

    // Each sentence is checked on its own: in "So we moved the launch. Okay Guru, what do you
    // think" the question starts mid-text, after a filler and a name.
    const sentences = String(text)
        .split(/(?<=[.?!])\s+/)
        .map(s => normalizeTranscriptForGate(s).replace(SOFT_LEAD_PATTERN, ''))
        .filter(Boolean);
    if (sentences.some(s => QUESTION_LEAD_PATTERN.test(s) || PROMPT_LEAD_PATTERN.test(s) || IMPERATIVE_LEAD_PATTERN.test(s))) return true;
    if (REQUEST_CUE_PATTERN.test(normalized) || TOPIC_SWITCH_PATTERN.test(normalized)) return true;
    if (COMPARISON_STYLE_PATTERNS.some(p => p.test(normalized))) return true;
    const hasActionCue = /\b(explain|describe|compare|implement|write|build|design|solve|difference|approach|complexity|why|how|what|which)\b/.test(
        normalized
    );
    return hasActionCue && DECISION_STYLE_PATTERNS.some(p => p.test(normalized));
}

// How long the speaker must stay quiet before a piece counts as finished, from the moment they
// stopped talking. Speech-to-text turns a trailing comma into a full stop, so punctuation alone
// cannot tell a finished prompt from a thinking pause; the last word helps.
const PAUSE_QUESTION_MS = 1000; // "What's your notice period?"
// A "?" after several sentences or seconds of talk is often one part of a bigger question
// ("Tell me about a difficult client. What was the situation?") or rhetorical, mid-pitch.
const PAUSE_QUESTION_COMPOSITE_MS = 1600;
// Whisper turns a mid-question comma into a full stop, so a "sentence" is often just a breath.
const PAUSE_SENTENCE_MS = 2000; // "Tell me about a time you handled a difficult client."
const PAUSE_UNPUNCTUATED_MS = 2200; // "Can you walk me through"
const PAUSE_TRAILING_MS = 3500; // "Ahh Guru, how about", "...and", "Can you walk me through"
// A question followed by statements: the speaker moved on ("You know the biggest problem? It's
// not leads."), or is adding context before asking the real thing.
const PAUSE_AFTER_QUESTION_MS = 3500;
const LONG_TURN_MS = 4000;
const TRAILING_WORDS = new Set(
    'and or but so because the a an of to for with about like if then is are was my your our their this that which in on at from into onto over through by than as me us would could can should will um umm uh uhh ah ahh er hmm how what when'.split(
        ' '
    )
);

function lastSentence(text) {
    const sentences = String(text)
        .trim()
        .split(/(?<=[.?!])\s+/)
        .filter(Boolean);
    return sentences[sentences.length - 1] || '';
}

function pauseToleranceMs(text = '', turnMs = 0) {
    const trimmed = String(text).trim();
    if (/(\.\.\.|…|[,;:\-–—])["'”’)\]]*$/.test(trimmed)) return PAUSE_TRAILING_MS;
    if (/\?["'”’)\]]*$/.test(trimmed)) {
        const sentences = trimmed.split(/(?<=[.?!])\s+/).filter(Boolean).length;
        return turnMs > LONG_TURN_MS || sentences > 1 ? PAUSE_QUESTION_COMPOSITE_MS : PAUSE_QUESTION_MS;
    }
    const lastWord = (trimmed.match(/([A-Za-z']+)[^A-Za-z']*$/) || [])[1];
    if (lastWord && TRAILING_WORDS.has(lastWord.toLowerCase())) return PAUSE_TRAILING_MS;
    // Ends in a statement although something earlier was asked.
    if (isQuestionLike(trimmed) && !isQuestionLike(lastSentence(trimmed))) return PAUSE_AFTER_QUESTION_MS;
    if (/[.!]["'”’)\]]*$/.test(trimmed)) return PAUSE_SENTENCE_MS;
    return PAUSE_UNPUNCTUATED_MS;
}

// Silence after an answered question beyond which new speech is a new question.
const TURN_GAP_MS = 6000;
// Statements with no question are kept this long after the speaker goes quiet, then dropped.
const CONTEXT_IDLE_MS = 12_000;
// Statements with no question are dropped after this long even if pieces keep arriving.
const MAX_HOLD_MS = 90_000;
const MAX_HELD_CHARS = 3000;
// Past the expected pause, wait at most this long for a piece already spoken to be transcribed, and
// for someone who seems to still be talking. Continuous background sound reads as talking, and an
// open-ended wait on it is what left 1.0.19 showing an old answer for 20 s at a time.
const MAX_TRANSCRIBING_WAIT_MS = 5000;
const MAX_SPEAKING_WAIT_MS = 6000;
const DUPLICATE_WINDOW_MS = 7000;
const RECHECK_MS = 250;
// The capture key: if the second press never comes, answer what was heard after this long.
const MAX_CAPTURE_MS = 180_000;
// After the second press, wait at most this long for the last piece to be transcribed.
const CAPTURE_FINISH_WAIT_MS = 4000;

function joinPieces(before, piece) {
    if (!before) return piece;
    // Whisper can re-emit the tail of the previous piece; don't repeat it.
    if (before.toLowerCase().endsWith(piece.toLowerCase())) return before;
    return `${before} ${piece}`.replace(/\s+/g, ' ').trim();
}

/**
 * @param {object} deps
 * @param {() => boolean} deps.isSpeaking  someone is talking right now
 * @param {(text: string, info: {replaceLast: boolean}) => void} deps.onDispatch
 * @param {() => boolean} [deps.isTranscribing]  a piece already spoken is still being transcribed
 * @param {() => void} [deps.onCapturing]  a piece arrived while the capture key is active
 * @param {() => void} [deps.onNothingCaptured]  the capture key was pressed twice with nothing heard
 * @param {boolean|(() => boolean)} [deps.absorbStatements]  fold statements said right after a question into it.
 *   Off when the user's own microphone is captured too, so their spoken answer is not mistaken
 *   for more of the question.
 */
function createTurnTaker({
    isSpeaking = () => false,
    isTranscribing = () => false,
    onDispatch,
    onListening = () => {},
    onCapturing = () => {},
    onNothingCaptured = () => {},
    absorbStatements = true,
    now = Date.now,
    schedule = setTimeout,
    cancel = clearTimeout,
    log = () => {},
} = {}) {
    let held = null; // { text, startedAt, endedAt, firstAt }
    let turn = null; // the question answered most recently: { text, endedAt }
    let timer = null;
    let lastDispatched = { normalized: '', at: 0 };
    // The capture key: 'off', 'on' (between the two presses) or 'finishing' (waiting for the
    // last piece after the second press). While it is on, nothing is answered automatically.
    let capture = 'off';
    let captureTimer = null;

    function clearTimer() {
        if (timer) cancel(timer);
        timer = null;
    }

    function reset() {
        clearTimer();
        if (captureTimer) cancel(captureTimer);
        captureTimer = null;
        capture = 'off';
        held = null;
        turn = null;
        lastDispatched = { normalized: '', at: 0 };
    }

    /** First press of the capture key: everything from now on is one question. */
    function startCapture() {
        clearTimer();
        if (captureTimer) cancel(captureTimer);
        held = null;
        turn = null;
        capture = 'on';
        captureTimer = schedule(() => {
            captureTimer = null;
            log('[TurnGate] Capture key not pressed again — answering what was heard');
            void finishCapture();
        }, MAX_CAPTURE_MS);
        log('[TurnGate] Capture started');
    }

    /**
     * Second press: answer everything heard since the first press, as soon as the last piece
     * is transcribed. Speech-to-text should be flushed first so that piece is on its way.
     */
    async function finishCapture() {
        if (capture !== 'on') return false;
        if (captureTimer) cancel(captureTimer);
        captureTimer = null;
        capture = 'finishing';
        const waitUntil = now() + CAPTURE_FINISH_WAIT_MS;
        while (isTranscribing() && now() < waitUntil) await new Promise(resolve => schedule(resolve, 100));
        if (capture !== 'finishing') return false; // the session was reset meanwhile
        capture = 'off';
        const text = held ? held.text : '';
        const endedAt = held ? held.endedAt : now();
        held = null;
        if (!text) {
            log('[TurnGate] Capture ended with nothing heard');
            onNothingCaptured();
            return false;
        }
        turn = { text, endedAt };
        log(`[TurnGate] Capture ended — answering ${text.length} chars`);
        // The user marked this as a question, so it is answered whatever it sounds like.
        lastDispatched = { normalized: normalizeTranscriptForGate(text), at: now() };
        onDispatch(text, { replaceLast: false });
        return true;
    }

    function addPiece(text, meta = {}) {
        const piece = String(text || '').trim();
        if (!piece) return;
        const t = now();
        const endedAt = Number(meta.speechEndedAt) || t;
        const startedAt = Number(meta.speechStartedAt) || endedAt;
        if (!held) held = { text: '', startedAt, endedAt, firstAt: t };
        held.text = joinPieces(held.text, piece);
        if (held.text.length > MAX_HELD_CHARS) held.text = held.text.slice(-MAX_HELD_CHARS);
        held.endedAt = Math.max(held.endedAt, endedAt);
        if (capture !== 'off') {
            onCapturing();
            return;
        }
        onListening();
        scheduleCheck();
    }

    function scheduleCheck() {
        clearTimer();
        if (!held) return;
        held.dueAt = held.endedAt + pauseToleranceMs(held.text, held.endedAt - held.startedAt);
        timer = schedule(check, Math.max(0, held.dueAt - now()));
    }

    function continuesTurn() {
        return Boolean(turn && held && held.startedAt - turn.endedAt < TURN_GAP_MS);
    }

    function check() {
        timer = null;
        if (!held) return;
        const overdue = now() - held.dueAt;
        if ((isTranscribing() && overdue < MAX_TRANSCRIBING_WAIT_MS) || (isSpeaking() && overdue < MAX_SPEAKING_WAIT_MS)) {
            timer = schedule(check, RECHECK_MS);
            return;
        }
        const piece = held;
        const asks = isQuestionLike(piece.text);

        const absorbs = typeof absorbStatements === 'function' ? absorbStatements() : absorbStatements;
        if (continuesTurn() && !asks && absorbs && now() - piece.endedAt < PAUSE_AFTER_QUESTION_MS) {
            // More context after an answered question: they may be leading up to the real
            // question, so wait for a longer pause before re-answering.
            timer = schedule(check, piece.endedAt + PAUSE_AFTER_QUESTION_MS - now());
            return;
        }
        if (continuesTurn() && (asks || absorbs)) {
            held = null;
            const combined = joinPieces(turn.text, piece.text);
            turn = { text: combined, endedAt: piece.endedAt };
            log(`[TurnGate] Continuation — re-answering the whole question in place (${combined.length} chars)`);
            dispatch(combined, true);
            return;
        }

        if (!asks) {
            // Not a question (yet). Keep it as context for the question that may follow; drop it
            // once the speaker has been quiet for a while.
            const idleFor = now() - piece.endedAt;
            if (idleFor >= CONTEXT_IDLE_MS || now() - piece.firstAt >= MAX_HOLD_MS) {
                log(`[TurnGate] Ignored transcript (not-question-like), ${piece.text.length} chars`);
                held = null;
                return;
            }
            timer = schedule(check, Math.min(CONTEXT_IDLE_MS - idleFor, 1000));
            return;
        }

        held = null;
        turn = { text: piece.text, endedAt: piece.endedAt };
        dispatch(piece.text, false);
    }

    function dispatch(text, replaceLast) {
        const normalized = normalizeTranscriptForGate(text);
        if (normalized === lastDispatched.normalized && now() - lastDispatched.at < DUPLICATE_WINDOW_MS) {
            log('[TurnGate] Ignored transcript (duplicate)');
            return;
        }
        lastDispatched = { normalized, at: now() };
        onDispatch(text, { replaceLast });
    }

    return { addPiece, reset, startCapture, finishCapture, isCapturing: () => capture === 'on', isHolding: () => Boolean(held) };
}

module.exports = {
    createTurnTaker,
    isQuestionLike,
    pauseToleranceMs,
    normalizeTranscriptForGate,
    TURN_GAP_MS,
    CONTEXT_IDLE_MS,
    MAX_HOLD_MS,
};

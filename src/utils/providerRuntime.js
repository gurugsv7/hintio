const { BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('child_process');
const { saveDebugAudio } = require('../audioUtils');
const { getSystemPrompt } = require('./prompts');
const {
    isInterviewProfile,
    normalizeProfile,
    classifyInterviewQuestion,
    getQuestionShape,
    buildLiveInterviewPrompt,
    describeSpokenLanguage,
} = require('./interviewProfiles');
const { getGroqApiKey, getInterviewDomain, getPreferences, incrementCharUsage } = require('../storage');
const { createTurnTaker } = require('./turnTaking');
const { createMicMixer } = require('./audioMix');
const { randomUUID } = require('node:crypto');
const { gatewayRequest, gatewayJson, gatewayChat, gatewayTranscribe } = require('./managedGateway');
let pendingGatewayRequest = null;
const speechStt = require('./speechStt');
const { enforceIpcRateLimit, enforceNamedRateLimit, ensureStringWithinLimit, hashValue } = require('./abuseProtection');
const { consumeOpenAIStream } = require('./sseParser');
const { reportAppError } = require('./errorReports');
const { formatSpokenInterviewAnswer } = require('./answerFormatting');
const { splitUserContext, userInstructionsBlock, userInstructionsReminder, screenSettingsLine } = require('./userInstructions');
const { LlmKeyPool, parseApiKeys } = require('./llmKeyPool');
const {
    PROVIDERS,
    DEFAULT_PROVIDER_ID,
    OUTPUT_BUDGET,
    getProvider,
    describeError: describeLlmError,
    requestChatCompletion: requestLlm,
    fetchChatCompletionText: fetchLlmText,
} = require('./llmProvider');

// Groq conversation history for context
let groqConversationHistory = [];

// Conversation tracking variables
let currentSessionId = null;
let conversationHistory = [];
let screenAnalysisHistory = [];
let currentProfile = null;
let currentCustomPrompt = null;
let currentSystemPrompt = null;
let currentLanguage = '';
let currentInterviewDomain = '';
let runtimeProviderSecrets = null;
let runtimeSecretsToken = '';
let isGeminiResponseInFlight = false;
let pendingInterviewerTranscript = '';
// Set when the queued transcript continues the question already being answered.
let pendingReplacesLast = false;
// Whether the question being answered has an answer of its own on screen yet. A continuation may
// only write over that answer: if the first attempt failed before showing anything, writing over
// "the last answer" would replace the previous question's answer.
let currentQuestionShown = false;
// A typed question that arrived while an answer was still being written: answered next, never dropped.
let pendingTypedMessage = '';
// Live answers start writing at once (no reasoning), so this long without a single byte mid-answer
// means the connection is dead, not slow. Screenshot answers reason first and may pause far longer.
const LIVE_ANSWER_IDLE_MS = 20_000;
const SCREENSHOT_ANSWER_IDLE_MS = 90_000;
// Whose audio is captured: 'speaker_only' (the default), 'mic_only', 'both' or 'none'.
let currentAudioMode = 'speaker_only';
let trialSessionTimeoutHandle = null;
let isTrialSessionTimedOut = false;

const THREE_USAGE_SESSION_TIMEOUT_MS = 10 * 60 * 1000;
const FAST_INTERVIEW_CUSTOM_CONTEXT_MAX_CHARS = 1400;
const RATE_LIMIT_POLICIES = {
    authResolve: {
        windowMs: 10 * 60 * 1000,
        max: 8,
        blockDurationMs: 15 * 60 * 1000,
        message: 'Too many login attempts. Please wait before trying again.',
    },
    initializeGemini: {
        windowMs: 10 * 60 * 1000,
        max: 5,
        blockDurationMs: 10 * 60 * 1000,
        message: 'Too many session start attempts. Please wait before retrying.',
    },
    sendText: {
        windowMs: 60 * 1000,
        max: 30,
        blockDurationMs: 2 * 60 * 1000,
        message: 'Too many text requests. Slow down and try again.',
    },
    sendImage: {
        windowMs: 60 * 1000,
        max: 20,
        blockDurationMs: 2 * 60 * 1000,
        message: 'Too many screenshot requests. Slow down and try again.',
    },
    sendAudio: {
        windowMs: 60 * 1000,
        max: 1_500,
        blockDurationMs: 60 * 1000,
        message: 'Audio input rate exceeded. Restart the session and try again.',
    },
};

function enforceTokenScopedLimit(name, rawToken, policy) {
    const safeToken = ensureStringWithinLimit(rawToken || '', 256, 'Access token').trim();
    if (!safeToken) return;
    const tokenKey = hashValue(safeToken).slice(0, 24);
    enforceNamedRateLimit(name, tokenKey, policy);
}

function logLatencyStart(provider, metadata = {}) {
    const parts = Object.entries(metadata)
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => `${key}=${value}`)
        .join(' ');
    console.log(`[Latency][${provider}][Start] ${parts}`.trim());
}

function logLatencyError(provider, requestStartedAt, metadata = {}) {
    const totalMs = Math.max(0, Date.now() - Number(requestStartedAt || Date.now()));
    const parts = Object.entries({ totalMs, ...metadata })
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => `${key}=${value}`)
        .join(' ');
    console.log(`[Latency][${provider}][Error] ${parts}`.trim());
}

// "both" mode: the microphone is mixed into the speaker stream instead of interleaved with it.
const micMixer = createMicMixer({ push: data => speechStt.pushAudio(data) });

let lastSpeechError = { status: '', at: 0 };

function reportSpeechError(message) {
    const busy = /busy/i.test(message);
    const status = busy ? 'Speech service is busy — some words may be missed' : 'Could not transcribe speech — check your connection';
    void reportAppError(busy ? 'speech_busy' : 'speech_failed', busy ? 'Speech service busy: words were missed' : 'Speech could not be transcribed', {
        message,
        severity: busy ? 'warning' : 'error',
    });
    lastSpeechError = { status, at: Date.now() };
    sendToRenderer('update-status', status);
}

const CAPTURE_STATUS = 'Capturing question… press the capture key again to answer';

// Decides when the other person has finished speaking and what exactly to answer: pauses,
// statements held as context, follow-ups folded into the same answer (see turnTaking.js).
const turnTaker = createTurnTaker({
    isSpeaking: () => speechStt.isSpeaking(),
    isTranscribing: () => speechStt.isTranscribing(),
    onDispatch: (text, info) => dispatchSpokenTurn(text, info),
    onListening: () => sendToRenderer('update-status', 'Listening...'),
    onCapturing: () => sendToRenderer('update-status', CAPTURE_STATUS),
    // When the capture came back empty because transcription just failed, say so instead.
    onNothingCaptured: () =>
        sendToRenderer('update-status', Date.now() - lastSpeechError.at < 10_000 ? lastSpeechError.status : "Didn't catch anything — listening"),
    // With the user's own microphone captured, their spoken answer must not be folded into the
    // question it answers.
    absorbStatements: () => currentAudioMode === 'speaker_only',
    log: line => console.log(line),
});

/**
 * The capture key (F9 by default). First press: everything said from now on is one
 * question, and nothing is answered automatically. Second press: answer it straight away,
 * without waiting for a pause.
 */
function toggleQuestionCapture() {
    if (!speechStt.isSpeechSTTActive()) return { capturing: false, active: false };
    if (turnTaker.isCapturing()) {
        sendToRenderer('update-status', 'Processing...');
        speechStt.flushNow();
        void turnTaker.finishCapture();
        return { capturing: false, active: true };
    }
    turnTaker.startCapture();
    sendToRenderer('update-status', CAPTURE_STATUS);
    return { capturing: true, active: true };
}

function dispatchSpokenTurn(transcription, { replaceLast = false } = {}) {
    if (isTrialSessionTimedOut) return;
    if (isGeminiResponseInFlight) {
        // An answer is still being written. Queue this one. A continuation of a question whose
        // answer has not been shown yet still opens its own window.
        pendingReplacesLast = pendingInterviewerTranscript ? pendingReplacesLast && replaceLast : replaceLast;
        pendingInterviewerTranscript = transcription;
        console.log(
            replaceLast
                ? '[TurnGate] Interviewer still talking — will re-answer the full question in place'
                : '[TurnGate] Queued interviewer transcript while response is in-flight'
        );
        sendToRenderer('update-status', 'Listening...');
        return;
    }
    sendToRenderer('update-status', 'Processing...');
    sendToGemini(transcription, { replaceLast, spoken: true });
}

/**
 * One key pool per provider, shared across the whole app, so per-key rate
 * windows are tracked globally â€” a screenshot analysis and a spoken turn draw
 * from the same budget and the pool knows it.
 */
const keyPools = {
    openai: new LlmKeyPool([], { requestsPerMinute: 400 }), // paid Tier 1 is ~500 RPM
    gemini: new LlmKeyPool([], { requestsPerMinute: 4 }), // free tier measured at 5 RPM
};

/**
 * Keys for a provider, best source first: managed secrets from the access
 * token, then the local credential store, then .env.
 *
 * Any source may hold several keys (comma / semicolon / newline separated).
 * More keys means a higher effective ceiling, because the pool spreads load
 * across them and fails over instantly instead of stalling on a 429.
 */
function getProviderKeys(providerId) {
    if (providerId === 'openai' && runtimeProviderSecrets?.openaiApiKeys?.length) {
        return parseApiKeys(runtimeProviderSecrets.openaiApiKeys);
    }

    const provider = getProvider(providerId);
    for (const name of provider.envKeys) {
        const fromEnv = parseApiKeys(process.env[name] || '');
        if (fromEnv.length) return fromEnv;
    }
    return [];
}

function getProviderModel(providerId) {
    const provider = getProvider(providerId);
    if (providerId === 'openai' && runtimeProviderSecrets?.openaiModel) {
        return runtimeProviderSecrets.openaiModel;
    }
    return (process.env[provider.envModel] || '').trim() || provider.defaultModel;
}

/**
 * Refresh every pool from config and return the ordered provider list the
 * request layer uses: only the explicitly selected provider. A
 * provider with no keys is omitted entirely.
 */
function getLlmProviders() {
    if (runtimeProviderSecrets?.gatewayToken) {
        const session = runtimeProviderSecrets.gatewayToken;
        return [{ provider: getProvider('openai'), model: runtimeProviderSecrets.openaiModel, transport: options => gatewayChat(session, options) }];
    }
    const preferred = (process.env.LLM_PROVIDER || '').trim().toLowerCase();
    // A configured GPT session must never silently become a Gemini session.
    // Another provider is used only when explicitly selected.
    const order = [preferred && PROVIDERS[preferred] ? preferred : DEFAULT_PROVIDER_ID];

    const entries = [];
    for (const id of order) {
        const keys = getProviderKeys(id);
        keyPools[id].setKeys(keys);
        if (!keys.length) continue;
        entries.push({ provider: getProvider(id), pool: keyPools[id], model: getProviderModel(id) });
    }
    return entries;
}

/** True when at least one provider is usable. */
function hasLlmKey() {
    return getLlmProviders().length > 0;
}

/** Human-readable summary for logs â€” never includes key material. */
function describeLlmConfig() {
    if (runtimeProviderSecrets?.gatewayToken) return 'OpenAI managed gateway';
    return (
        getLlmProviders()
            .map(e => `${e.provider.label}:${e.model} (${e.pool.size} key${e.pool.size === 1 ? '' : 's'})`)
            .join(' -> ') || 'none configured'
    );
}

function getEffectiveGroqApiKey() {
    return runtimeProviderSecrets?.groqApiKey || getGroqApiKey();
}

function clearRuntimeProviderSecrets() {
    const previousSession = runtimeProviderSecrets?.gatewayToken;
    if (previousSession) void gatewayRequest(previousSession, { operation: 'close' }, 10000).catch(() => {});
    runtimeProviderSecrets = null;
    pendingGatewayRequest = null;
    runtimeSecretsToken = '';
}

async function resolveProviderSecrets(accessToken, options = {}) {
    const token = String(accessToken || '').trim();
    if (!token) throw new Error('Access token is required');
    const consume = Boolean(options.consume);
    if (runtimeSecretsToken === token && runtimeProviderSecrets?.gatewayToken && Date.parse(runtimeProviderSecrets.gatewayExpiresAt) > Date.now()) {
        return { success: true, data: runtimeProviderSecrets, cached: true };
    }
    if (!consume) return gatewayJson(token, { operation: 'status' });
    if (!pendingGatewayRequest || pendingGatewayRequest.token !== token) {
        pendingGatewayRequest = { token, requestId: randomUUID() };
    }
    const result = await gatewayJson(token, { operation: 'session', requestId: pendingGatewayRequest.requestId });
    if (!result.data?.gatewayToken || !/^HGW-[a-f0-9]{64}$/.test(result.data.gatewayToken)) {
        throw new Error('Invalid managed session response');
    }
    runtimeProviderSecrets = result.data;
    runtimeSecretsToken = token;
    return result;
}

// Audio capture variables
let systemAudioProc = null;

// Incremented every time a new answer starts rendering. Deferred work
// captures it and bails if the turn moved on, so a late rewrite cannot land on
// top of a newer answer.
let currentAnswerSeq = 0;

// The live gateway session token, sent with error reports so the server can name the licence (it hashes it).
function getGatewaySessionToken() {
    return runtimeProviderSecrets?.gatewayToken || null;
}

function sendToRenderer(channel, data) {
    if (channel === 'new-response') currentAnswerSeq++;
    const windows = BrowserWindow.getAllWindows();
    if (windows.length > 0) {
        windows[0].webContents.send(channel, data);
    }
}

function clearTrialSessionTimeout() {
    if (trialSessionTimeoutHandle) {
        clearTimeout(trialSessionTimeoutHandle);
        trialSessionTimeoutHandle = null;
    }
    isTrialSessionTimedOut = false;
}

function startThreeUsageSessionTimeout() {
    clearTrialSessionTimeout();
    trialSessionTimeoutHandle = setTimeout(async () => {
        isTrialSessionTimedOut = true;
        pendingInterviewerTranscript = '';
        pendingTypedMessage = '';
        turnTaker.reset();
        notifyListening(false);
        isGeminiResponseInFlight = false;

        try {
            if (speechStt.isSpeechSTTActive()) {
                speechStt.stopSpeechSTT();
            }
        } catch (error) {
            console.warn('Failed stopping STT on timeout:', error.message);
            void reportAppError('stt_stop_failed', 'Listening did not stop at the session time limit', { error, severity: 'warning' });
        }

        sendToRenderer('new-response', 'User timedout');
        sendToRenderer('update-status', 'User timedout');
    }, THREE_USAGE_SESSION_TIMEOUT_MS);
}

// Conversation management functions
function initializeNewSession(profile = null, customPrompt = null, language = '') {
    turnTaker.reset();
    currentSessionId = Date.now().toString();
    conversationHistory = [];
    screenAnalysisHistory = [];
    groqConversationHistory = [];
    pendingInterviewerTranscript = '';
    pendingTypedMessage = '';
    currentQuestionShown = false;
    clearTrialSessionTimeout();
    currentProfile = normalizeProfile(profile);
    currentCustomPrompt = customPrompt;
    if (language) currentLanguage = language;
    // The field the candidate is interviewing in â€” drives terminology, not code.
    currentInterviewDomain = getInterviewDomain();
    // Read keys from disk / managed secrets once per session, never per turn.
    console.log(`[LLM] Providers ready: ${describeLlmConfig()}`);
    console.log(
        'New conversation session started:',
        currentSessionId,
        'profile:',
        currentProfile,
        'domain:',
        currentInterviewDomain || '(from context)'
    );

    // Save initial session with profile context
    if (profile) {
        sendToRenderer('save-session-context', {
            sessionId: currentSessionId,
            profile: profile,
            customPrompt: customPrompt || '',
        });
    }
}

function saveConversationTurn(transcription, aiResponse) {
    if (!currentSessionId) {
        initializeNewSession();
    }

    const conversationTurn = {
        timestamp: Date.now(),
        transcription: transcription.trim(),
        ai_response: aiResponse.trim(),
    };

    conversationHistory.push(conversationTurn);
    console.log('[Session] Saved conversation turn', {
        sessionId: currentSessionId,
        transcriptionChars: conversationTurn.transcription.length,
        responseChars: conversationTurn.ai_response.length,
    });

    // Send to renderer to save in IndexedDB
    sendToRenderer('save-conversation-turn', {
        sessionId: currentSessionId,
        turn: conversationTurn,
        fullHistory: conversationHistory,
    });
}

function updateLastConversationTurn(aiResponse) {
    if (!currentSessionId || !conversationHistory.length || !aiResponse) return;

    const lastIndex = conversationHistory.length - 1;
    conversationHistory[lastIndex] = {
        ...conversationHistory[lastIndex],
        timestamp: Date.now(),
        ai_response: aiResponse.trim(),
    };

    sendToRenderer('save-conversation-turn', {
        sessionId: currentSessionId,
        turn: conversationHistory[lastIndex],
        fullHistory: conversationHistory,
    });
}

function saveScreenAnalysis(prompt, response, model) {
    if (!currentSessionId) {
        initializeNewSession();
    }

    const analysisEntry = {
        timestamp: Date.now(),
        prompt: prompt,
        response: response.trim(),
        model: model,
    };

    screenAnalysisHistory.push(analysisEntry);
    console.log('[Session] Saved screen analysis', {
        sessionId: currentSessionId,
        promptChars: String(prompt || '').length,
        responseChars: analysisEntry.response.length,
        model,
    });

    // Send to renderer to save
    sendToRenderer('save-screen-analysis', {
        sessionId: currentSessionId,
        analysis: analysisEntry,
        fullHistory: screenAnalysisHistory,
        profile: currentProfile,
        customPrompt: currentCustomPrompt,
    });
}

function updateLastScreenAnalysis(response) {
    if (!currentSessionId || !screenAnalysisHistory.length || !response) return;

    const lastIndex = screenAnalysisHistory.length - 1;
    screenAnalysisHistory[lastIndex] = {
        ...screenAnalysisHistory[lastIndex],
        timestamp: Date.now(),
        response: response.trim(),
    };

    sendToRenderer('save-screen-analysis', {
        sessionId: currentSessionId,
        analysis: screenAnalysisHistory[lastIndex],
        fullHistory: screenAnalysisHistory,
        profile: currentProfile,
        customPrompt: currentCustomPrompt,
    });
}

async function schedulePostAnswerSelfHeal({ transcription, response, persistType = null }) {
    const baseText = String(response || '').trim();
    if (!baseText) return;
    if (!isLikelyCodingPrompt(transcription || '', baseText)) return;

    if (!hasLlmKey()) return;

    const seqAtSchedule = currentAnswerSeq;

    setTimeout(async () => {
        try {
            const healed = await verifyCodeAnswer(transcription || '', baseText);
            const healedText = String(healed || '').trim();
            if (!healedText || healedText === baseText) return;

            // A new question has been answered since â€” 'update-response' always
            // targets the latest answer, so writing now would clobber it.
            if (currentAnswerSeq !== seqAtSchedule) {
                console.log('[SelfHeal] Dropping stale rewrite â€” a newer answer is on screen');
                return;
            }

            sendToRenderer('update-response', healedText);

            if (persistType === 'conversation') {
                updateLastConversationTurn(healedText);
            } else if (persistType === 'screen') {
                updateLastScreenAnalysis(healedText);
            }
        } catch (error) {
            console.warn('Post-answer self-heal skipped:', error.message);
            void reportAppError('self_heal_failed', 'Answer check after the answer failed', { error, severity: 'warning' });
        }
    }, 1000);
}

function compactFastContext(rawContext = '', maxChars = FAST_INTERVIEW_CUSTOM_CONTEXT_MAX_CHARS) {
    const normalized = String(rawContext || '')
        .replace(/\r/g, '')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        // Drop empty template placeholders like "Project summary:" with no value.
        .filter(line => !/^[^:]{1,100}:\s*$/.test(line))
        .join('\n');

    if (!normalized) return '';
    if (normalized.length <= maxChars) return normalized;
    return `${normalized.slice(0, maxChars)}\n[context truncated for fast response]`;
}

/**
 * Build the live prompt for one interview turn.
 *
 * The subject matter comes from the user-supplied domain and context; the
 * answer shape comes from what the interviewer just asked. The same code path
 * therefore serves a React concept question, a nursing scenario and a salary
 * negotiation without any of them being special-cased here.
 */
function buildFastInterviewSystemPrompt(questionShape, customContext = '') {
    const basePrompt = buildLiveInterviewPrompt({
        domain: currentInterviewDomain,
        languageCode: currentLanguage,
        questionShape,
    });

    // The resume is background; the user's own AI Context text goes last so it can override the shape.
    const compactContext = compactFastContext(splitUserContext(customContext).resume);
    const finalPrompt = compactContext ? `${basePrompt}\n\nCandidate resume:\n${compactContext}` : basePrompt;

    const ownBlock = userInstructionsBlock(customContext);
    if (ownBlock) {
        // The user's own rules win: drop the built-in ban on diagrams and let them lengthen the answer.
        const opened = finalPrompt
            .replace('\nTHIS QUESTION\n', "\nTHIS QUESTION (default shape: the user's own instructions at the end override it)\n")
            .replace('\nRULES\n', "\nRULES (defaults: the user's own instructions at the end override any of them)\n")
            .replace('Do not draw ASCII diagrams. ', '')
            .replace(
                '- No code blocks, bullets, headers or markdown.',
                '- No headers. A fenced block is allowed only for code or a diagram the user asked for.'
            );
        return `${opened}\n\n**REMEMBER: about ${questionShape.seconds} seconds of speech unless the user's instructions below ask for something else. Blank lines between parts.**${ownBlock}`;
    }

    // Re-enforce the shape at the end, where it has the most effect.
    return `${finalPrompt}\n\n**REMEMBER: about ${questionShape.seconds} seconds of speech. Hold the shape above. Blank lines between parts. No paragraphs.**`;
}

function stripThinkingTags(text) {
    return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

/**
 * Format a spoken interview answer. Delegates to the shared implementation so
 * the Gemini, Groq, Gemma, cloud and local paths cannot drift apart.
 */
function formatInterviewAnswer(text = '', questionShape = null) {
    return formatSpokenInterviewAnswer(text, questionShape || getQuestionShape('general'));
}

/**
 * An explicit request to produce code. Bare mentions of "code", "array",
 * "string" or "java" turn up constantly in ordinary interview conversation,
 * and matching on those dragged every behavioural and conceptual answer
 * through the code verifier â€” extra latency for nothing, on answers the
 * verifier was never meant to touch.
 */
const EXPLICIT_CODING_REQUEST =
    /\b(write (?:a |the )?(?:function|program|method|class|query|script)|implement (?:a|an|the)|code (?:this|it) up|leetcode|hackerrank|hackerearth|time complexity|space complexity|debug this|fix this code|coding round|reverse (?:a|the) (?:string|array|linked list))\b/;

function isLikelyCodingPrompt(transcription = '', response = '') {
    // Strongest signal: the model actually produced a fenced code block.
    if (/```[\s\S]*```/.test(response)) return true;

    return EXPLICIT_CODING_REQUEST.test(String(transcription || '').toLowerCase());
}

function buildCodeVerifierMessages(transcription, candidateResponse) {
    return [
        {
            role: 'system',
            content: `You are a strict code correctness verifier and minimal patcher.

Task:
- Check the candidate answer for compile/runtime correctness issues only.
- If there are bugs (undefined variables, naming mismatch, syntax error, wrong boundary, missing required include/import), fix only the smallest affected lines.
- Preserve the original structure, formatting style, variable naming, and control flow as much as possible.
- If candidate already follows a platform starter scaffold (e.g., class Solution + method signature), keep that scaffold unchanged.
- Do not add new top-level includes/imports/using unless they already exist in the candidate text.
- Do NOT rewrite the whole solution for style, uniqueness, or preference.
- Do NOT change algorithm/design unless the current one is objectively incorrect.
- If no real bug/error exists, return the candidate answer unchanged.
- Return the whole candidate answer, keeping its explanation, diagrams and wording exactly as they are; change only the broken code lines.
- Add no commentary of your own.`,
        },
        {
            role: 'user',
            content: `Problem context:\n${transcription}\n\nCandidate answer:\n${candidateResponse}`,
        },
    ];
}

// Verification is not latency-critical (it runs a second after the answer is
// already on screen), so it gets a deeper reasoning budget than a spoken turn.
async function verifyCodeResponseWithLlm(providers, transcription, candidateResponse) {
    return fetchLlmText({
        providers,
        messages: buildCodeVerifierMessages(transcription, candidateResponse),
        temperature: 1,
        maxTokens: OUTPUT_BUDGET.verify,
        deeper: true,
    });
}

async function verifyCodeAnswer(transcription, draftResponse) {
    if (!draftResponse || !isLikelyCodingPrompt(transcription, draftResponse)) {
        return draftResponse;
    }

    try {
        const providers = getLlmProviders();
        if (!providers.length) return draftResponse;
        const verified = await verifyCodeResponseWithLlm(providers, transcription, draftResponse);
        return verified || draftResponse;
    } catch (error) {
        console.warn('Code verifier failed; using original response:', error.message);
        void reportAppError('code_verifier_failed', 'Code check failed; the original answer was kept', { error, severity: 'warning' });
    }

    return draftResponse;
}

// Compact interview prompt - keeps input tokens low for fast TTFT

/**
 * @param {string} transcription   the interviewer's question
 * @param {{replaceLast?: boolean, spoken?: boolean}} [options]
 *   spoken marks a turn heard on the call (not typed), so the reply is written to the speaker.
 *   replaceLast overwrites the answer already on screen instead of opening a
 *   new window â€” used when the interviewer's question arrived in pieces.
 */
const SPOKEN_TURN_ROLES = `Who is speaking: the user's message is a live transcript of what the other people on the call just said to the user. It may contain fillers, speech-to-text mistakes and the user's own name. Write the user's reply to them. Never repeat or restate their question back to them, never answer with a question of your own unless the format above asks for a follow-up, and never address the user by their own name. Do not invent numbers, names or facts that were not said on the call or given in the user's context; when you lack them, speak in general terms or say what you would check.`;

async function sendToGemini(transcription, options = {}) {
    if (isGeminiResponseInFlight) {
        if (!options.spoken && transcription?.trim()) {
            // Typed by the user: it used to be dropped here while the app still reported it as sent.
            pendingTypedMessage = transcription;
            console.log('[TurnGate] Typed question queued behind the answer in flight');
            sendToRenderer('update-status', 'Your question is next, finishing the current answer');
            return;
        }
        console.log('[TurnGate] Gemini response already in flight, skipping transcript');
        return;
    }

    // Use the pool as already populated at session start. Refreshing it here
    // would re-read the credentials file from disk on every single turn, right
    // at the moment we are trying to get the request out.
    const llmProviders = getLlmProviders();

    if (!llmProviders.length) {
        console.warn('[LLM] No key is configured for the selected provider; response skipped');
        return;
    }

    if (!transcription || transcription.trim() === '') {
        console.log('Empty transcription, skipping Gemini');
        return;
    }

    console.log(`[LLM] Dispatching ${transcription.length} transcript chars via ${llmProviders[0].provider.label}:${llmProviders[0].model}`);

    isGeminiResponseInFlight = true;
    // A new question has nothing on screen yet, even if its request hangs before any reply.
    if (!options.replaceLast) currentQuestionShown = false;

    groqConversationHistory.push({
        role: 'user',
        content: transcription.trim(),
    });

    // For interview profile: send ZERO history â€” fastest TTFT (~1.5s vs 1.9s with 6 turns).
    // Each interview question is independent. For other profiles keep 4 turns for context.
    const isInterview = isInterviewProfile(currentProfile);
    const questionShape = classifyInterviewQuestion(transcription);
    // Interview turns normally send zero history â€” each question is
    // independent and it is the single biggest TTFT saving. The exception is
    // shapes that genuinely depend on earlier turns (schema for a coding
    // question, requirements for a design question), where the answer is wrong
    // without it and measurement showed no latency penalty.
    const historyToSend = !isInterview || questionShape.needsHistory ? groqConversationHistory.slice(-4) : [];

    if (groqConversationHistory.length > 6) {
        groqConversationHistory = groqConversationHistory.slice(-6);
    }

    // Use compact prompt for fast TTFT; fall back to session prompt only for non-interview profiles
    const profilePrompt = isInterview
        ? buildFastInterviewSystemPrompt(questionShape, currentCustomPrompt)
        : currentSystemPrompt || buildFastInterviewSystemPrompt(questionShape, currentCustomPrompt);
    // A spoken turn is what someone else on the call said to the user, often with the user's name in
    // it ("Before we close, Guru, I want your view..."). Without this rule the meeting profile once
    // answered as the asker: "Guru, is that driven by pricing or costs?"
    const systemPrompt = options.spoken && !isInterview ? `${profilePrompt}\n\n${SPOKEN_TURN_ROLES}` : profilePrompt;
    const systemPromptChars = systemPrompt.length;
    const historyChars = historyToSend.reduce((sum, msg) => sum + (msg.content || '').length, 0);
    const requestStartedAt = Date.now();
    let firstTokenAt = 0;

    logLatencyStart('LLM', {
        model: llmProviders[0].model,
        promptChars: systemPromptChars,
        historyChars,
        isInterview,
    });

    try {
        // Fails over across keys on 429, then across models, then across
        // providers â€” all without backoff. See llmKeyPool / llmProvider.
        const {
            response,
            keyIndex,
            attempts,
            provider: usedProvider,
            model: usedModel,
        } = await requestLlm({
            providers: llmProviders,
            messages: [
                { role: 'system', content: systemPrompt },
                ...historyToSend,
                { role: 'user', content: transcription.trim() + userInstructionsReminder(currentCustomPrompt) },
            ],
            stream: true,
            temperature: 1,
            // Reasoning tokens are drawn from this same budget, so it carries
            // headroom: too small and a thinking model returns nothing at all.
            // Interview answers are spoken and short; other profiles (exam prep, meetings) may need detail.
            maxTokens: isInterview ? OUTPUT_BUDGET.live : OUTPUT_BUDGET.detailed,
            live: true,
            timeoutMs: 12_000,
        });

        if (attempts > 1) {
            console.log(`[LLM] Failed over to key #${keyIndex + 1} after ${attempts - 1} rate-limited attempt(s)`);
        }
        if (usedModel !== llmProviders[0].model) {
            console.log(`[LLM] Answered with ${usedProvider}:${usedModel} (${llmProviders[0].model} unavailable)`);
        }

        if (!response.ok) {
            const errorText = await response.text();
            console.error('LLM API error:', response.status, errorText);
            void reportAppError(`answer_http_${response.status}`, `Live answer request failed (${response.status})`, {
                message: errorText,
                status: response.status,
                // The gateway reports its own provider failures; the app's copy shows the user was affected.
                severity: response.status >= 500 ? 'error' : 'warning',
            });
            logLatencyError('LLM', requestStartedAt, {
                status: response.status,
                promptChars: systemPromptChars,
                historyChars,
                isInterview,
            });
            sendToRenderer('update-status', describeLlmError(getProvider(usedProvider), response.status, errorText));
            return;
        }

        let fullText = '';
        // A continuation writes over the answer already on screen, so the very
        // first token is an update rather than a new response.
        let isFirst = !(options.replaceLast && currentQuestionShown);
        let lastDisplayed = '';

        await consumeOpenAIStream(
            response.body,
            token => {
                if (!firstTokenAt) firstTokenAt = Date.now();
                fullText += token;
                // Only pay for the strip when a tag could actually be present â€”
                // this runs on every token over the whole accumulated answer.
                const displayText = fullText.includes('<') ? stripThinkingTags(fullText) : fullText;
                if (displayText) {
                    sendToRenderer(isFirst ? 'new-response' : 'update-response', displayText);
                    lastDisplayed = displayText;
                    isFirst = false;
                    currentQuestionShown = true;
                }
            },
            { idleTimeoutMs: LIVE_ANSWER_IDLE_MS }
        );

        const cleanedResponse = stripThinkingTags(fullText);

        // The code verifier is NOT awaited here. It only fires on coding
        // prompts, it is a second non-streaming round trip, and
        // schedulePostAnswerSelfHeal below already runs exactly the same pass a
        // second later â€” awaiting it held the turn gate open (blocking the next
        // question) to do work that was about to be repeated anyway.
        const finalResponse = cleanedResponse;
        // With the user's own instructions, keep their paragraphs as written instead of splitting each sentence onto its own line.
        const interviewResponse =
            isInterview && !userInstructionsBlock(currentCustomPrompt) ? formatInterviewAnswer(finalResponse, questionShape) : finalResponse;

        // Show the formatted answer whenever it differs from what actually
        // reached the screen. The old check compared against the pre-humanizer
        // text, so for every non-coding answer the formatted version was
        // computed, stored and then never displayed.
        if (interviewResponse && interviewResponse !== lastDisplayed) {
            sendToRenderer(isFirst ? 'new-response' : 'update-response', interviewResponse);
            isFirst = false;
            currentQuestionShown = true;
        }

        const inputChars = systemPromptChars + historyChars;
        const outputChars = finalResponse.length;

        incrementCharUsage(usedProvider, usedModel, inputChars + outputChars);

        if (finalResponse) {
            groqConversationHistory.push({
                role: 'assistant',
                content: interviewResponse,
            });

            // Keep history lean after adding the assistant reply
            if (groqConversationHistory.length > 6) {
                groqConversationHistory = groqConversationHistory.slice(-6);
            }

            saveConversationTurn(transcription, interviewResponse);
            schedulePostAnswerSelfHeal({
                transcription,
                response: interviewResponse,
                persistType: 'conversation',
            });
        }

        const totalMs = Date.now() - requestStartedAt;
        const ttftMs = firstTokenAt ? firstTokenAt - requestStartedAt : totalMs;
        console.log(
            `[Latency][Gemini] ttftMs=${ttftMs} totalMs=${totalMs} promptChars=${systemPromptChars} historyChars=${historyChars} isInterview=${isInterview}`
        );

        console.log(`LLM response completed (${usedProvider}:${usedModel})`);
        sendToRenderer('update-status', 'Listening...');
    } catch (error) {
        console.error('Error calling LLM API:', error);
        void reportAppError(
            error?.code === 'STREAM_STALLED' ? 'answer_stalled' : 'answer_failed',
            error?.code === 'STREAM_STALLED' ? 'Live answer stopped arriving part-way' : 'Live answer failed before it finished',
            { error }
        );
        logLatencyError('LLM', requestStartedAt, {
            message: error.message || 'request_failed',
            promptChars: systemPromptChars,
            historyChars,
            isInterview,
        });
        sendToRenderer(
            'update-status',
            error?.code === 'STREAM_STALLED' ? 'The answer stopped arriving (connection stalled). Listening again' : 'LLM error: ' + error.message
        );
    } finally {
        isGeminiResponseInFlight = false;
        if (pendingTypedMessage) {
            const typed = pendingTypedMessage;
            pendingTypedMessage = '';
            console.log('[TurnGate] Answering the queued typed question');
            sendToRenderer('update-status', 'Processing...');
            sendToGemini(typed);
        } else if (pendingInterviewerTranscript) {
            const queuedTranscript = pendingInterviewerTranscript;
            const queuedReplaces = pendingReplacesLast;
            pendingInterviewerTranscript = '';
            pendingReplacesLast = false;
            console.log(
                queuedReplaces ? '[TurnGate] Re-answering the full question in place' : '[TurnGate] Processing queued interviewer transcript'
            );
            sendToRenderer('update-status', 'Processing...');
            sendToGemini(queuedTranscript, { replaceLast: queuedReplaces, spoken: true });
        }
    }
}

async function sendImageToGemini(imagePayload, prompt, options = {}) {
    const skipPostProcessing = Boolean(options.skipPostProcessing);
    const mode = String(options.mode || '').toLowerCase();
    const isDebugMode = mode === 'debug';
    const llmProviders = getLlmProviders();

    if (!llmProviders.length) {
        return { success: false, error: 'No LLM provider is configured' };
    }

    try {
        const systemInstruction = isDebugMode
            ? `You are a debugging assistant for coding interview failed test screenshots.

Return a precise, line-level minimal patch only.
Mandatory output block:
===CODE_ISSUE_START===
- Line <n>: <issue>
- Why it fails: <reason>
- Fix: <smallest correction>
- Patched snippet:
\`\`\`python
<only changed lines>
\`\`\`
===CODE_ISSUE_END===

Rules:
- Use approx line numbers if exact lines are not visible.
- Do not rewrite full code unless absolutely necessary.
- Include syntax/indentation fixes when relevant.
- Always include at least one patched snippet.`
            : `You provide direct, minimal answers.

    Question detection:
    - If one problem statement is followed by Input/Output/Example/Explanation blocks, treat it as ONE question.
    - Only split into multiple questions if there are clearly independent prompts (Q1/Q2 or unrelated stems).

    For MCQ questions: Answer with ONLY the letter/option, nothing else.
    For code problems: Provide complete working code for the primary problem.
    For math: Just the final answer.
    For explanations: answer as 2-4 short pointers, each on its own line starting with "- ".
    Each pointer is one speakable line of about 12 words. Never a paragraph, never one long sentence.
    Explain any technical term in the same line, in plain words. At most one metric per pointer.

    Anti-plagiarism coding style:
    - Avoid canonical editorial structure when a valid alternative exists.
    - Use natural non-generic variable/helper names and slightly distinct control flow.
    - Keep algorithmic complexity appropriate; do not regress performance.

    Starter-template rules (CRITICAL):
    - If visible code scaffold/starter exists (e.g., class Solution and method signature), preserve that exact scaffold.
    - Do not switch to a different top-level format.
    - Do not prepend includes/imports/using unless they are already shown in the starter.

    Match the simplicity of the question. Don't over-engineer or add unnecessary code.`;

        console.log(`\n[VISION] Sending ${Array.isArray(imagePayload) ? imagePayload.length : 1} image(s) to ${llmProviders[0].provider.label}...`);

        const imageDataList = Array.isArray(imagePayload) ? imagePayload : [imagePayload];

        // Log image metadata
        console.log(`[VISION] Processing ${imageDataList.length} image(s)`);
        for (let i = 0; i < imageDataList.length; i++) {
            const imgBase64 = imageDataList[i];
            const sizeKB = (imgBase64.length / 1024).toFixed(2);
            console.log(`[VISION]   Image ${i + 1}: ${sizeKB} KB`);
        }

        const userContent = imageDataList
            .filter(img => typeof img === 'string' && img.length > 100)
            .map(img => {
                // Check if it already has data URI prefix (double encoding issue)
                if (img.startsWith('data:')) {
                    console.error('[VISION] âš  WARNING: Base64 already has data: prefix! This will cause double encoding. Removing...');
                    const cleanBase64 = img.replace(/^data:[^;]*;base64,/, '');
                    return {
                        type: 'image_url',
                        image_url: {
                            url: `data:image/jpeg;base64,${cleanBase64}`,
                        },
                    };
                }

                // Check if starts with JPEG magic bytes
                if (!img.startsWith('/9j/')) {
                    console.error(`[VISION] âš  WARNING: Base64 doesn't start with "/9j/" (JPEG magic bytes). Starts with: "${img.slice(0, 10)}"`);
                }

                return {
                    type: 'image_url',
                    image_url: {
                        url: `data:image/jpeg;base64,${img}`,
                    },
                };
            });

        if (userContent.length === 0) {
            return { success: false, error: 'No valid image payload provided' };
        }

        console.log(`[VISION] Prompt length: ${String(prompt || '').length} chars`);

        // The instruction text goes in the SYSTEM message, ahead of the images,
        // rather than trailing them in the user turn. Providers cache on a
        // stable prefix with a minimum length (~1024 tokens); with the prompt
        // behind the varying images the prefix was only the ~300-token system
        // instruction and never qualified. Front-loading it makes the prefix
        // ~1100 tokens, so repeat screenshots bill it at the cached rate.
        const {
            response,
            keyIndex,
            attempts,
            provider: usedProvider,
            model: usedModel,
        } = await requestLlm({
            providers: llmProviders,
            messages: [
                {
                    role: 'system',
                    content: `${systemInstruction}
${userInstructionsBlock(currentCustomPrompt) ? "\nTHE RULES BELOW ARE DEFAULTS: the user's own instructions at the end override any of them, including the code-first and no-preamble rules.\n" : ''}
${String(prompt || '')}${screenSettingsLine(describeSpokenLanguage(currentLanguage), currentInterviewDomain)}${userInstructionsBlock(currentCustomPrompt)}`,
                },
                {
                    role: 'user',
                    content: userInstructionsReminder(currentCustomPrompt)
                        ? [...userContent, { type: 'text', text: userInstructionsReminder(currentCustomPrompt).trim() }]
                        : userContent,
                },
            ],
            stream: true,
            temperature: 1,
            maxTokens: OUTPUT_BUDGET.vision,
            // Screenshots decide correctness (right MCQ letter, compiling code)
            // and the user is reading a screen, so depth beats latency here.
            deeper: true,
            timeoutMs: 60_000,
        });

        if (attempts > 1) {
            console.log(`[VISION] Failed over to key #${keyIndex + 1} after ${attempts - 1} attempt(s)`);
        }

        if (!response.ok) {
            const errorText = await response.text();
            console.error('[VISION] API error:', response.status, errorText);
            void reportAppError(`screenshot_http_${response.status}`, `Screenshot answer request failed (${response.status})`, {
                message: errorText,
                status: response.status,
                severity: response.status >= 500 ? 'error' : 'warning',
            });
            return { success: false, error: describeLlmError(getProvider(usedProvider), response.status, errorText) };
        }

        let fullText = '';
        let isFirst = true;

        console.log(`[VISION] Receiving response from ${usedProvider}:${usedModel}...`);

        await consumeOpenAIStream(
            response.body,
            token => {
                fullText += token;
                sendToRenderer(isFirst ? 'new-response' : 'update-response', formatInterviewAnswer(fullText, getQuestionShape('coding')));
                isFirst = false;
                currentQuestionShown = false; // the screen now ends with this answer, not the spoken one
            },
            { idleTimeoutMs: SCREENSHOT_ANSWER_IDLE_MS }
        );

        console.log(`[VISION] Response complete: ${fullText.length} chars`);

        let finalResponse = skipPostProcessing ? fullText : await verifyCodeAnswer(prompt || '', fullText);

        if (isDebugMode && !/===CODE_ISSUE_START===/i.test(finalResponse || '')) {
            const safeBody = String(finalResponse || fullText || '').trim();
            finalResponse = `===CODE_ISSUE_START===\n${safeBody || 'No detailed diagnosis generated.'}\n- Fix format missing: line-level patch was not generated.\n- Suggested next step: capture failed test output + relevant code lines together and retry.\n===CODE_ISSUE_END===`;
            sendToRenderer(isFirst ? 'new-response' : 'update-response', finalResponse);
            isFirst = false;
        }

        if (!skipPostProcessing && finalResponse && finalResponse !== fullText) {
            sendToRenderer(isFirst ? 'new-response' : 'update-response', finalResponse);
            isFirst = false;
        }

        console.log(`[VISION] Response completed (${usedProvider}:${usedModel})`);
        saveScreenAnalysis(prompt, finalResponse || fullText, usedModel);

        if (!skipPostProcessing) {
            schedulePostAnswerSelfHeal({
                transcription: prompt || '',
                response: finalResponse || fullText,
                persistType: 'screen',
            });
        }

        return { success: true, text: finalResponse || fullText, model: usedModel };
    } catch (error) {
        console.error('[VISION] Error sending image:', error);
        void reportAppError(error?.code === 'STREAM_STALLED' ? 'screenshot_stalled' : 'screenshot_failed', 'Screenshot answer failed before it finished', {
            error,
        });
        return { success: false, error: error.message };
    }
}

function killExistingSystemAudioDump() {
    return new Promise(resolve => {
        console.log('Checking for existing SystemAudioDump processes...');

        // Kill any existing SystemAudioDump processes
        const killProc = spawn('pkill', ['-f', 'SystemAudioDump'], {
            stdio: 'ignore',
        });

        killProc.on('close', code => {
            if (code === 0) {
                console.log('Killed existing SystemAudioDump processes');
            } else {
                console.log('No existing SystemAudioDump processes found');
            }
            resolve();
        });

        killProc.on('error', err => {
            console.log('Error checking for existing processes (this is normal):', err.message);
            resolve();
        });

        // Timeout after 2 seconds
        setTimeout(() => {
            killProc.kill();
            resolve();
        }, 2000);
    });
}

async function startMacOSAudioCapture() {
    if (process.platform !== 'darwin') return false;

    // Kill any existing SystemAudioDump processes first
    await killExistingSystemAudioDump();

    console.log('Starting macOS audio capture with SystemAudioDump...');

    const { app } = require('electron');
    const path = require('path');

    let systemAudioPath;
    if (app.isPackaged) {
        systemAudioPath = path.join(process.resourcesPath, 'SystemAudioDump');
    } else {
        systemAudioPath = path.join(__dirname, '../assets', 'SystemAudioDump');
    }

    console.log('SystemAudioDump path:', systemAudioPath);

    const spawnOptions = {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
        },
    };

    systemAudioProc = spawn(systemAudioPath, [], spawnOptions);

    if (!systemAudioProc.pid) {
        console.error('Failed to start SystemAudioDump');
        void reportAppError('mac_audio_start_failed', 'Mac system audio capture did not start', { severity: 'critical' });
        return false;
    }

    console.log('SystemAudioDump started with PID:', systemAudioProc.pid);

    const CHUNK_DURATION = 0.1;
    const SAMPLE_RATE = 24000;
    const BYTES_PER_SAMPLE = 2;
    const CHANNELS = 2;
    const CHUNK_SIZE = SAMPLE_RATE * BYTES_PER_SAMPLE * CHANNELS * CHUNK_DURATION;

    let audioBuffer = Buffer.alloc(0);

    systemAudioProc.stdout.on('data', data => {
        audioBuffer = Buffer.concat([audioBuffer, data]);

        while (audioBuffer.length >= CHUNK_SIZE) {
            const chunk = audioBuffer.slice(0, CHUNK_SIZE);
            audioBuffer = audioBuffer.slice(CHUNK_SIZE);

            const monoChunk = CHANNELS === 2 ? convertStereoToMono(chunk) : chunk;

            if (speechStt.isSpeechSTTActive()) {
                speechStt.pushAudio(monoChunk.toString('base64'));
            }

            if (process.env.DEBUG_AUDIO) {
                console.log(`Processed audio chunk: ${chunk.length} bytes`);
                saveDebugAudio(monoChunk, 'system_audio');
            }
        }

        const maxBufferSize = SAMPLE_RATE * BYTES_PER_SAMPLE * 1;
        if (audioBuffer.length > maxBufferSize) {
            audioBuffer = audioBuffer.slice(-maxBufferSize);
        }
    });

    systemAudioProc.stderr.on('data', data => {
        console.error('SystemAudioDump stderr:', data.toString());
    });

    systemAudioProc.on('close', code => {
        console.log('SystemAudioDump process closed with code:', code);
        systemAudioProc = null;
    });

    systemAudioProc.on('error', err => {
        console.error('SystemAudioDump process error:', err);
        void reportAppError('mac_audio_failed', 'Mac system audio capture failed', { error: err });
        systemAudioProc = null;
    });

    return true;
}

function convertStereoToMono(stereoBuffer) {
    const samples = stereoBuffer.length / 4;
    const monoBuffer = Buffer.alloc(samples * 2);

    for (let i = 0; i < samples; i++) {
        const leftSample = stereoBuffer.readInt16LE(i * 4);
        monoBuffer.writeInt16LE(leftSample, i * 2);
    }

    return monoBuffer;
}

function stopMacOSAudioCapture() {
    if (systemAudioProc) {
        console.log('Stopping SystemAudioDump...');
        systemAudioProc.kill('SIGTERM');
        systemAudioProc = null;
    }
}

// Told when a session starts and stops listening, so the capture key is only taken meanwhile.
let notifyListening = () => {};

function setupProviderRuntimeIpcHandlers({ assertSessionAllowed = async () => {}, onListeningChange = () => {} } = {}) {
    notifyListening = active => {
        try {
            onListeningChange(active);
        } catch (error) {
            console.warn('[Session] Listening-change hook failed:', error.message);
            void reportAppError('capture_key_failed', 'Capture key could not be set up for the session', { error, severity: 'warning' });
        }
    };
    ipcMain.handle('resolve-provider-secrets', async (event, accessToken, options = {}) => {
        try {
            ensureStringWithinLimit(accessToken, 256, 'Access token');
            enforceIpcRateLimit(event, 'auth.resolve-provider-secrets', RATE_LIMIT_POLICIES.authResolve);
            enforceTokenScopedLimit('auth.resolve-provider-secrets.token', accessToken, {
                ...RATE_LIMIT_POLICIES.authResolve,
                max: 5,
            });
            const result = await resolveProviderSecrets(accessToken, { consume: false });
            const { gatewayToken, ...safeData } = result.data || {};
            return { ...result, data: safeData };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('clear-runtime-provider-secrets', async () => {
        try {
            clearRuntimeProviderSecrets();
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('initialize-gemini', async (event, apiKey, customPrompt, profile = 'interview', language = 'en-US') => {
        clearTrialSessionTimeout();

        try {
            await assertSessionAllowed();
            ensureStringWithinLimit(apiKey, 256, 'Access token');
            ensureStringWithinLimit(customPrompt || '', 16_000, 'Custom prompt');
            enforceIpcRateLimit(event, 'auth.initialize-gemini', RATE_LIMIT_POLICIES.initializeGemini);
            enforceTokenScopedLimit('auth.initialize-gemini.token', apiKey, RATE_LIMIT_POLICIES.initializeGemini);
            const resolved = await resolveProviderSecrets(apiKey, { consume: true });
            const maxInterviews = Number(resolved?.data?.maxInterviews || 0);
            if (maxInterviews === 3) {
                startThreeUsageSessionTimeout();
            }
        } catch (error) {
            console.error('[Init] Failed to resolve provider secrets:', error.message);
            const refused = /invalid|expired|exhausted|denied|consent|update|too many/i.test(error.message || '');
            void reportAppError(refused ? 'session_start_refused' : 'session_start_failed', refused ? 'Session start refused' : 'Session could not start', {
                error,
                severity: refused ? 'warning' : 'error',
            });
            sendToRenderer('update-status', 'Invalid access token or Supabase unavailable');
            return { success: false, error: error.message || 'Invalid access token or Supabase unavailable' };
        }

        if (!hasLlmKey()) {
            void reportAppError('session_no_answer_service', 'Session started without an answer service', { severity: 'critical' });
            sendToRenderer('update-status', 'OpenAI service is not configured for this session. Contact Hintio support.');
            return { success: false, error: 'OpenAI service is not configured for this session. Contact Hintio support.' };
        }

        const groqKey = getEffectiveGroqApiKey();
        const managedSession = runtimeProviderSecrets?.gatewayToken;
        if (!groqKey && !managedSession) {
            console.error('[Init] Live mode requires a Groq API key for STT â€” add it in settings');
            void reportAppError('session_no_speech_service', 'Session started without a speech service', { severity: 'critical' });
            sendToRenderer('update-status', 'Groq STT key not configured in Supabase');
            return { success: false, error: 'Groq STT key not configured in Supabase' };
        }

        currentProfile = profile;
        currentCustomPrompt = customPrompt;
        const googleSearchEnabled = false;
        currentLanguage = language;
        currentInterviewDomain = getInterviewDomain();
        currentSystemPrompt = getSystemPrompt(profile, customPrompt, googleSearchEnabled, {
            domain: currentInterviewDomain,
            languageCode: currentLanguage,
        });
        initializeNewSession(profile, customPrompt, language);
        micMixer.reset();
        try {
            currentAudioMode = getPreferences().audioMode || 'speaker_only';
        } catch {
            currentAudioMode = 'speaker_only';
        }

        speechStt.startSpeechSTT(
            groqKey,
            language,
            (transcription, timing) => {
                if (isTrialSessionTimedOut) {
                    sendToRenderer('update-status', 'User timedout');
                    return;
                }
                turnTaker.addPiece(transcription, timing);
            },
            managedSession ? (audio, lang) => gatewayTranscribe(managedSession, audio, 'audio/wav', lang) : null,
            reportSpeechError
        );
        sendToRenderer('update-status', 'Listening...');
        console.log(`[Init] Groq Whisper STT started — ${describeLlmConfig()} will handle responses`);
        notifyListening(true);
        return { success: true };
    });

    ipcMain.handle('send-audio-content', async (event, { data, mimeType }) => {
        if (isTrialSessionTimedOut) {
            return { success: false, error: 'User timedout' };
        }

        enforceIpcRateLimit(event, 'session.send-audio-content', RATE_LIMIT_POLICIES.sendAudio);
        ensureStringWithinLimit(data, 131_072, 'Audio chunk');
        ensureStringWithinLimit(mimeType || '', 100, 'Audio MIME type');

        if (speechStt.isSpeechSTTActive()) {
            if (currentAudioMode === 'both') micMixer.speaker(data);
            else speechStt.pushAudio(data);
            return { success: true };
        }
        return { success: false, error: 'Azure STT is not initialized' };
    });

    // Handle microphone audio on a separate channel
    ipcMain.handle('send-mic-audio-content', async (event, { data, mimeType }) => {
        if (isTrialSessionTimedOut) {
            return { success: false, error: 'User timedout' };
        }

        enforceIpcRateLimit(event, 'session.send-mic-audio-content', RATE_LIMIT_POLICIES.sendAudio);
        ensureStringWithinLimit(data, 131_072, 'Audio chunk');
        ensureStringWithinLimit(mimeType || '', 100, 'Audio MIME type');

        if (speechStt.isSpeechSTTActive()) {
            if (currentAudioMode === 'both') micMixer.mic(data);
            else speechStt.pushAudio(data);
            return { success: true };
        }
        return { success: false, error: 'Azure STT is not initialized' };
    });

    ipcMain.handle('send-image-content', async (event, { data, images, prompt, mode }) => {
        try {
            if (isTrialSessionTimedOut) {
                return { success: false, error: 'User timedout' };
            }

            enforceIpcRateLimit(event, 'session.send-image-content', RATE_LIMIT_POLICIES.sendImage);
            const imageList = Array.isArray(images) && images.length > 0 ? images : [data];
            if (imageList.length > 3) return { success: false, error: 'Too many images' };
            const validImages = imageList.filter(img => typeof img === 'string' && img.trim().length > 0);

            if (!validImages.length) {
                console.error('Invalid image data received');
                void reportAppError('screenshot_empty', 'Screenshot arrived empty');
                return { success: false, error: 'Invalid image data' };
            }

            for (const imageBase64 of validImages) {
                ensureStringWithinLimit(imageBase64, 12_000_000, 'Image payload');
                const buffer = Buffer.from(imageBase64, 'base64');
                if (buffer.length < 1000 || buffer.length > 8_000_000) {
                    console.error(`Invalid image size: ${buffer.length} bytes`);
                    void reportAppError('screenshot_bad_size', 'Screenshot had an unusable size', { message: `${buffer.length} bytes` });
                    return { success: false, error: 'Invalid image size' };
                }
            }

            const safePrompt = ensureStringWithinLimit(prompt || '', 16_000, 'Image prompt');
            const safeMode = ensureStringWithinLimit(mode || '', 32, 'Image mode');

            if (!hasLlmKey()) {
                return { success: false, error: 'Gemini API key is not configured' };
            }

            const isDebugMode = safeMode.toLowerCase() === 'debug';
            const result = await sendImageToGemini(validImages, safePrompt, {
                skipPostProcessing: isDebugMode,
                mode: safeMode,
            });
            return result;
        } catch (error) {
            console.error('Error sending image:', error);
            void reportAppError('send_image_failed', 'Screenshot could not be sent', { error });
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('send-text-message', async (event, text, profile = null) => {
        if (isTrialSessionTimedOut) {
            return { success: false, error: 'User timedout' };
        }

        enforceIpcRateLimit(event, 'session.send-text-message', RATE_LIMIT_POLICIES.sendText);
        if (!text || typeof text !== 'string' || text.trim().length === 0) {
            return { success: false, error: 'Invalid text message' };
        }
        const safeText = ensureStringWithinLimit(text, 32_000, 'Text message').trim();

        // Resolve the active profile â€” prefer the passed-in profile, then
        // fall back to the current session profile, then to 'exam' for typed
        // input (a better default than 'interview' which asks for context).
        const resolvedProfile = profile || currentProfile || 'exam';

        // Capture whether profile changed BEFORE initializeNewSession mutates currentProfile.
        const profileChanged = resolvedProfile !== currentProfile;

        if (profileChanged) {
            initializeNewSession(resolvedProfile, currentCustomPrompt);
        }

        // Always keep currentSystemPrompt in sync with the resolved profile.
        if (!currentSystemPrompt || profileChanged) {
            const googleSearchEnabled = true; // conservative default for text queries
            let systemPrompt = getSystemPrompt(resolvedProfile, currentCustomPrompt || '', googleSearchEnabled, {
                domain: currentInterviewDomain,
                languageCode: currentLanguage,
            });

            // Detect if this is an interview-style question and enforce strict pointer format
            const isInterviewStyleQuestion = /\b(how|why|explain|walk me through|compare|difference|implement|build|design|approach)\b/i.test(
                safeText
            );
            if (isInterviewStyleQuestion && !systemPrompt.includes('**CRITICAL: Your answer must be speakable in 30 seconds')) {
                // Append strict format enforcement for interview questions (spaced pointers, simple language)
                systemPrompt += `\n\n**INTERVIEW QUESTION DETECTED - STRICT FORMAT:**\n\n[POINTER 1]\n(One short line. Simple words.)\n\n[POINTER 2]\n(One or two short lines.)\n\n[POINTER 3]\n(One or two short lines.)\n\nUse BLANK LINES between pointers. Use SIMPLE words (no jargon). Give sentence starters, not full explanations. NO because/however/therefore. 30 seconds max.`;
            }

            // The user's own AI Context instructions stay last, so they still override the strict format.
            const ownBlock = userInstructionsBlock(currentCustomPrompt);
            if (ownBlock) systemPrompt = systemPrompt.replace(ownBlock, '') + ownBlock;

            currentSystemPrompt = systemPrompt;
        }

        // Access-token mode (Gemini only)
        try {
            console.log(`[Text] Dispatching ${safeText.length} chars | profile: ${resolvedProfile}`);

            if (hasLlmKey()) {
                sendToGemini(safeText);
                return { success: true };
            }

            return { success: false, error: 'Gemini API key is not configured' };
        } catch (error) {
            console.error('Error sending text:', error);
            void reportAppError('send_text_failed', 'Typed question could not be sent', { error });
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('start-macos-audio', async event => {
        if (process.platform !== 'darwin') {
            return {
                success: false,
                error: 'macOS audio capture only available on macOS',
            };
        }

        try {
            const success = await startMacOSAudioCapture();
            return { success };
        } catch (error) {
            console.error('Error starting macOS audio capture:', error);
            void reportAppError('mac_audio_start_failed', 'Mac system audio capture did not start', { error });
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('stop-macos-audio', async event => {
        try {
            stopMacOSAudioCapture();
            return { success: true };
        } catch (error) {
            console.error('Error stopping macOS audio capture:', error);
            void reportAppError('mac_audio_stop_failed', 'Mac system audio capture did not stop', { error });
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('close-session', async event => {
        try {
            clearTrialSessionTimeout();
            stopMacOSAudioCapture();
            clearRuntimeProviderSecrets();
            turnTaker.reset();
            micMixer.reset();
            notifyListening(false);

            if (speechStt.isSpeechSTTActive()) {
                speechStt.stopSpeechSTT();
            }
            return { success: true };
        } catch (error) {
            console.error('Error closing session:', error);
            void reportAppError('close_session_failed', 'Session did not close cleanly', { error });
            return { success: false, error: error.message };
        }
    });
}

module.exports = {
    sendToRenderer,
    stopMacOSAudioCapture,
    setupProviderRuntimeIpcHandlers,
    clearRuntimeProviderSecrets,
    toggleQuestionCapture,
    getGatewaySessionToken,
};

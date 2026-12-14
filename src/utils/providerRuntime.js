const { GoogleGenAI, Modality } = require('@google/genai');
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
} = require('./interviewProfiles');
const {
    getAvailableModel,
    incrementLimitCount,
    getApiKey,
    getGroqApiKey,
    getAzureApiKey,
    getAzureEndpoint,
    getGeminiModel,
    getInterviewDomain,
    getCredentials,
    incrementCharUsage,
    getModelForToday,
} = require('../storage');
const supabaseConfig = require('./supabaseConfig');
const { randomUUID } = require('node:crypto');
const { gatewayRequest, gatewayJson, gatewayChat, gatewayTranscribe } = require('./managedGateway');
let pendingGatewayRequest = null;
const { connectCloud, sendCloudAudio, sendCloudText, sendCloudImage, closeCloud, isCloudActive, setOnTurnComplete } = require('./cloud');
const azureStt = require('./azureStt');
const speechStt = require('./speechStt');
const { enforceIpcRateLimit, enforceNamedRateLimit, ensureStringWithinLimit, hashValue } = require('./abuseProtection');
const { consumeOpenAIStream } = require('./sseParser');
const { formatSpokenInterviewAnswer } = require('./answerFormatting');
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

// Lazy-loaded to avoid circular dependency (localai.js imports from providerRuntime.js)
let _localai = null;
function getLocalAi() {
    if (!_localai) _localai = require('./localai');
    return _localai;
}

// Provider mode: token-only
let currentProviderMode = 'token';

// Groq conversation history for context
let groqConversationHistory = [];

// Conversation tracking variables
let currentSessionId = null;
let currentTranscription = '';
let conversationHistory = [];
let screenAnalysisHistory = [];
let currentProfile = null;
let currentCustomPrompt = null;
let isInitializingSession = false;
let currentSystemPrompt = null;
let currentVoiceProfile = null;
let currentLanguage = '';
let currentInterviewDomain = '';
let runtimeProviderSecrets = null;
let runtimeSecretsToken = '';
let runtimeSecretsResolvedAt = 0;
let lastAcceptedTranscriptNormalized = '';
// The interviewer's current turn, as heard so far. Speech-to-text splits a long
// question at a thinking pause, so a single question can arrive as two or three
// transcripts. Everything that lands inside the continuation window belongs to
// the same question and is answered in ONE window, not several.
let currentTurnText = '';
let currentTurnStartedAt = 0;
let lastAcceptedTranscriptAt = 0;
let isGeminiResponseInFlight = false;
let pendingInterviewerTranscript = '';
// Set when the queued transcript continues the question already being answered.
let pendingReplacesLast = false;
let trialSessionTimeoutHandle = null;
let isTrialSessionTimedOut = false;

const PROVIDER_SECRETS_CACHE_TTL_MS = 30 * 60 * 1000;
const THREE_USAGE_SESSION_TIMEOUT_MS = 10 * 60 * 1000;
const FAST_INTERVIEW_CUSTOM_CONTEXT_MAX_CHARS = 1400;
const FAST_INTERVIEW_GROQ_HISTORY_TURNS = 4;
const FAST_INTERVIEW_GEMMA_HISTORY_CHARS = 8000;
const FAST_INTERVIEW_MAX_OUTPUT_TOKENS = 420;
// "Why?", "Big-O?", "Explain closures." are real interview questions. A high
// floor here drops exactly the turns where an instant answer matters most.
const MIN_TURN_WORDS = 2;
// Long enough to swallow Whisper re-emitting the same tail, short enough that
// "sorry, could you repeat that?" is not locked out.
const DUPLICATE_TRANSCRIPT_WINDOW_MS = 7000;
const MIN_MEANINGFUL_WORDS = 2;
const QUESTION_LEAD_PATTERN = /^(what|why|how|when|where|who|which|can|could|would|do|does|did|is|are|was|were)\b/;
const PROMPT_LEAD_PATTERN =
    /^(tell me|walk me through|take me through|talk me through|explain|describe|compare|implement|write|build|design|solve|give me|can you|could you|would you|let's|lets|move on|next question|now |suppose|imagine|consider)\b/;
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
const FILLER_WORDS = new Set([
    'um',
    'uh',
    'hmm',
    'huh',
    'mm',
    'mmm',
    'ah',
    'oh',
    'er',
    'erm',
    'hmmm',
    'yeah',
    'yep',
    'nope',
    'okay',
    'ok',
    'right',
    'hmmmmm',
]);
const RATE_LIMIT_POLICIES = {
    authResolve: {
        windowMs: 10 * 60 * 1000,
        max: 8,
        blockDurationMs: 15 * 60 * 1000,
        message: 'Too many login attempts. Please wait before trying again.',
    },
    calibrationTranscribe: {
        windowMs: 5 * 60 * 1000,
        max: 6,
        blockDurationMs: 10 * 60 * 1000,
        message: 'Too many calibration requests. Please try again in a few minutes.',
    },
    calibrationAnalyze: {
        windowMs: 5 * 60 * 1000,
        max: 10,
        blockDurationMs: 10 * 60 * 1000,
        message: 'Too many calibration analysis requests. Please try again shortly.',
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

    for (const [pattern, replacement] of replacements) {
        normalized = normalized.replace(pattern, replacement);
    }

    return normalized;
}

function getGateWordStats(normalizedText = '') {
    const words = String(normalizedText || '')
        .split(' ')
        .filter(Boolean);
    const contentWords = words.filter(word => /[a-z]/.test(word));
    const meaningfulWords = contentWords.filter(word => word.length >= 3 && !FILLER_WORDS.has(word));
    const likelyNoiseTokens = meaningfulWords.filter(word => word.length >= 5 && !/[aeiou]/.test(word));

    return {
        words,
        contentWords,
        meaningfulWords,
        likelyNoiseTokens,
    };
}

function isQuestionLikeTurn(normalizedText = '', stats = null) {
    if (!normalizedText) return false;

    const turnStats = stats || getGateWordStats(normalizedText);
    const wordCount = turnStats.words.length;
    const meaningfulCount = turnStats.meaningfulWords.length;
    const mostlyNoise = turnStats.meaningfulWords.length > 0 && turnStats.likelyNoiseTokens.length / turnStats.meaningfulWords.length >= 0.6;
    if (mostlyNoise) return false;

    if (wordCount < MIN_TURN_WORDS) return false;
    if (meaningfulCount < MIN_MEANINGFUL_WORDS) return false;

    const hasQuestionMark = normalizedText.includes('?');
    const startsWithQuestionCue = QUESTION_LEAD_PATTERN.test(normalizedText);
    const startsWithPromptCue = PROMPT_LEAD_PATTERN.test(normalizedText);
    const hasActionCue =
        /\b(explain|describe|compare|implement|write|build|design|solve|difference|between|approach|complexity|why|how|what|which)\b/.test(
            normalizedText
        );
    const hasComparisonCue = COMPARISON_STYLE_PATTERNS.some(pattern => pattern.test(normalizedText));
    const hasDecisionCue = DECISION_STYLE_PATTERNS.some(pattern => pattern.test(normalizedText));

    // Anything phrased as a question is a question.
    if (hasQuestionMark) return true;
    if (startsWithQuestionCue || startsWithPromptCue) return true;
    if (hasComparisonCue || (hasDecisionCue && hasActionCue)) return true;

    // Imperatives and topic switches ("now the system design part", "take me
    // through the incident") carry no question mark and no lead cue. An action
    // cue plus real content is enough: a false accept costs one cheap Flash
    // call, a false reject costs the interviewer repeating themselves.
    return hasActionCue && meaningfulCount >= 3;
}

// A pause long enough to split the transcript, but short enough that the
// interviewer is plainly still asking the same thing. Beyond this, a new
// transcript is a genuinely new question.
const TURN_CONTINUATION_WINDOW_MS = 12_000;

/**
 * Fold a transcript into the interviewer's current turn.
 *
 * Speech-to-text flushes on silence, so "in your project, what were you
 * predicting, what features did you build, and why XGBoost?" arrives as two or
 * three separate transcripts when the interviewer pauses to think. Answering
 * each one separately gives the candidate several answer windows for a single
 * question, and they cannot flip between windows mid-interview.
 *
 * So a transcript arriving inside the window is appended to what came before,
 * and the whole question is re-answered over the top of the existing answer.
 * The re-answer costs one extra request â€” trivial next to reading a half answer
 * to an interviewer.
 */
function absorbIntoCurrentTurn(transcription) {
    const text = String(transcription || '').trim();
    const now = Date.now();
    const withinWindow = currentTurnText && now - currentTurnStartedAt < TURN_CONTINUATION_WINDOW_MS;

    if (!withinWindow) {
        currentTurnText = text;
        currentTurnStartedAt = now;
        return { text, isContinuation: false };
    }

    // Whisper can re-emit the tail of the previous chunk; don't duplicate it.
    const combined = currentTurnText.toLowerCase().includes(text.toLowerCase())
        ? currentTurnText
        : `${currentTurnText} ${text}`.replace(/\s+/g, ' ').trim();

    currentTurnText = combined;
    console.log(`[TurnGate] Continuation â€” treating as one question (${combined.length} chars)`);
    return { text: combined, isContinuation: true };
}

function shouldDispatchInterviewerTurn(transcription = '') {
    const normalized = normalizeTranscriptForGate(transcription);
    if (!normalized) return { accept: false, reason: 'empty', normalized };

    const stats = getGateWordStats(normalized);
    if (stats.words.length < MIN_TURN_WORDS) {
        return { accept: false, reason: 'too-short', normalized };
    }

    if (stats.meaningfulWords.length < MIN_MEANINGFUL_WORDS) {
        return { accept: false, reason: 'low-signal', normalized };
    }

    if (!isQuestionLikeTurn(normalized, stats)) {
        return { accept: false, reason: 'not-question-like', normalized };
    }

    const now = Date.now();
    const isDuplicate =
        lastAcceptedTranscriptNormalized &&
        normalized === lastAcceptedTranscriptNormalized &&
        now - lastAcceptedTranscriptAt < DUPLICATE_TRANSCRIPT_WINDOW_MS;

    if (isDuplicate) {
        return { accept: false, reason: 'duplicate', normalized };
    }

    lastAcceptedTranscriptNormalized = normalized;
    lastAcceptedTranscriptAt = now;
    return { accept: true, reason: 'accepted', normalized };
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
    if (providerId === 'gemini') {
        const managed = runtimeProviderSecrets?.geminiApiKeys;
        if (managed && managed.length) return parseApiKeys(managed);
        if (runtimeProviderSecrets?.geminiApiKey) return parseApiKeys(runtimeProviderSecrets.geminiApiKey);
        const stored = parseApiKeys(getApiKey());
        if (stored.length) return stored;
    }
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
    if (providerId === 'gemini') {
        const configured = runtimeProviderSecrets?.geminiModel || getGeminiModel();
        if (configured) return configured;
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

/**
 * One Gemini key, for the @google/genai SDK paths that manage their own
 * transport and so cannot use the failover loop. They still get load
 * spreading, which is what keeps them off the rate limit in the first place.
 */
function acquireGeminiKey() {
    keyPools.gemini.setKeys(getProviderKeys('gemini'));
    const lease = keyPools.gemini.acquire();
    return lease ? lease.key : '';
}

function getEffectiveApiKey() {
    return getProviderKeys('gemini')[0] || '';
}

function getEffectiveGroqApiKey() {
    return runtimeProviderSecrets?.groqApiKey || getGroqApiKey();
}

function getEffectiveAzureApiKey() {
    return runtimeProviderSecrets?.azureApiKey || getAzureApiKey();
}

function getEffectiveAzureEndpoint() {
    return runtimeProviderSecrets?.azureEndpoint || getAzureEndpoint();
}

function hasManagedCloudToken() {
    const cloudToken = runtimeProviderSecrets?.cloudToken || '';
    return !!cloudToken.trim();
}

function clearRuntimeProviderSecrets() {
    const previousSession = runtimeProviderSecrets?.gatewayToken;
    if (previousSession) void gatewayRequest(previousSession, { operation: 'close' }, 10000).catch(() => {});
    runtimeProviderSecrets = null;
    pendingGatewayRequest = null;
    runtimeSecretsToken = '';
    runtimeSecretsResolvedAt = 0;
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
    runtimeSecretsResolvedAt = Date.now();
    return result;
}

function formatSpeakerResults(results) {
    let text = '';
    for (const result of results) {
        if (result.transcript && result.speakerId) {
            const speakerLabel = result.speakerId === 1 ? 'Interviewer' : 'Candidate';
            text += `[${speakerLabel}]: ${result.transcript}\n`;
        }
    }
    return text;
}

module.exports.formatSpeakerResults = formatSpeakerResults;

// Audio capture variables
let systemAudioProc = null;
let messageBuffer = '';

// Reconnection variables
let isUserClosing = false;
let sessionParams = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 3;
const RECONNECT_DELAY = 2000;

// Incremented every time a new answer starts rendering. Deferred work
// captures it and bails if the turn moved on, so a late rewrite cannot land on
// top of a newer answer.
let currentAnswerSeq = 0;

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

function startThreeUsageSessionTimeout(providerSessionRef) {
    clearTrialSessionTimeout();
    trialSessionTimeoutHandle = setTimeout(async () => {
        isTrialSessionTimedOut = true;
        pendingInterviewerTranscript = '';
        isGeminiResponseInFlight = false;

        try {
            if (speechStt.isSpeechSTTActive()) {
                speechStt.stopSpeechSTT();
            }
        } catch (error) {
            console.warn('Failed stopping STT on timeout:', error.message);
        }

        if (providerSessionRef?.current) {
            try {
                await providerSessionRef.current.close();
            } catch (error) {
                console.warn('Failed closing provider session on timeout:', error.message);
            }
            providerSessionRef.current = null;
        }

        sendToRenderer('new-response', 'User timedout');
        sendToRenderer('update-status', 'User timedout');
    }, THREE_USAGE_SESSION_TIMEOUT_MS);
}

// Build context message for session restoration
function buildContextMessage() {
    const lastTurns = conversationHistory.slice(-20);
    const validTurns = lastTurns.filter(turn => turn.transcription?.trim() && turn.ai_response?.trim());

    if (validTurns.length === 0) return null;

    const contextLines = validTurns.map(turn => `[Interviewer]: ${turn.transcription.trim()}\n[Your answer]: ${turn.ai_response.trim()}`);

    return `Session reconnected. Here's the conversation so far:\n\n${contextLines.join('\n\n')}\n\nContinue from here.`;
}

// Conversation management functions
function initializeNewSession(profile = null, customPrompt = null, language = '') {
    currentSessionId = Date.now().toString();
    currentTranscription = '';
    conversationHistory = [];
    screenAnalysisHistory = [];
    groqConversationHistory = [];
    pendingInterviewerTranscript = '';
    currentTurnText = '';
    currentTurnStartedAt = 0;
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

function resolveSelfHealProvider(preferredProvider = null) {
    if (preferredProvider === 'gemini' || preferredProvider === 'groq') {
        return preferredProvider;
    }
    if (hasLlmKey()) return 'llm';
    if (hasGroqKey()) return 'groq';
    return null;
}

async function schedulePostAnswerSelfHeal({ transcription, response, provider = null, persistType = null }) {
    const baseText = String(response || '').trim();
    if (!baseText) return;
    if (!isLikelyCodingPrompt(transcription || '', baseText)) return;

    const healProvider = resolveSelfHealProvider(provider);
    if (!healProvider) return;

    const seqAtSchedule = currentAnswerSeq;

    setTimeout(async () => {
        try {
            const healed = await maybeHumanizeCodeResponse(transcription || '', baseText, healProvider);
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
        }
    }, 1000);
}

function getCurrentSessionData() {
    return {
        sessionId: currentSessionId,
        history: conversationHistory,
    };
}

// â”€â”€ Intelligent auto-advance logic â”€â”€
/**
 * Determines if a new response should auto-advance the UI or stay on current response.
 * In speaker-only mode, prevents jumping to follow-up questions until user answers first.
 * @param {string} newResponse - The new AI response text
 * @returns {boolean} true if should auto-advance, false if should wait for user answer
 */
async function getEnabledTools() {
    const tools = [];

    // Check if Google Search is enabled (default: true)
    const googleSearchEnabled = await getStoredSetting('googleSearchEnabled', 'true');
    console.log('Google Search enabled:', googleSearchEnabled);

    if (googleSearchEnabled === 'true') {
        tools.push({ googleSearch: {} });
        console.log('Added Google Search tool');
    } else {
        console.log('Google Search tool disabled');
    }

    return tools;
}

async function getStoredSetting(key, defaultValue) {
    try {
        const windows = BrowserWindow.getAllWindows();
        if (windows.length > 0) {
            // Try to get setting from renderer process localStorage
            const value = await windows[0].webContents.executeJavaScript(`
                (function() {
                    try {
                        if (typeof localStorage === 'undefined') {
                            console.log('localStorage not available yet for ${key}');
                            return '${defaultValue}';
                        }
                        const stored = localStorage.getItem('${key}');
                        console.log('Retrieved setting ${key}:', stored);
                        return stored || '${defaultValue}';
                    } catch (e) {
                        console.error('Error accessing localStorage for ${key}:', e);
                        return '${defaultValue}';
                    }
                })()
            `);
            return value;
        }
    } catch (error) {
        console.error('Error getting stored setting for', key, ':', error.message);
    }
    console.log('Using default value for', key, ':', defaultValue);
    return defaultValue;
}

// helper to check if groq has been configured
function hasGroqKey() {
    const key = getEffectiveGroqApiKey();
    return key && key.trim() !== '';
}

// helper to check if the Gemini LLM (AI Studio free tier) has been configured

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

    const compactContext = compactFastContext(customContext);
    const finalPrompt = compactContext ? `${basePrompt}\n\nCandidate context:\n${compactContext}` : basePrompt;

    // Re-enforce the shape at the end, where it has the most effect.
    return `${finalPrompt}\n\n**REMEMBER: about ${questionShape.seconds} seconds of speech. Hold the shape above. Blank lines between parts. No paragraphs.**`;
}

function trimConversationHistoryForGemma(history, maxChars = 42000) {
    if (!history || history.length === 0) return [];
    let totalChars = 0;
    const trimmed = [];

    for (let i = history.length - 1; i >= 0; i--) {
        const turn = history[i];
        const turnChars = (turn.content || '').length;

        if (totalChars + turnChars > maxChars) break;
        totalChars += turnChars;
        trimmed.unshift(turn);
    }
    return trimmed;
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

function buildCodeHumanizerMessages(transcription, draftResponse) {
    return [
        {
            role: 'system',
            content: `You are a code uniqueness rewriter. Rewrite the candidate answer to reduce plagiarism/code-similarity risk while preserving correctness.

Rules:
- Keep the same language and the same functional behavior.
- Preserve output and complexity class unless a clearly better variant exists.
- Avoid the most canonical textbook structure when a valid alternative exists.
- Rename variables and helper names naturally (not random gibberish), and vary control-flow layout.
- Keep the explanation concise and interview-spoken, then code.
- Do not add unsafe hacks, dead code, or unnecessary libraries.
- Return only the rewritten answer text.`,
        },
        {
            role: 'user',
            content: `Interview question/context:\n${transcription}\n\nDraft answer to rewrite:\n${draftResponse}`,
        },
    ];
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
- Return only the final code/answer text with no explanation.`,
        },
        {
            role: 'user',
            content: `Problem context:\n${transcription}\n\nCandidate answer:\n${candidateResponse}`,
        },
    ];
}

async function humanizeCodeResponseWithGroq(groqApiKey, model, transcription, draftResponse) {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${groqApiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            model,
            messages: buildCodeHumanizerMessages(transcription, draftResponse),
            stream: false,
            temperature: 0.7,
            top_p: 0.95,
            max_tokens: 1024,
        }),
        signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Groq humanizer failed (${response.status}): ${errorText}`);
    }

    const payload = await response.json();
    return (payload?.choices?.[0]?.message?.content || '').trim();
}

async function humanizeCodeResponseWithLlm(providers, transcription, draftResponse) {
    return fetchLlmText({
        providers,
        messages: buildCodeHumanizerMessages(transcription, draftResponse),
        temperature: 1,
        maxTokens: OUTPUT_BUDGET.verify,
        deeper: true,
    });
}

async function verifyCodeResponseWithGroq(groqApiKey, model, transcription, candidateResponse) {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${groqApiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            model,
            messages: buildCodeVerifierMessages(transcription, candidateResponse),
            stream: false,
            temperature: 0.2,
            top_p: 0.9,
            max_tokens: 1024,
        }),
        signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Groq verifier failed (${response.status}): ${errorText}`);
    }

    const payload = await response.json();
    return (payload?.choices?.[0]?.message?.content || '').trim();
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

async function maybeHumanizeCodeResponse(transcription, draftResponse, provider) {
    if (!draftResponse || !isLikelyCodingPrompt(transcription, draftResponse)) {
        return draftResponse;
    }

    try {
        if (provider === 'groq') {
            const groqApiKey = getEffectiveGroqApiKey();
            const model = getModelForToday();
            if (!groqApiKey || !model) return draftResponse;
            const verified = await verifyCodeResponseWithGroq(groqApiKey, model, transcription, draftResponse);
            return verified || draftResponse;
        }

        if (provider === 'gemini') {
            const providers = getLlmProviders();
            if (!providers.length) return draftResponse;
            const verified = await verifyCodeResponseWithLlm(providers, transcription, draftResponse);
            return verified || draftResponse;
        }
    } catch (error) {
        console.warn('Code verifier failed; using original response:', error.message);
    }

    return draftResponse;
}

function extractAzureRegion(endpoint = '') {
    const match = String(endpoint).match(/[a-z0-9-]+\.(\w+)\.cognitiveservices\.azure\.com/i);
    return match ? match[1] : null;
}

function extractJsonObject(text = '') {
    const jsonMatch = String(text || '').match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    try {
        return JSON.parse(jsonMatch[0]);
    } catch {
        return null;
    }
}

async function transcribeCalibrationAudioSecure(accessToken, audioBase64, mimeType = 'audio/webm;codecs=opus', language = 'en-US') {
    const resolved = await resolveProviderSecrets(accessToken, { consume: true });
    return gatewayTranscribe(resolved.data.gatewayToken, Buffer.from(String(audioBase64 || ''), 'base64'), mimeType, language);
}

async function analyzeCalibrationProfileSecure(accessToken, prompt) {
    await resolveProviderSecrets(accessToken, { consume: true });
    const text = await fetchLlmText({ providers: getLlmProviders(), messages: [{ role: 'user', content: prompt }], maxTokens: 1500, deeper: true });
    const profile = extractJsonObject(text);
    if (!profile) throw new Error('Calibration returned no profile. Please retry.');
    return profile;
}

async function sendToGroq(transcription) {
    const groqApiKey = getEffectiveGroqApiKey();
    if (!groqApiKey) {
        console.log('No Groq API key configured, skipping Groq response');
        return;
    }

    if (!transcription || transcription.trim() === '') {
        console.log('Empty transcription, skipping Groq');
        return;
    }

    const modelToUse = getModelForToday();
    if (!modelToUse) {
        console.log('All Groq daily limits exhausted');
        sendToRenderer('update-status', 'Groq limits reached for today');
        return;
    }

    console.log(`[Groq] Dispatching ${transcription.length} transcript chars (${modelToUse})`);

    groqConversationHistory.push({
        role: 'user',
        content: transcription.trim(),
    });

    const isInterview = isInterviewProfile(currentProfile);
    const questionShape = classifyInterviewQuestion(transcription);
    const historyToSend = isInterview ? groqConversationHistory.slice(-FAST_INTERVIEW_GROQ_HISTORY_TURNS) : groqConversationHistory;
    const systemPrompt = isInterview
        ? buildFastInterviewSystemPrompt(questionShape, currentCustomPrompt)
        : currentSystemPrompt || 'You are a helpful assistant.';
    const systemPromptChars = systemPrompt.length;
    const historyChars = historyToSend.reduce((sum, msg) => sum + (msg.content || '').length, 0);
    const requestStartedAt = Date.now();
    let firstTokenAt = 0;

    logLatencyStart('Groq', {
        model: modelToUse,
        promptChars: systemPromptChars,
        historyChars,
        isInterview,
    });

    if (groqConversationHistory.length > 20) {
        groqConversationHistory = groqConversationHistory.slice(-20);
    }

    try {
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${groqApiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: modelToUse,
                messages: [{ role: 'system', content: systemPrompt }, ...historyToSend],
                stream: true,
                temperature: isInterview ? 0.25 : 0.3,
                top_p: 0.85,
                max_tokens: isInterview ? FAST_INTERVIEW_MAX_OUTPUT_TOKENS : 1024,
            }),
            signal: AbortSignal.timeout(45_000),
        });

        if (!response.ok) {
            const errorText = await response.text();
            console.error('Groq API error:', response.status, errorText);
            logLatencyError('Groq', requestStartedAt, {
                status: response.status,
                promptChars: systemPromptChars,
                historyChars,
                isInterview,
            });
            sendToRenderer('update-status', `Groq error: ${response.status}`);
            return;
        }

        let fullText = '';
        let isFirst = true;

        await consumeOpenAIStream(response.body, token => {
            if (!firstTokenAt) firstTokenAt = Date.now();
            fullText += token;
            const displayText = formatInterviewAnswer(stripThinkingTags(fullText), questionShape);
            if (displayText) {
                sendToRenderer(isFirst ? 'new-response' : 'update-response', displayText);
                isFirst = false;
            }
        });

        const cleanedResponse = stripThinkingTags(fullText);
        const finalResponse = await maybeHumanizeCodeResponse(transcription, cleanedResponse, 'groq');
        const interviewResponse = isInterview ? formatInterviewAnswer(finalResponse, questionShape) : finalResponse;
        if (finalResponse && finalResponse !== cleanedResponse) {
            sendToRenderer(isFirst ? 'new-response' : 'update-response', interviewResponse);
            isFirst = false;
        }
        const modelKey = modelToUse.split('/').pop();

        const inputChars = systemPromptChars + historyChars;
        const outputChars = interviewResponse.length;

        incrementCharUsage('groq', modelKey, inputChars + outputChars);

        if (finalResponse) {
            groqConversationHistory.push({
                role: 'assistant',
                content: interviewResponse,
            });

            if (groqConversationHistory.length > (isInterview ? 12 : 20)) {
                groqConversationHistory = groqConversationHistory.slice(isInterview ? -12 : -20);
            }

            saveConversationTurn(transcription, interviewResponse);
            schedulePostAnswerSelfHeal({
                transcription,
                response: interviewResponse,
                provider: 'groq',
                persistType: 'conversation',
            });
        }

        const totalMs = Date.now() - requestStartedAt;
        const ttftMs = firstTokenAt ? firstTokenAt - requestStartedAt : totalMs;
        console.log(
            `[Latency][Groq] ttftMs=${ttftMs} totalMs=${totalMs} promptChars=${systemPromptChars} historyChars=${historyChars} isInterview=${isInterview}`
        );

        console.log(`Groq response completed (${modelToUse})`);
        sendToRenderer('update-status', 'Listening...');
    } catch (error) {
        console.error('Error calling Groq API:', error);
        logLatencyError('Groq', requestStartedAt, {
            message: error.message || 'request_failed',
            promptChars: systemPromptChars,
            historyChars,
            isInterview,
        });
        sendToRenderer('update-status', 'Groq error: ' + error.message);
    }
}

// Compact interview prompt - keeps input tokens low for fast TTFT

/**
 * @param {string} transcription   the interviewer's question
 * @param {{replaceLast?: boolean}} [options]
 *   replaceLast overwrites the answer already on screen instead of opening a
 *   new window â€” used when the interviewer's question arrived in pieces.
 */
async function sendToGemini(transcription, options = {}) {
    if (isGeminiResponseInFlight) {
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
    const systemPrompt = isInterview
        ? buildFastInterviewSystemPrompt(questionShape, currentCustomPrompt)
        : currentSystemPrompt || buildFastInterviewSystemPrompt(questionShape, currentCustomPrompt);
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
            messages: [{ role: 'system', content: systemPrompt }, ...historyToSend, { role: 'user', content: transcription.trim() }],
            stream: true,
            temperature: 1,
            // Reasoning tokens are drawn from this same budget, so it carries
            // headroom: too small and a thinking model returns nothing at all.
            maxTokens: OUTPUT_BUDGET.live,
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
        let isFirst = !options.replaceLast;
        let lastDisplayed = '';

        await consumeOpenAIStream(response.body, token => {
            if (!firstTokenAt) firstTokenAt = Date.now();
            fullText += token;
            // Only pay for the strip when a tag could actually be present â€”
            // this runs on every token over the whole accumulated answer.
            const displayText = fullText.includes('<') ? stripThinkingTags(fullText) : fullText;
            if (displayText) {
                sendToRenderer(isFirst ? 'new-response' : 'update-response', displayText);
                lastDisplayed = displayText;
                isFirst = false;
            }
        });

        const cleanedResponse = stripThinkingTags(fullText);

        // The code verifier is NOT awaited here. It only fires on coding
        // prompts, it is a second non-streaming round trip, and
        // schedulePostAnswerSelfHeal below already runs exactly the same pass a
        // second later â€” awaiting it held the turn gate open (blocking the next
        // question) to do work that was about to be repeated anyway.
        const finalResponse = cleanedResponse;
        const interviewResponse = isInterview ? formatInterviewAnswer(finalResponse, questionShape) : finalResponse;

        // Show the formatted answer whenever it differs from what actually
        // reached the screen. The old check compared against the pre-humanizer
        // text, so for every non-coding answer the formatted version was
        // computed, stored and then never displayed.
        if (interviewResponse && interviewResponse !== lastDisplayed) {
            sendToRenderer(isFirst ? 'new-response' : 'update-response', interviewResponse);
            isFirst = false;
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
                provider: 'gemini',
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
        logLatencyError('LLM', requestStartedAt, {
            message: error.message || 'request_failed',
            promptChars: systemPromptChars,
            historyChars,
            isInterview,
        });
        sendToRenderer('update-status', 'LLM error: ' + error.message);
    } finally {
        isGeminiResponseInFlight = false;
        if (pendingInterviewerTranscript) {
            const queuedTranscript = pendingInterviewerTranscript;
            const queuedReplaces = pendingReplacesLast;
            pendingInterviewerTranscript = '';
            pendingReplacesLast = false;
            console.log(
                queuedReplaces ? '[TurnGate] Re-answering the full question in place' : '[TurnGate] Processing queued interviewer transcript'
            );
            sendToRenderer('update-status', 'Processing...');
            sendToGemini(queuedTranscript, { replaceLast: queuedReplaces });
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

${String(prompt || '')}`,
                },
                {
                    role: 'user',
                    content: userContent,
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
            return { success: false, error: describeLlmError(getProvider(usedProvider), response.status, errorText) };
        }

        let fullText = '';
        let isFirst = true;

        console.log(`[VISION] Receiving response from ${usedProvider}:${usedModel}...`);

        await consumeOpenAIStream(response.body, token => {
            fullText += token;
            sendToRenderer(isFirst ? 'new-response' : 'update-response', formatInterviewAnswer(fullText, getQuestionShape('coding')));
            isFirst = false;
        });

        console.log(`[VISION] Response complete: ${fullText.length} chars`);

        let finalResponse = skipPostProcessing ? fullText : await maybeHumanizeCodeResponse(prompt || '', fullText, 'gemini');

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
                provider: 'gemini',
                persistType: 'screen',
            });
        }

        return { success: true, text: finalResponse || fullText, model: usedModel };
    } catch (error) {
        console.error('[VISION] Error sending image:', error);
        return { success: false, error: error.message };
    }
}

async function sendToGemma(transcription) {
    const apiKey = acquireGeminiKey();
    if (!apiKey) {
        console.log('No Gemini API key configured');
        return;
    }

    if (!transcription || transcription.trim() === '') {
        console.log('Empty transcription, skipping Gemma');
        return;
    }

    console.log(`[Gemma] Dispatching ${transcription.length} transcript chars`);

    groqConversationHistory.push({
        role: 'user',
        content: transcription.trim(),
    });

    const isInterview = isInterviewProfile(currentProfile);
    const questionShape = classifyInterviewQuestion(transcription);
    const trimmedHistory = trimConversationHistoryForGemma(groqConversationHistory, isInterview ? FAST_INTERVIEW_GEMMA_HISTORY_CHARS : 42000);
    const systemPrompt = isInterview
        ? buildFastInterviewSystemPrompt(questionShape, currentCustomPrompt)
        : currentSystemPrompt || 'You are a helpful assistant.';
    const systemPromptChars = systemPrompt.length;
    const historyChars = trimmedHistory.reduce((sum, msg) => sum + (msg.content || '').length, 0);
    const requestStartedAt = Date.now();
    let firstTokenAt = 0;

    logLatencyStart('Gemma', {
        model: 'gemma-3-27b-it',
        promptChars: systemPromptChars,
        historyChars,
        isInterview,
    });

    try {
        const ai = new GoogleGenAI({ apiKey: apiKey });

        const messages = trimmedHistory.map(msg => ({
            role: msg.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: msg.content }],
        }));

        const messagesWithSystem = [
            { role: 'user', parts: [{ text: systemPrompt }] },
            { role: 'model', parts: [{ text: 'Understood. I will follow these instructions.' }] },
            ...messages,
        ];

        const response = await ai.models.generateContentStream({
            model: 'gemma-3-27b-it',
            contents: messagesWithSystem,
        });

        let fullText = '';
        let isFirst = true;

        for await (const chunk of response) {
            const chunkText = chunk.text;
            if (chunkText) {
                if (!firstTokenAt) firstTokenAt = Date.now();
                fullText += chunkText;
                sendToRenderer(isFirst ? 'new-response' : 'update-response', formatInterviewAnswer(fullText, questionShape));
                isFirst = false;
            }
        }

        const inputChars = systemPromptChars + historyChars;
        const outputChars = fullText.length;

        incrementCharUsage('gemini', 'gemma-3-27b-it', inputChars + outputChars);

        if (fullText.trim()) {
            const interviewResponse = isInterview ? formatInterviewAnswer(fullText, questionShape) : fullText;
            groqConversationHistory.push({
                role: 'assistant',
                content: interviewResponse.trim(),
            });

            if (groqConversationHistory.length > 40) {
                groqConversationHistory = groqConversationHistory.slice(isInterview ? -16 : -40);
            }

            saveConversationTurn(transcription, interviewResponse);
            schedulePostAnswerSelfHeal({
                transcription,
                response: interviewResponse,
                provider: null,
                persistType: 'conversation',
            });
        }

        const totalMs = Date.now() - requestStartedAt;
        const ttftMs = firstTokenAt ? firstTokenAt - requestStartedAt : totalMs;
        console.log(
            `[Latency][Gemma] ttftMs=${ttftMs} totalMs=${totalMs} promptChars=${systemPromptChars} historyChars=${historyChars} isInterview=${isInterview}`
        );

        console.log('Gemma response completed');
        sendToRenderer('update-status', 'Listening...');
    } catch (error) {
        console.error('Error calling Gemma API:', error);
        logLatencyError('Gemma', requestStartedAt, {
            message: error.message || 'request_failed',
            promptChars: systemPromptChars,
            historyChars,
            isInterview,
        });
        sendToRenderer('update-status', 'Gemma error: ' + error.message);
    }
}

async function initializeLegacyLiveSession(apiKey, customPrompt = '', profile = 'interview', language = 'en-US', isReconnect = false) {
    if (isInitializingSession) {
        console.log('Session initialization already in progress');
        return false;
    }

    isInitializingSession = true;
    if (!isReconnect) {
        sendToRenderer('session-initializing', true);
    }

    // Store params for reconnection
    if (!isReconnect) {
        sessionParams = { apiKey, customPrompt, profile, language };
        reconnectAttempts = 0;
    }

    const client = new GoogleGenAI({
        vertexai: false,
        apiKey: apiKey,
        httpOptions: { apiVersion: 'v1alpha' },
    });

    // Get enabled tools first to determine Google Search status
    const enabledTools = await getEnabledTools();
    const googleSearchEnabled = enabledTools.some(tool => tool.googleSearch);

    // Load voice profile from storage for style adaptation
    const { getVoiceProfile } = require('../storage');
    currentVoiceProfile = getVoiceProfile();
    const systemPrompt = getSystemPrompt(profile, customPrompt, googleSearchEnabled, currentVoiceProfile, {
        domain: currentInterviewDomain,
        languageCode: currentLanguage,
    });
    currentSystemPrompt = systemPrompt; // Store for Groq

    // Initialize new conversation session only on first connect
    if (!isReconnect) {
        initializeNewSession(profile, customPrompt);
    }

    try {
        const session = await client.live.connect({
            model: 'gemini-live-2.5-flash-native-audio',
            callbacks: {
                onopen: function () {
                    sendToRenderer('update-status', 'Live session connected');
                },
                onmessage: function (message) {
                    if (message.serverContent?.inputTranscription?.results) {
                        const results = message.serverContent.inputTranscription.results;
                        currentTranscription += formatSpeakerResults(results);
                    } else if (message.serverContent?.inputTranscription?.text) {
                        const text = message.serverContent.inputTranscription.text;
                        if (text.trim() !== '') {
                            // If we can't determine speaker, assume it's continuation
                            currentTranscription += text;
                        }
                    }

                    // Fire Gemini as soon as user's speech turn ends â€” don't wait
                    // for Gemini to generate any response (we don't use it).
                    if (message.serverContent?.turnComplete) {
                        if (currentTranscription.trim() !== '') {
                            const transcriptionToSend = currentTranscription;
                            currentTranscription = '';
                            if (hasLlmKey()) {
                                sendToGemini(transcriptionToSend);
                            } else if (hasGroqKey()) {
                                sendToGroq(transcriptionToSend);
                            } else {
                                sendToGemma(transcriptionToSend);
                            }
                        }
                        messageBuffer = '';
                        sendToRenderer('update-status', 'Listening...');
                    }
                },
                onerror: function (e) {
                    console.log('Session error:', e.message);
                    sendToRenderer('update-status', 'Error: ' + e.message);
                },
                onclose: function (e) {
                    console.log('Session closed:', e.reason);

                    // Don't reconnect if user intentionally closed
                    if (isUserClosing) {
                        isUserClosing = false;
                        sendToRenderer('update-status', 'Session closed');
                        return;
                    }

                    // Attempt reconnection
                    if (sessionParams && reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                        attemptReconnect();
                    } else {
                        sendToRenderer('update-status', 'Session closed');
                    }
                },
            },
            config: {
                // TEXT modality only â€” Gemini transcribes audio but never synthesises
                // an audio reply, so turnComplete fires as soon as speech ends.
                responseModalities: [Modality.TEXT],
                // Minimal input transcription â€” no diarization, no proactive audio.
                // Diarization adds ~0.5-1s before turnComplete fires.
                inputAudioTranscription: {},
                contextWindowCompression: { slidingWindow: {} },
                speechConfig: { languageCode: language },
                // Tell Gemini not to generate any text reply either â€” just transcribe.
                systemInstruction: {
                    parts: [{ text: 'You are a transcription-only service. Never generate any response or reply. Only transcribe what is spoken.' }],
                },
            },
        });

        isInitializingSession = false;
        if (!isReconnect) {
            sendToRenderer('session-initializing', false);
        }
        return session;
    } catch (error) {
        console.error('Failed to initialize Gemini session:', error);
        isInitializingSession = false;
        if (!isReconnect) {
            sendToRenderer('session-initializing', false);
        }
        return null;
    }
}

async function attemptReconnect() {
    reconnectAttempts++;
    console.log(`Reconnection attempt ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}`);

    // Clear stale buffers
    messageBuffer = '';
    currentTranscription = '';
    // Don't reset groqConversationHistory to preserve context across reconnects

    sendToRenderer('update-status', `Reconnecting... (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);

    // Wait before attempting
    await new Promise(resolve => setTimeout(resolve, RECONNECT_DELAY));

    try {
        const session = await initializeLegacyLiveSession(
            sessionParams.apiKey,
            sessionParams.customPrompt,
            sessionParams.profile,
            sessionParams.language,
            true // isReconnect
        );

        if (session && global.providerSessionRef) {
            global.providerSessionRef.current = session;

            // Restore context from conversation history via text message
            const contextMessage = buildContextMessage();
            if (contextMessage) {
                try {
                    console.log('Restoring conversation context...');
                    await session.sendRealtimeInput({ text: contextMessage });
                } catch (contextError) {
                    console.error('Failed to restore context:', contextError);
                    // Continue without context - better than failing
                }
            }

            // Don't reset reconnectAttempts here - let it reset on next fresh session
            sendToRenderer('update-status', 'Reconnected! Listening...');
            console.log('Session reconnected successfully');
            return true;
        }
    } catch (error) {
        console.error(`Reconnection attempt ${reconnectAttempts} failed:`, error);
    }

    // If we still have attempts left, try again
    if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        return attemptReconnect();
    }

    // Max attempts reached - notify frontend
    console.log('Max reconnection attempts reached');
    sendToRenderer('reconnect-failed', {
        message: 'Tried 3 times to reconnect. Must be upstream/network issues. Try restarting or download updated app from site.',
    });
    sessionParams = null;
    return false;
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

async function startMacOSAudioCapture(providerSessionRef) {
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

            if (currentProviderMode === 'cloud') {
                sendCloudAudio(monoChunk);
            } else if (currentProviderMode === 'local') {
                getLocalAi().processLocalAudio(monoChunk);
            } else {
                const base64Data = monoChunk.toString('base64');
                if (speechStt.isSpeechSTTActive()) {
                    speechStt.pushAudio(base64Data);
                }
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

async function sendAudioToLegacyLiveSession(base64Data, providerSessionRef) {
    if (!providerSessionRef.current) return;

    try {
        process.stdout.write('.');
        await providerSessionRef.current.sendRealtimeInput({
            audio: {
                data: base64Data,
                mimeType: 'audio/pcm;rate=24000',
            },
        });
    } catch (error) {
        console.error('Error sending audio to Gemini:', error);
    }
}

async function sendImageToLegacyHttp(base64Data, prompt) {
    // Get available model based on rate limits
    const model = getAvailableModel();

    const apiKey = acquireGeminiKey();
    if (!apiKey) {
        return { success: false, error: 'No API key configured' };
    }

    try {
        const ai = new GoogleGenAI({ apiKey: apiKey });

        const contents = [
            {
                inlineData: {
                    mimeType: 'image/jpeg',
                    data: base64Data,
                },
            },
            { text: prompt },
        ];

        // System instruction for excellent code and answers
        const systemInstruction = `You provide direct, minimal answers.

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

        console.log(`Sending image to ${model} (streaming)...`);
        const response = await ai.models.generateContentStream({
            model: model,
            contents: contents,
            config: {
                systemInstruction: systemInstruction,
            },
        });

        // Increment count after successful call
        incrementLimitCount(model);

        // Stream the response
        let fullText = '';
        let isFirst = true;
        for await (const chunk of response) {
            const chunkText = chunk.text;
            if (chunkText) {
                fullText += chunkText;
                // Send to renderer - new response for first chunk, update for subsequent
                sendToRenderer(isFirst ? 'new-response' : 'update-response', fullText);
                isFirst = false;
            }
        }

        const finalResponse = await maybeHumanizeCodeResponse(prompt || '', fullText, 'gemini');
        if (finalResponse && finalResponse !== fullText) {
            sendToRenderer(isFirst ? 'new-response' : 'update-response', finalResponse);
            isFirst = false;
        }

        console.log(`Image response completed from ${model}`);

        // Save screen analysis to history
        saveScreenAnalysis(prompt, finalResponse || fullText, model);
        schedulePostAnswerSelfHeal({
            transcription: prompt || '',
            response: finalResponse || fullText,
            provider: null,
            persistType: 'screen',
        });

        return { success: true, text: finalResponse || fullText, model: model };
    } catch (error) {
        console.error('Error sending image to Gemini HTTP:', error);
        return { success: false, error: error.message };
    }
}

function setupProviderRuntimeIpcHandlers(providerSessionRef, { assertSessionAllowed = async () => {} } = {}) {
    // Store the providerSessionRef globally for reconnection access
    global.providerSessionRef = providerSessionRef;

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

    ipcMain.handle('auth:calibration-transcribe', async (event, payload = {}) => {
        try {
            const accessToken = String(payload.accessToken || '').trim();
            const audioBase64 = ensureStringWithinLimit(payload.audioBase64 || '', 12 * 1024 * 1024, 'Calibration audio');
            const mimeType = String(payload.mimeType || 'audio/webm;codecs=opus');
            const language = String(payload.language || 'en-US');

            if (!accessToken) {
                return { success: false, error: 'Access token is required' };
            }
            if (!audioBase64) {
                return { success: false, error: 'Calibration audio is required' };
            }

            enforceIpcRateLimit(event, 'auth.calibration-transcribe', RATE_LIMIT_POLICIES.calibrationTranscribe);
            enforceTokenScopedLimit('auth.calibration-transcribe.token', accessToken, RATE_LIMIT_POLICIES.calibrationTranscribe);
            const text = await transcribeCalibrationAudioSecure(accessToken, audioBase64, mimeType, language);
            return { success: true, text };
        } catch (error) {
            console.error('Calibration transcription failed:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('auth:calibration-analyze', async (event, payload = {}) => {
        try {
            const accessToken = String(payload.accessToken || '').trim();
            const prompt = ensureStringWithinLimit(payload.prompt || '', 12_000, 'Analysis prompt').trim();

            if (!accessToken) {
                return { success: false, error: 'Access token is required' };
            }
            if (!prompt) {
                return { success: false, error: 'Analysis prompt is required' };
            }

            enforceIpcRateLimit(event, 'auth.calibration-analyze', RATE_LIMIT_POLICIES.calibrationAnalyze);
            enforceTokenScopedLimit('auth.calibration-analyze.token', accessToken, RATE_LIMIT_POLICIES.calibrationAnalyze);
            const profile = await analyzeCalibrationProfileSecure(accessToken, prompt);
            return { success: true, profile };
        } catch (error) {
            console.error('Calibration profile analysis failed:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('initialize-cloud', async () => {
        sendToRenderer('update-status', 'Access token mode only');
        return false;
    });

    ipcMain.handle('initialize-gemini', async (event, apiKey, customPrompt, profile = 'interview', language = 'en-US') => {
        currentProviderMode = 'token';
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
                startThreeUsageSessionTimeout(providerSessionRef);
            }
        } catch (error) {
            console.error('[Init] Failed to resolve provider secrets:', error.message);
            sendToRenderer('update-status', 'Invalid access token or Supabase unavailable');
            return { success: false, error: error.message || 'Invalid access token or Supabase unavailable' };
        }

        if (!hasLlmKey()) {
            sendToRenderer('update-status', 'OpenAI service is not configured for this session. Contact Hintio support.');
            return { success: false, error: 'OpenAI service is not configured for this session. Contact Hintio support.' };
        }

        const groqKey = getEffectiveGroqApiKey();
        const managedSession = runtimeProviderSecrets?.gatewayToken;
        if (!groqKey && !managedSession) {
            console.error('[Init] Live mode requires a Groq API key for STT â€” add it in settings');
            sendToRenderer('update-status', 'Groq STT key not configured in Supabase');
            return { success: false, error: 'Groq STT key not configured in Supabase' };
        }

        currentProfile = profile;
        currentCustomPrompt = customPrompt;
        const googleSearchEnabled = false;
        currentLanguage = language;
        currentInterviewDomain = getInterviewDomain();
        currentSystemPrompt = getSystemPrompt(profile, customPrompt, googleSearchEnabled, null, {
            domain: currentInterviewDomain,
            languageCode: currentLanguage,
        });
        initializeNewSession(profile, customPrompt, language);

        speechStt.startSpeechSTT(
            groqKey,
            language,
            transcription => {
                if (isTrialSessionTimedOut) {
                    sendToRenderer('update-status', 'User timedout');
                    return;
                }

                const gate = shouldDispatchInterviewerTurn(transcription);
                if (!gate.accept) {
                    console.log(`[TurnGate] Ignored transcript (${gate.reason}), ${String(transcription || '').length} chars`);
                    sendToRenderer('update-status', 'Listening...');
                    return;
                }

                const turn = absorbIntoCurrentTurn(transcription);

                if (isGeminiResponseInFlight) {
                    // A continuation supersedes the answer being written right now:
                    // when it lands it must overwrite that window, not open a new one.
                    pendingInterviewerTranscript = turn.text;
                    pendingReplacesLast = turn.isContinuation;
                    console.log(
                        turn.isContinuation
                            ? '[TurnGate] Interviewer still talking â€” will re-answer the full question in place'
                            : '[TurnGate] Queued interviewer transcript while response is in-flight'
                    );
                    sendToRenderer('update-status', 'Listening...');
                    return;
                }

                sendToRenderer('update-status', 'Processing...');
                sendToGemini(turn.text, { replaceLast: turn.isContinuation });
            },
            managedSession ? (audio, lang) => gatewayTranscribe(managedSession, audio, 'audio/wav', lang) : null
        );
        providerSessionRef.stopSTT = () => speechStt.stopSpeechSTT();
        providerSessionRef.current = null;
        sendToRenderer('update-status', 'Listening...');
        console.log(`[Init] Groq Whisper STT started â€” ${describeLlmConfig()} will handle responses`);
        return { success: true };
    });

    ipcMain.handle('initialize-local', async () => {
        sendToRenderer('update-status', 'Access token mode only');
        return false;
    });

    ipcMain.handle('send-audio-content', async (event, { data, mimeType }) => {
        if (isTrialSessionTimedOut) {
            return { success: false, error: 'User timedout' };
        }

        enforceIpcRateLimit(event, 'session.send-audio-content', RATE_LIMIT_POLICIES.sendAudio);
        ensureStringWithinLimit(data, 131_072, 'Audio chunk');
        ensureStringWithinLimit(mimeType || '', 100, 'Audio MIME type');

        // Azure STT path â€” push audio to speech-to-text buffer
        if (speechStt.isSpeechSTTActive()) {
            speechStt.pushAudio(data);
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

        // Azure STT path â€” mic audio also goes to speech-to-text buffer
        if (speechStt.isSpeechSTTActive()) {
            speechStt.pushAudio(data);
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
                return { success: false, error: 'Invalid image data' };
            }

            for (const imageBase64 of validImages) {
                ensureStringWithinLimit(imageBase64, 12_000_000, 'Image payload');
                const buffer = Buffer.from(imageBase64, 'base64');
                if (buffer.length < 1000 || buffer.length > 8_000_000) {
                    console.error(`Invalid image size: ${buffer.length} bytes`);
                    return { success: false, error: 'Invalid image size' };
                }
            }

            const safePrompt = ensureStringWithinLimit(prompt || '', 16_000, 'Image prompt');
            const safeMode = ensureStringWithinLimit(mode || '', 32, 'Image mode');

            process.stdout.write('!');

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

        // Always keep currentSystemPrompt in sync with the resolved profile
        // so Groq / Gemini / Gemma use the right instructions.
        if (!currentSystemPrompt || profileChanged) {
            const googleSearchEnabled = true; // conservative default for text queries
            let systemPrompt = getSystemPrompt(resolvedProfile, currentCustomPrompt || '', googleSearchEnabled, currentVoiceProfile, {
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
            const success = await startMacOSAudioCapture(providerSessionRef);
            return { success };
        } catch (error) {
            console.error('Error starting macOS audio capture:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('stop-macos-audio', async event => {
        try {
            stopMacOSAudioCapture();
            return { success: true };
        } catch (error) {
            console.error('Error stopping macOS audio capture:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('close-session', async event => {
        try {
            clearTrialSessionTimeout();
            stopMacOSAudioCapture();
            clearRuntimeProviderSecrets();

            if (currentProviderMode === 'cloud') {
                closeCloud();
                currentProviderMode = 'token';
                return { success: true };
            }

            if (currentProviderMode === 'local') {
                getLocalAi().closeLocalSession();
                currentProviderMode = 'token';
                return { success: true };
            }

            // Set flag to prevent reconnection attempts
            isUserClosing = true;
            sessionParams = null;

            // Stop speech STT if active
            if (speechStt.isSpeechSTTActive()) {
                speechStt.stopSpeechSTT();
            }

            // Cleanup provider session if present
            if (providerSessionRef.current) {
                await providerSessionRef.current.close();
                providerSessionRef.current = null;
            }

            return { success: true };
        } catch (error) {
            console.error('Error closing session:', error);
            return { success: false, error: error.message };
        }
    });

    // Conversation history IPC handlers
    ipcMain.handle('get-current-session', async event => {
        try {
            return { success: true, data: getCurrentSessionData() };
        } catch (error) {
            console.error('Error getting current session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('start-new-session', async event => {
        try {
            initializeNewSession();
            return { success: true, sessionId: currentSessionId };
        } catch (error) {
            console.error('Error starting new session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('update-google-search-setting', async (event, enabled) => {
        try {
            console.log('Google Search setting updated to:', enabled);
            // The setting is already saved in localStorage by the renderer
            // This is just for logging/confirmation
            return { success: true };
        } catch (error) {
            console.error('Error updating Google Search setting:', error);
            return { success: false, error: error.message };
        }
    });
}

module.exports = {
    getEnabledTools,
    getStoredSetting,
    sendToRenderer,
    initializeNewSession,
    saveConversationTurn,
    getCurrentSessionData,
    killExistingSystemAudioDump,
    startMacOSAudioCapture,
    convertStereoToMono,
    stopMacOSAudioCapture,
    setupProviderRuntimeIpcHandlers,
    formatSpeakerResults,
    clearRuntimeProviderSecrets,
};

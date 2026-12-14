const fs = require('fs');
const path = require('path');
const os = require('os');
const {
    isPlainObject,
    ensurePlainObject,
    sanitizeText,
    ensureBoolean,
    ensureNumber,
    ensureIntegerString,
    ensureLanguageCode,
    ensureSafeUrl,
    ensureProfile,
    isValidAccessToken,
} = require('./utils/inputValidation');
// Default Gemini model for the fallback provider. Kept here rather than
// imported so storage has no dependency on the provider layer.
const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';

const CONFIG_VERSION = 1;

// Default values
const DEFAULT_CONFIG = {
    configVersion: CONFIG_VERSION,
    onboarded: false,
    cloudConsent: false,
    layout: 'normal',
};

// Fields removed from the schema that may still exist in a user's saved
// credentials.json. Tolerated on write, never re-persisted.
const RETIRED_CREDENTIAL_KEYS = new Set(['azureDeployment']);

const DEFAULT_CREDENTIALS = {
    apiKey: '',
    groqApiKey: '',
    azureApiKey: '',
    azureEndpoint: '',
    cloudToken: '',
    supabaseUrl: '',
    supabaseAnonKey: '',
};

const DEFAULT_PREFERENCES = {
    customPrompt: '',
    resumeText: '',
    resumeFileName: '',
    selectedProfile: 'interview',
    selectedLanguage: 'en-US',
    selectedScreenshotInterval: '5',
    selectedImageQuality: 'medium',
    advancedMode: false,
    hideFromTaskbar: true,
    audioMode: 'speaker_only',
    usageAnalytics: true,
    developerMode: false,
    fontSize: 'medium',
    backgroundTransparency: 0.8,
    theme: 'dark',
    googleSearchEnabled: false,
    ollamaHost: 'http://127.0.0.1:11434',
    ollamaModel: 'llama3.1',
    whisperModel: 'Xenova/whisper-small',
    skipVoiceCalibration: false,
    geminiModel: DEFAULT_GEMINI_MODEL,
    interviewDomain: '',
};

const DEFAULT_KEYBINDS = null; // null means use system defaults

const DEFAULT_LIMITS = {
    data: [], // Array of { date: 'YYYY-MM-DD', flash: { count }, flashLite: { count }, groq: { 'qwen3-32b': { chars, limit }, 'gpt-oss-120b': { chars, limit }, 'gpt-oss-20b': { chars, limit } }, gemini: { 'gemma-3-27b-it': { chars } } }
};

// Store installs write to Electron userData, never the read-only package directory.
let configuredStorageRoot = null;
let protectedCodec = null;
function configureProtection(codec) {
    protectedCodec = codec;
}
function configureStorageRoot(directory) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('Storage root must be an absolute path');
    configuredStorageRoot = path.resolve(directory);
}
// Get the config directory path based on OS
function getConfigDir() {
    if (configuredStorageRoot) return configuredStorageRoot;
    const platform = os.platform();
    let configDir;

    if (platform === 'win32') {
        configDir = path.join(os.homedir(), 'AppData', 'Roaming', 'hintio-config');
    } else if (platform === 'darwin') {
        configDir = path.join(os.homedir(), 'Library', 'Application Support', 'hintio-config');
    } else {
        configDir = path.join(os.homedir(), '.config', 'hintio-config');
    }

    return configDir;
}

// File paths
function getConfigPath() {
    return path.join(getConfigDir(), 'config.json');
}

function getCredentialsPath() {
    return path.join(getConfigDir(), 'credentials.json');
}

function getPreferencesPath() {
    return path.join(getConfigDir(), 'preferences.json');
}

function getKeybindsPath() {
    return path.join(getConfigDir(), 'keybinds.json');
}

function getLimitsPath() {
    return path.join(getConfigDir(), 'limits.json');
}

function getHistoryDir() {
    return path.join(getConfigDir(), 'history');
}

function getVoiceProfilePath() {
    return path.join(getConfigDir(), 'voice-profile.json');
}

// Protected records fail closed: never replace unreadable data with defaults.
function readJsonFile(filePath, defaultValue) {
    if (!fs.existsSync(filePath)) return defaultValue;
    try {
        const value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (value?.format?.startsWith('hintio.')) {
            if (!protectedCodec) throw new Error('Protected records require Windows data protection');
            return JSON.parse(protectedCodec.decode(value, filePath));
        }
        if (protectedCodec && !writeJsonFile(filePath, value)) throw new Error('Could not protect existing record');
        return value;
    } catch (error) {
        throw new Error('Could not read local record ' + path.basename(filePath) + '. Records were left unchanged.', { cause: error });
    }
}
function writeJsonFile(filePath, data) {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const temporary = filePath + '.tmp';
    const value = protectedCodec ? protectedCodec.encode(JSON.stringify(data), filePath) : data;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, filePath);
    return true;
}

// Wipe and reinitialize the config directory
function resetConfigDir() {
    const configDir = getConfigDir();

    const wrappedKey = protectedCodec ? fs.readFileSync(protectedCodec.keyPath) : null;
    console.log('Resetting config directory...');

    // Remove existing directory if it exists
    if (fs.existsSync(configDir)) {
        fs.rmSync(configDir, { recursive: true, force: true });
    }

    // Create fresh directory structure
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(getHistoryDir(), { recursive: true });
    if (wrappedKey) fs.writeFileSync(protectedCodec.keyPath, wrappedKey, { mode: 0o600 });

    // Initialize with defaults
    writeJsonFile(getConfigPath(), DEFAULT_CONFIG);
    writeJsonFile(getCredentialsPath(), DEFAULT_CREDENTIALS);
    writeJsonFile(getPreferencesPath(), DEFAULT_PREFERENCES);

    console.log('Config directory initialized with defaults');
}

// Initialize storage - call this on app startup
function initializeStorage() {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.mkdirSync(getHistoryDir(), { recursive: true });
    for (const [file, defaults] of [
        [getConfigPath(), DEFAULT_CONFIG],
        [getCredentialsPath(), DEFAULT_CREDENTIALS],
        [getPreferencesPath(), DEFAULT_PREFERENCES],
    ]) {
        if (!fs.existsSync(file)) writeJsonFile(file, defaults);
    }
    const config = readJsonFile(getConfigPath(), DEFAULT_CONFIG);
    if (config.configVersion !== CONFIG_VERSION) throw new Error('Unsupported local data version. Existing records were left unchanged.');
}

const CONFIG_KEYS = {
    onboarded: value => ensureBoolean(value, 'config.onboarded'),
    cloudConsent: value => ensureBoolean(value, 'config.cloudConsent'),
    layout: value => {
        const normalized = sanitizeText(value, { fieldName: 'config.layout', maxLength: 20, multiline: false });
        if (!['normal', 'minimal', 'compact'].includes(normalized)) {
            throw new Error('config.layout must be one of: normal, minimal, compact');
        }
        return normalized;
    },
};

function sanitizeConfigPatch(configPatch) {
    ensurePlainObject(configPatch, 'config');
    const sanitized = {};
    for (const [key, value] of Object.entries(configPatch)) {
        if (key === 'configVersion') continue;
        const validator = CONFIG_KEYS[key];
        if (!validator) {
            throw new Error(`Unknown config key: ${key}`);
        }
        sanitized[key] = validator(value);
    }
    return sanitized;
}

function sanitizeCredentialsPatch(credentialsPatch) {
    ensurePlainObject(credentialsPatch, 'credentials');
    const sanitized = {};
    for (const [key, value] of Object.entries(credentialsPatch)) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_CREDENTIALS, key)) {
            // A retired field still present in an older credentials.json on
            // disk. The renderer reads the whole object and writes it back, so
            // throwing here breaks EVERY credential save on an existing
            // install. Drop it instead — it is gone on the next write.
            if (RETIRED_CREDENTIAL_KEYS.has(key)) continue;
            throw new Error(`Unknown credentials key: ${key}`);
        }

        if (value === null || value === undefined) {
            sanitized[key] = '';
            continue;
        }

        if (key === 'azureEndpoint' || key === 'supabaseUrl') {
            const textValue = sanitizeText(String(value), { fieldName: `credentials.${key}`, maxLength: 1024, multiline: false });
            sanitized[key] = textValue ? ensureSafeUrl(textValue, { fieldName: `credentials.${key}`, protocols: ['https:'] }) : '';
            continue;
        }

        if (key === 'cloudToken') {
            const tokenValue = sanitizeText(String(value), { fieldName: 'credentials.cloudToken', maxLength: 256, multiline: false });
            if (tokenValue && !isValidAccessToken(tokenValue)) {
                throw new Error('credentials.cloudToken has invalid format');
            }
            sanitized[key] = tokenValue;
            continue;
        }

        sanitized[key] = sanitizeText(String(value), {
            fieldName: `credentials.${key}`,
            maxLength: key === 'supabaseAnonKey' ? 4096 : 2048,
            multiline: false,
        });
    }

    return sanitized;
}

const PREFERENCE_KEYS = {
    customPrompt: value => sanitizeText(String(value), { fieldName: 'preferences.customPrompt', maxLength: 25000 }),
    resumeText: value => sanitizeText(String(value), { fieldName: 'preferences.resumeText', maxLength: 250000 }),
    resumeFileName: value => sanitizeText(String(value), { fieldName: 'preferences.resumeFileName', maxLength: 200, multiline: false }),
    selectedProfile: value => ensureProfile(String(value), 'preferences.selectedProfile'),
    selectedLanguage: value => ensureLanguageCode(String(value), 'preferences.selectedLanguage'),
    selectedScreenshotInterval: value => ensureIntegerString(value, { fieldName: 'preferences.selectedScreenshotInterval', min: 1, max: 60 }),
    selectedImageQuality: value => {
        const quality = sanitizeText(String(value), { fieldName: 'preferences.selectedImageQuality', maxLength: 16, multiline: false });
        if (!['high', 'medium', 'low'].includes(quality)) {
            throw new Error('preferences.selectedImageQuality must be high, medium, or low');
        }
        return quality;
    },
    advancedMode: value => ensureBoolean(value, 'preferences.advancedMode'),
    hideFromTaskbar: value => ensureBoolean(value, 'preferences.hideFromTaskbar'),
    usageAnalytics: value => ensureBoolean(value, 'preferences.usageAnalytics'),
    developerMode: value => ensureBoolean(value, 'preferences.developerMode'),
    audioMode: value => {
        const mode = sanitizeText(String(value), { fieldName: 'preferences.audioMode', maxLength: 20, multiline: false });
        if (!['speaker_only', 'mic_only', 'both', 'none'].includes(mode)) {
            throw new Error('preferences.audioMode must be speaker_only, mic_only, both, or none');
        }
        return mode;
    },
    fontSize: value => {
        if (typeof value === 'number') {
            return ensureNumber(value, { fieldName: 'preferences.fontSize', min: 12, max: 36 });
        }
        const size = sanitizeText(String(value), { fieldName: 'preferences.fontSize', maxLength: 12, multiline: false });
        if (!['small', 'medium', 'large'].includes(size)) {
            throw new Error('preferences.fontSize must be a number (12-36) or one of: small, medium, large');
        }
        return size;
    },
    backgroundTransparency: value => ensureNumber(value, { fieldName: 'preferences.backgroundTransparency', min: 0, max: 1 }),
    theme: value => {
        const theme = sanitizeText(value, { fieldName: 'preferences.theme', maxLength: 24, multiline: false });
        if (!['dark', 'light', 'midnight', 'sepia', 'catppuccin', 'gruvbox', 'rosepine', 'solarized', 'tokyonight'].includes(theme)) {
            throw new Error('Unknown appearance theme');
        }
        return theme;
    },
    googleSearchEnabled: value => ensureBoolean(value, 'preferences.googleSearchEnabled'),
    ollamaHost: value =>
        ensureSafeUrl(String(value), {
            fieldName: 'preferences.ollamaHost',
            protocols: ['http:', 'https:'],
            allowLocalhost: true,
            maxLength: 512,
        }),
    ollamaModel: value => sanitizeText(String(value), { fieldName: 'preferences.ollamaModel', maxLength: 200, multiline: false }),
    whisperModel: value => sanitizeText(String(value), { fieldName: 'preferences.whisperModel', maxLength: 200, multiline: false }),
    skipVoiceCalibration: value => ensureBoolean(value, 'preferences.skipVoiceCalibration'),
    interviewDomain: value => sanitizeText(String(value), { fieldName: 'preferences.interviewDomain', maxLength: 200, multiline: false }),
    geminiModel: value => {
        const model = sanitizeText(String(value), { fieldName: 'preferences.geminiModel', maxLength: 100, multiline: false });
        if (!model) return DEFAULT_GEMINI_MODEL;
        if (!/^[a-z0-9.-]+$/i.test(model)) {
            throw new Error('preferences.geminiModel has invalid format');
        }
        return model;
    },
};

function sanitizePreferencesPatch(preferencesPatch) {
    ensurePlainObject(preferencesPatch, 'preferences');
    const sanitized = {};
    for (const [key, value] of Object.entries(preferencesPatch)) {
        const validator = PREFERENCE_KEYS[key];
        if (!validator) {
            throw new Error(`Unknown preferences key: ${key}`);
        }
        sanitized[key] = validator(value);
    }
    return sanitized;
}

function sanitizeKeybinds(keybinds) {
    if (keybinds === null) return null;
    ensurePlainObject(keybinds, 'keybinds');
    const sanitized = {};
    const acceleratorRegex = /^[A-Za-z0-9+\-\s\\\[\]]{1,80}$/;
    for (const [action, combo] of Object.entries(keybinds)) {
        const safeAction = sanitizeText(action, { fieldName: 'keybind action', maxLength: 60, multiline: false });
        const safeCombo = sanitizeText(String(combo), { fieldName: `keybinds.${safeAction}`, maxLength: 80, multiline: false });
        if (!acceleratorRegex.test(safeCombo)) {
            throw new Error(`Invalid keybind format for action: ${safeAction}`);
        }
        sanitized[safeAction] = safeCombo;
    }
    return sanitized;
}

function sanitizeSessionId(sessionId) {
    const value = sanitizeText(String(sessionId), { fieldName: 'sessionId', maxLength: 32, multiline: false, allowEmpty: false });
    if (!/^\d{10,20}$/.test(value)) {
        throw new Error('sessionId must be a numeric timestamp-like string');
    }
    return value;
}

// ============ CONFIG ============

function getConfig() {
    return readJsonFile(getConfigPath(), DEFAULT_CONFIG);
}

function setConfig(config) {
    const safePatch = sanitizeConfigPatch(config);
    const current = getConfig();
    const updated = { ...current, ...safePatch, configVersion: CONFIG_VERSION };
    return writeJsonFile(getConfigPath(), updated);
}

function updateConfig(key, value) {
    const safeKey = sanitizeText(String(key), { fieldName: 'config key', maxLength: 80, multiline: false, allowEmpty: false });
    const validator = CONFIG_KEYS[safeKey];
    if (!validator) {
        throw new Error(`Unknown config key: ${safeKey}`);
    }
    const config = getConfig();
    config[safeKey] = validator(value);
    return writeJsonFile(getConfigPath(), config);
}

// ============ CREDENTIALS ============

function getCredentials() {
    return readJsonFile(getCredentialsPath(), DEFAULT_CREDENTIALS);
}

function setCredentials(credentials) {
    const safePatch = sanitizeCredentialsPatch(credentials);
    const current = getCredentials();
    const updated = { ...current, ...safePatch };
    return writeJsonFile(getCredentialsPath(), updated);
}

function getApiKey() {
    return getCredentials().apiKey || '';
}

function setApiKey(apiKey) {
    return setCredentials({ apiKey });
}

function getGroqApiKey() {
    return getCredentials().groqApiKey || '';
}

function setGroqApiKey(groqApiKey) {
    return setCredentials({ groqApiKey });
}

function getAzureApiKey() {
    return getCredentials().azureApiKey || '';
}

function setAzureApiKey(azureApiKey) {
    return setCredentials({ azureApiKey });
}

function getAzureEndpoint() {
    return getCredentials().azureEndpoint || '';
}

function setAzureEndpoint(azureEndpoint) {
    return setCredentials({ azureEndpoint });
}

function getInterviewDomain() {
    return getPreferences().interviewDomain || '';
}

function setInterviewDomain(interviewDomain) {
    return setPreferences({ interviewDomain });
}

function getGeminiModel() {
    return getPreferences().geminiModel || DEFAULT_GEMINI_MODEL;
}

function setGeminiModel(geminiModel) {
    return setPreferences({ geminiModel });
}

function clearProviderSecrets() {
    return setCredentials({
        apiKey: '',
        groqApiKey: '',
        azureApiKey: '',
        azureEndpoint: '',
    });
}

// ============ PREFERENCES ============

function getPreferences() {
    const saved = readJsonFile(getPreferencesPath(), {});
    return { ...DEFAULT_PREFERENCES, ...saved };
}

function setPreferences(preferences) {
    const safePatch = sanitizePreferencesPatch(preferences);
    const current = getPreferences();
    const updated = { ...current, ...safePatch };
    return writeJsonFile(getPreferencesPath(), updated);
}

function updatePreference(key, value) {
    const safeKey = sanitizeText(String(key), { fieldName: 'preferences key', maxLength: 100, multiline: false, allowEmpty: false });
    const validator = PREFERENCE_KEYS[safeKey];
    if (!validator) {
        throw new Error(`Unknown preferences key: ${safeKey}`);
    }
    const preferences = getPreferences();
    preferences[safeKey] = validator(value);
    return writeJsonFile(getPreferencesPath(), preferences);
}

// ============ KEYBINDS ============

function getKeybinds() {
    return readJsonFile(getKeybindsPath(), DEFAULT_KEYBINDS);
}

function setKeybinds(keybinds) {
    return writeJsonFile(getKeybindsPath(), sanitizeKeybinds(keybinds));
}

// ============ LIMITS (Rate Limiting) ============

function getLimits() {
    return readJsonFile(getLimitsPath(), DEFAULT_LIMITS);
}

function setLimits(limits) {
    return writeJsonFile(getLimitsPath(), limits);
}

function getTodayDateString() {
    const now = new Date();
    return now.toISOString().split('T')[0]; // YYYY-MM-DD
}

function getTodayLimits() {
    const limits = getLimits();
    const today = getTodayDateString();

    // Find today's entry
    const todayEntry = limits.data.find(entry => entry.date === today);

    if (todayEntry) {
        // ensure new fields exist
        if (!todayEntry.groq) {
            todayEntry.groq = {
                'qwen3-32b': { chars: 0, limit: 1500000 },
                'gpt-oss-120b': { chars: 0, limit: 600000 },
                'gpt-oss-20b': { chars: 0, limit: 600000 },
                'kimi-k2-instruct': { chars: 0, limit: 600000 },
            };
        }
        if (!todayEntry.gemini) {
            todayEntry.gemini = {
                'gemma-3-27b-it': { chars: 0 },
            };
        }
        setLimits(limits);
        return todayEntry;
    }

    // No entry for today - clean old entries and create new one
    limits.data = limits.data.filter(entry => entry.date === today);
    const newEntry = {
        date: today,
        flash: { count: 0 },
        flashLite: { count: 0 },
        groq: {
            'qwen3-32b': { chars: 0, limit: 1500000 },
            'gpt-oss-120b': { chars: 0, limit: 600000 },
            'gpt-oss-20b': { chars: 0, limit: 600000 },
            'kimi-k2-instruct': { chars: 0, limit: 600000 },
        },
        gemini: {
            'gemma-3-27b-it': { chars: 0 },
        },
    };
    limits.data.push(newEntry);
    setLimits(limits);

    return newEntry;
}

function incrementLimitCount(model) {
    const limits = getLimits();
    const today = getTodayDateString();

    // Find or create today's entry
    let todayEntry = limits.data.find(entry => entry.date === today);

    if (!todayEntry) {
        // Clean old entries and create new one
        limits.data = [];
        todayEntry = {
            date: today,
            flash: { count: 0 },
            flashLite: { count: 0 },
        };
        limits.data.push(todayEntry);
    } else {
        // Clean old entries, keep only today
        limits.data = limits.data.filter(entry => entry.date === today);
    }

    // Increment the appropriate model count
    if (model === 'gemini-2.5-flash') {
        todayEntry.flash.count++;
    } else if (model === 'gemini-2.5-flash-lite') {
        todayEntry.flashLite.count++;
    }

    setLimits(limits);
    return todayEntry;
}

function incrementCharUsage(provider, model, charCount) {
    getTodayLimits();

    const limits = getLimits();
    const today = getTodayDateString();
    const todayEntry = limits.data.find(entry => entry.date === today);

    if (!todayEntry[provider]) {
        todayEntry[provider] = {};
    }
    if (!todayEntry[provider][model]) {
        todayEntry[provider][model] = { chars: 0 };
    }
    todayEntry[provider][model].chars += charCount;
    setLimits(limits);

    return todayEntry;
}

function getAvailableModel() {
    const todayLimits = getTodayLimits();

    // RPD limits: flash = 20, flash-lite = 20
    // After both exhausted, fall back to flash (for paid API users)
    if (todayLimits.flash.count < 20) {
        return 'gemini-2.5-flash';
    } else if (todayLimits.flashLite.count < 20) {
        return 'gemini-2.5-flash-lite';
    }

    return 'gemini-2.5-flash'; // Default to flash for paid API users
}

function getModelForToday() {
    const todayEntry = getTodayLimits();
    const groq = todayEntry.groq;

    if (groq['qwen3-32b'].chars < groq['qwen3-32b'].limit) {
        return 'qwen/qwen3-32b';
    }
    if (groq['gpt-oss-120b'].chars < groq['gpt-oss-120b'].limit) {
        return 'openai/gpt-oss-120b';
    }
    if (groq['gpt-oss-20b'].chars < groq['gpt-oss-20b'].limit) {
        return 'openai/gpt-oss-20b';
    }
    if (groq['kimi-k2-instruct'].chars < groq['kimi-k2-instruct'].limit) {
        return 'moonshotai/kimi-k2-instruct';
    }

    // All limits exhausted
    return null;
}

// ============ HISTORY ============

function getSessionPath(sessionId) {
    return path.join(getHistoryDir(), `${sanitizeSessionId(sessionId)}.json`);
}

function saveSession(sessionId, data) {
    if (!isPlainObject(data)) {
        throw new Error('session data must be an object');
    }
    const sessionPath = getSessionPath(sessionId);

    // Load existing session to preserve metadata
    const existingSession = readJsonFile(sessionPath, null);

    const sessionData = {
        sessionId,
        createdAt: existingSession?.createdAt || parseInt(sessionId),
        lastUpdated: Date.now(),
        // Profile context - set once when session starts
        profile: data.profile || existingSession?.profile || null,
        customPrompt: data.customPrompt || existingSession?.customPrompt || null,
        // Conversation data
        conversationHistory: data.conversationHistory || existingSession?.conversationHistory || [],
        screenAnalysisHistory: data.screenAnalysisHistory || existingSession?.screenAnalysisHistory || [],
    };
    return writeJsonFile(sessionPath, sessionData);
}

function getSession(sessionId) {
    return readJsonFile(getSessionPath(sessionId), null);
}

function getAllSessions() {
    const historyDir = getHistoryDir();

    try {
        if (!fs.existsSync(historyDir)) {
            return [];
        }

        const files = fs
            .readdirSync(historyDir)
            .filter(f => f.endsWith('.json'))
            .sort((a, b) => {
                // Sort by timestamp descending (newest first)
                const tsA = parseInt(a.replace('.json', ''));
                const tsB = parseInt(b.replace('.json', ''));
                return tsB - tsA;
            });

        return files
            .map(file => {
                const sessionId = file.replace('.json', '');
                const data = readJsonFile(path.join(historyDir, file), null);
                if (data) {
                    return {
                        sessionId,
                        createdAt: data.createdAt,
                        lastUpdated: data.lastUpdated,
                        messageCount: data.conversationHistory?.length || 0,
                        screenAnalysisCount: data.screenAnalysisHistory?.length || 0,
                        profile: data.profile || null,
                        customPrompt: data.customPrompt || null,
                    };
                }
                return null;
            })
            .filter(Boolean);
    } catch (error) {
        console.error('Error reading sessions:', error.message);
        return [];
    }
}

function deleteSession(sessionId) {
    const sessionPath = getSessionPath(sessionId);
    try {
        if (fs.existsSync(sessionPath)) {
            fs.unlinkSync(sessionPath);
            return true;
        }
    } catch (error) {
        console.error('Error deleting session:', error.message);
    }
    return false;
}

function deleteAllSessions() {
    const historyDir = getHistoryDir();
    try {
        if (fs.existsSync(historyDir)) {
            const files = fs.readdirSync(historyDir).filter(f => f.endsWith('.json'));
            files.forEach(file => {
                fs.unlinkSync(path.join(historyDir, file));
            });
        }
        return true;
    } catch (error) {
        console.error('Error deleting all sessions:', error.message);
        return false;
    }
}

// ============ VOICE PROFILE ============

function getVoiceProfile() {
    return readJsonFile(getVoiceProfilePath(), null);
}

function saveVoiceProfile(profile) {
    return writeJsonFile(getVoiceProfilePath(), profile);
}

function deleteVoiceProfile() {
    try {
        const profilePath = getVoiceProfilePath();
        if (fs.existsSync(profilePath)) {
            fs.unlinkSync(profilePath);
        }
        return true;
    } catch (error) {
        console.error('Error deleting voice profile:', error.message);
        return false;
    }
}

// ============ CLEAR ALL DATA ============

function clearAllData() {
    resetConfigDir();
    return true;
}

module.exports = {
    // Initialization
    initializeStorage,
    configureStorageRoot,
    configureProtection,
    getConfigDir,

    // Config
    getConfig,
    setConfig,
    updateConfig,

    // Credentials
    getCredentials,
    setCredentials,
    getApiKey,
    setApiKey,
    getGroqApiKey,
    setGroqApiKey,
    getAzureApiKey,
    setAzureApiKey,
    getAzureEndpoint,
    setAzureEndpoint,
    clearProviderSecrets,

    // Preferences
    getPreferences,
    setPreferences,
    updatePreference,

    // Keybinds
    getKeybinds,
    setKeybinds,

    // Limits (Rate Limiting)
    getLimits,
    setLimits,
    getTodayLimits,
    incrementLimitCount,
    getAvailableModel,
    getGeminiModel,
    setGeminiModel,
    getInterviewDomain,
    setInterviewDomain,
    incrementCharUsage,
    getModelForToday,

    // History
    saveSession,
    getSession,
    getAllSessions,
    deleteSession,
    deleteAllSessions,

    // Voice profile
    getVoiceProfile,
    saveVoiceProfile,
    deleteVoiceProfile,

    // Clear all
    clearAllData,
};

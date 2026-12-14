import '../icons/HintioIcon.js';
import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { MainView } from '../views/MainView.js';
import { ResizeHandles } from './ResizeHandles.js';
import { CustomizeView } from '../views/CustomizeView.js';
import { HelpView } from '../views/HelpView.js';
import { HistoryView } from '../views/HistoryView.js';
import { AssistantView } from '../views/AssistantView.js';
import { OnboardingView } from '../views/OnboardingView.js';
import { AICustomizeView } from '../views/AICustomizeView.js';
import { FeedbackView } from '../views/FeedbackView.js';
import { UpdatesView } from '../views/UpdatesView.js';
import { cleanAnswer } from '../../utils/answerMarkers.js';

export class HintioApp extends LitElement {
    static DEFAULT_SESSION_LIMIT_MS = 15 * 60 * 1000;

    static styles = css`
        * {
            box-sizing: border-box;
            font-family: var(--font);
            margin: 0;
            padding: 0;
            cursor: default;
            user-select: none;
        }

        /* ── Animations ── */

        @keyframes status-pulse {
            0%,
            100% {
                opacity: 1;
            }
            50% {
                opacity: 0.4;
            }
        }

        /* ── Host — re-declare all tokens so shadow DOM can resolve them ── */

        :host {
            --accent: #6366f1;
            --accent-hover: #4f46e5;
            --accent-glow: rgba(99, 102, 241, 0.25);
            --bg-app: #09090b;
            --bg-surface: #0f0f12;
            --bg-elevated: #18181b;
            --bg-hover: #1e1e24;
            --text-primary: #fafafa;
            --text-secondary: #a1a1aa;
            --text-muted: #52525b;
            --border: #27272a;
            --border-strong: #3f3f46;
            --success: #22c55e;
            --warning: #f59e0b;
            --danger: #ef4444;
            --radius-sm: 6px;
            --radius-md: 10px;
            --radius-lg: 16px;
            --transition: 160ms ease;
            --font: 'Inter', -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
            --font-mono: 'SF Mono', 'Menlo', 'Monaco', 'Consolas', monospace;
            --font-size-xs: 11px;
            --font-size-sm: 13px;
            --font-size-base: 14px;

            display: block;
            width: 100%;
            height: 100vh;
            background: transparent;
            color: var(--text-primary);
        }

        /* ── App shell: top-nav + content (vertical stack) ── */

        .app-shell {
            display: flex;
            flex-direction: column;
            height: 100vh;
            overflow: hidden;
        }

        /* ── Top navigation bar ── */

        .top-nav {
            display: flex;
            align-items: center;
            gap: 0;
            padding: 0 12px;
            height: 44px;
            min-height: 44px;
            background: transparent;
            border-bottom: 1px solid var(--border);
            -webkit-app-region: drag;
            flex-shrink: 0;
            position: relative;
            z-index: 100;
        }

        .top-nav.hidden {
            display: none;
        }

        /* ── Brand ── */

        .nav-brand {
            display: flex;
            align-items: center;
            gap: 7px;
            margin-right: 4px;
            flex-shrink: 0;
        }

        .nav-brand-mark {
            width: 26px;
            height: 26px;
            display: block;
            flex-shrink: 0;
        }

        .nav-brand-name {
            font-size: 13px;
            font-weight: 600;
            color: var(--text-primary);
            letter-spacing: -0.01em;
        }

        /* ── Nav items ── */

        .nav-items {
            display: flex;
            align-items: center;
            gap: 1px;
            flex: 0 1 auto;
            min-width: 0;
            overflow-x: auto;
            scrollbar-width: none;
            -webkit-app-region: no-drag;
            padding: 0 8px;
        }

        .nav-drag-spacer {
            /* Keep a full-height drag target even when the navigation scrolls. */
            flex: 1 0 28px;
            height: 100%;
            -webkit-app-region: drag;
            /* Transparent Windows windows need a painted surface to receive pointer input. */
            background: rgba(0, 0, 0, 0.01);
            display: grid;
            place-items: center;
        }

        .nav-drag-spacer::after {
            content: '';
            width: 14px;
            height: 4px;
            border-radius: 4px;
            background: var(--text-muted);
            opacity: 0.5;
            pointer-events: none;
        }

        .nav-item {
            display: flex;
            align-items: center;
            gap: 5px;
            padding: 5px 10px;
            border-radius: var(--radius-sm);
            border: none;
            background: none;
            color: var(--text-muted);
            font-size: 12px;
            font-weight: 500;
            cursor: pointer;
            transition:
                color var(--transition),
                background var(--transition);
            white-space: nowrap;
            position: relative;
        }

        .nav-symbol {
            display: inline-flex;
            width: 16px;
            height: 16px;
            flex-shrink: 0;
        }

        .nav-item:hover {
            color: var(--text-secondary);
            background: var(--bg-elevated);
        }

        .nav-item.active {
            color: var(--text-primary);
            background: rgba(99, 102, 241, 0.12);
        }

        .nav-item.active::after {
            content: '';
            position: absolute;
            bottom: -1px;
            left: 50%;
            transform: translateX(-50%);
            width: 20px;
            height: 2px;
            background: #6366f1;
            border-radius: 2px 2px 0 0;
        }

        /* ── Nav end: version + window controls ── */

        .nav-end {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-left: 4px;
            flex-shrink: 0;
        }

        .version-tag {
            font-size: 10px;
            color: var(--text-muted);
            font-family: var(--font-mono);
        }

        .capture-visible-pill {
            font-size: 11px;
            white-space: nowrap;
            padding: 4px 8px;
            border-radius: 999px;
            color: var(--warning);
            border: 1px solid var(--warning);
            background: transparent;
            cursor: pointer;
        }

        .top-nav button,
        .live-bar button,
        .live-bar .clickable {
            -webkit-app-region: no-drag;
        }

        .update-notice {
            flex: none;
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 8px 16px;
            padding: 10px 16px;
            border-bottom: 1px solid var(--border);
            background: var(--bg-surface);
            color: var(--text-primary);
            font-size: 13px;
        }

        .update-notice button {
            padding: 6px 10px;
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            background: var(--bg-elevated);
            color: inherit;
            cursor: pointer;
        }

        /* ── Main content area ── */
        /* ── Window control buttons ── */

        .wc-btn {
            width: 26px;
            height: 20px;
            display: flex;
            align-items: center;
            justify-content: center;
            border-radius: 5px;
            border: 1px solid var(--border);
            background: transparent;
            cursor: pointer;
            transition: all var(--transition);
        }

        .wc-btn.minimize {
            color: rgba(255, 255, 255, 0.3);
        }

        .wc-btn.minimize:hover {
            color: var(--text-secondary);
            background: var(--bg-elevated);
            border-color: var(--border-strong);
        }

        .wc-btn.close {
            color: rgba(255, 255, 255, 0.3);
        }

        .wc-btn.close:hover {
            color: #ff5f57;
            border-color: rgba(239, 68, 68, 0.5);
            background: rgba(239, 68, 68, 0.1);
        }

        .update-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: var(--danger);
            box-shadow: 0 0 6px rgba(239, 68, 68, 0.7);
            animation: status-pulse 2s ease-in-out infinite;
        }

        .content {
            flex: 1;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            background: transparent;
            position: relative;
        }

        /* ── Live mode top bar ── */

        .live-bar {
            position: relative;
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0 16px;
            background: transparent;
            border-bottom: 1px solid rgba(0, 212, 255, 0.12);
            height: 34px;
            -webkit-app-region: drag;
            flex-shrink: 0;
        }

        .live-bar-left {
            display: flex;
            align-items: center;
            gap: 10px;
            z-index: 1;
        }

        .live-bar-back {
            display: flex;
            align-items: center;
            justify-content: center;
            color: var(--text-muted);
            cursor: pointer;
            background: none;
            border: 1px solid var(--border);
            padding: 3px 10px;
            border-radius: var(--radius-sm);
            transition: all var(--transition);
            font-size: 10px;
            font-family: var(--font-mono);
            letter-spacing: 0.06em;
            text-transform: uppercase;
            gap: 4px;
        }

        .live-bar-back:hover {
            color: var(--danger);
            border-color: rgba(239, 68, 68, 0.5);
            background: rgba(239, 68, 68, 0.08);
        }

        .live-bar-back svg {
            width: 12px;
            height: 12px;
        }

        .live-profile-tag {
            font-size: 10px;
            font-family: var(--font-mono);
            color: var(--text-muted);
            text-transform: uppercase;
            letter-spacing: 0.1em;
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            padding: 2px 8px;
        }

        .live-bar-center {
            position: absolute;
            left: 50%;
            transform: translateX(-50%);
            display: flex;
            align-items: center;
            gap: 6px;
            pointer-events: none;
        }

        .live-session-dot {
            width: 5px;
            height: 5px;
            border-radius: 50%;
            background: var(--success);
            box-shadow: 0 0 6px rgba(34, 197, 94, 0.6);
            animation: status-pulse 2s ease-in-out infinite;
        }

        .live-session-label {
            font-size: 10px;
            font-family: var(--font-mono);
            color: rgba(34, 197, 94, 0.7);
            letter-spacing: 0.08em;
            text-transform: uppercase;
        }

        .live-bar-right {
            display: flex;
            align-items: center;
            gap: 12px;
            z-index: 1;
        }

        .live-bar-text {
            font-size: 10px;
            color: var(--text-muted);
            font-family: var(--font-mono);
            white-space: nowrap;
        }

        .live-bar-text.hot {
            color: var(--accent);
        }

        .live-bar-text.warn {
            color: var(--warning);
        }

        .live-bar-text.clickable {
            cursor: pointer;
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            padding: 2px 8px;
            transition: all var(--transition);
        }

        .live-bar-text.clickable:hover {
            color: var(--text-secondary);
            border-color: var(--border-strong);
            background: var(--bg-elevated);
        }

        /* ── Content inner ── */

        .content-inner {
            flex: 1;
            min-height: 0;
            display: flex;
            flex-direction: column;
            overflow-y: auto;
            overflow-x: hidden;
        }

        .content-inner > * {
            flex: 1;
            min-height: 0;
        }

        .content-inner.live {
            overflow: hidden;
            display: flex;
            flex-direction: column;
        }

        /* ── Onboarding fullscreen ── */

        .fullscreen {
            position: fixed;
            inset: 0;
            z-index: 100;
            background: transparent;
        }

        /* ── Scrollbar ── */

        ::-webkit-scrollbar {
            width: 4px;
            height: 4px;
        }
        ::-webkit-scrollbar-track {
            background: transparent;
        }
        ::-webkit-scrollbar-thumb {
            background: var(--border-strong);
            border-radius: 2px;
        }
        ::-webkit-scrollbar-thumb:hover {
            background: #52525b;
        }
    `;

    static properties = {
        currentView: { type: String },
        statusText: { type: String },
        startTime: { type: Number },
        isRecording: { type: Boolean },
        sessionActive: { type: Boolean },
        selectedProfile: { type: String },
        selectedLanguage: { type: String },
        responses: { type: Array },
        currentResponseIndex: { type: Number },
        selectedScreenshotInterval: { type: String },
        selectedImageQuality: { type: String },
        layoutMode: { type: String },
        _viewInstances: { type: Object, state: true },
        _isClickThrough: { state: true },
        _awaitingNewResponse: { state: true },
        shouldAnimateResponse: { type: Boolean },
        _storageLoaded: { state: true },
        _updateAvailable: { state: true },
        _captureVisible: { state: true },
        _updateState: { state: true },
        _whisperDownloading: { state: true },
        _awaitingScreenAnalysis: { state: true },
        _screenAnalysisMode: { state: true },
        _errorContent: { state: true },
        sessionLimitMs: { state: true },
    };

    constructor() {
        super();
        this.currentView = 'main';
        this.statusText = '';
        this.startTime = null;
        this.isRecording = false;
        this.sessionActive = false;
        this.selectedProfile = 'interview';
        this.selectedLanguage = 'en-US';
        this.selectedScreenshotInterval = '5';
        this.selectedImageQuality = 'medium';
        this.layoutMode = 'normal';
        this.responses = [];
        this.currentResponseIndex = -1;
        this._viewInstances = new Map();
        this._isClickThrough = false;
        this._awaitingNewResponse = false;
        this._currentResponseIsComplete = true;
        this.shouldAnimateResponse = false;
        this._storageLoaded = false;
        this._timerInterval = null;
        this._updateAvailable = false;
        this._updateState = { phase: 'idle', required: false };
        this._whisperDownloading = false;
        this._localVersion = '';
        this._awaitingScreenAnalysis = false;
        this._screenAnalysisMode = '';
        this._errorContent = '';
        this._sessionTimeoutHandled = false;
        this.sessionLimitMs = null;

        this._loadFromStorage();
        this._checkForUpdates();
    }

    _applyUpdateState(state) {
        this._updateState = { ...this._updateState, ...state };
        this._localVersion = state.currentVersion || this._localVersion;
        this._updateAvailable = Boolean(this._updateState.required || this._updateState.available || this._updateState.phase === 'available');
        this.requestUpdate();
    }

    async _checkForUpdates() {
        try {
            this._applyUpdateState(await hintio.updates.getState());
            this._applyUpdateState(await hintio.updates.check());
        } catch {
            this._applyUpdateState({ phase: 'error', error: 'The update check is unavailable. Please retry.' });
        }
    }

    async _openUpdateInstaller() {
        try {
            this._applyUpdateState(await hintio.updates.openInstaller());
        } catch {
            this._applyUpdateState({ error: 'The download link could not be opened. Please retry.' });
        }
    }

    renderUpdates() {
        return html`<updates-view
            .state=${this._updateState}
            .onCheck=${() => this._checkForUpdates()}
            .onOpenInstaller=${() => this._openUpdateInstaller()}
            .onBack=${() => this.navigate('main')}
            .onQuit=${() => this.handleClose()}
        ></updates-view>`;
    }

    async _loadFromStorage() {
        try {
            const [config, prefs] = await Promise.all([hintio.storage.getConfig(), hintio.storage.getPreferences()]);

            this.currentView = config.onboarded && config.cloudConsent ? 'main' : 'onboarding';
            this.selectedProfile = prefs.selectedProfile || 'interview';
            this.selectedLanguage = prefs.selectedLanguage || 'en-US';
            this.selectedScreenshotInterval = prefs.selectedScreenshotInterval || '5';
            this.selectedImageQuality = prefs.selectedImageQuality || 'medium';
            this.layoutMode = config.layout || 'normal';

            this._storageLoaded = true;
            this.requestUpdate();
        } catch (error) {
            console.error('Error loading from storage:', error);
            this._storageLoaded = true;
            this.requestUpdate();
        }
    }

    connectedCallback() {
        super.connectedCallback();

        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            ipcRenderer.on('updates:state', (_, state) => this._applyUpdateState(state));
            ipcRenderer.on('new-response', (_, response) => this.addNewResponse(response));
            ipcRenderer.on('update-response', (_, response) => this.updateCurrentResponse(response));
            ipcRenderer.on('update-status', (_, status) => this.setStatus(status));
            ipcRenderer.on('click-through-toggled', (_, isEnabled) => {
                this._isClickThrough = isEnabled;
            });
            ipcRenderer.on('developer:capture-visible', (_, visible) => {
                this._captureVisible = visible === true;
            });
            ipcRenderer.on('reconnect-failed', (_, data) => this.addNewResponse(data.message));
            ipcRenderer.on('whisper-downloading', (_, downloading) => {
                this._whisperDownloading = downloading;
            });
            ipcRenderer.on('screen-analysis-triggered', () => {
                this._awaitingScreenAnalysis = true;
                this._screenAnalysisMode = 'manual';
                this._errorContent = '';
            });
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._stopTimer();
        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            ipcRenderer.removeAllListeners('updates:state');
            ipcRenderer.removeAllListeners('new-response');
            ipcRenderer.removeAllListeners('update-response');
            ipcRenderer.removeAllListeners('update-status');
            ipcRenderer.removeAllListeners('click-through-toggled');
            ipcRenderer.removeAllListeners('reconnect-failed');
            ipcRenderer.removeAllListeners('whisper-downloading');
        }
    }

    // ── Timer ──

    _startTimer() {
        this._stopTimer();
        if (this.startTime) {
            this._timerInterval = setInterval(() => {
                if (this.currentView === 'assistant' && this._isSessionTimedOut()) {
                    this._handleSessionTimeout().catch(error => {
                        console.error('Session timeout handling failed:', error);
                    });
                    return;
                }
                this.requestUpdate();
            }, 1000);
        }
    }

    _getActiveSessionLimitMs() {
        if (typeof this.sessionLimitMs === 'number' && Number.isFinite(this.sessionLimitMs) && this.sessionLimitMs > 0) {
            return this.sessionLimitMs;
        }
        return null;
    }

    _stopTimer() {
        if (this._timerInterval) {
            clearInterval(this._timerInterval);
            this._timerInterval = null;
        }
    }

    getElapsedTime() {
        if (!this.startTime) return '0:00';
        const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
        const h = Math.floor(elapsed / 3600);
        const m = Math.floor((elapsed % 3600) / 60);
        const s = elapsed % 60;
        const pad = n => String(n).padStart(2, '0');
        if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
        return `${m}:${pad(s)}`;
    }

    getRemainingSessionTime() {
        const sessionLimitMs = this._getActiveSessionLimitMs();
        if (!sessionLimitMs) return '';

        const remainingMs = this.startTime ? Math.max(0, sessionLimitMs - (Date.now() - this.startTime)) : sessionLimitMs;
        const remainingSeconds = Math.floor(remainingMs / 1000);
        const minutes = Math.floor(remainingSeconds / 60);
        const seconds = remainingSeconds % 60;
        return `${minutes}:${String(seconds).padStart(2, '0')}`;
    }

    isSessionNearTimeout() {
        const sessionLimitMs = this._getActiveSessionLimitMs();
        if (!this.startTime || !sessionLimitMs) return false;
        const remainingMs = sessionLimitMs - (Date.now() - this.startTime);
        return remainingMs > 0 && remainingMs <= 60_000;
    }

    // ── Status & Responses ──

    setStatus(text) {
        this.statusText = text;
        if (text.includes('Ready') || text.includes('Listening') || text.includes('Error')) {
            this._currentResponseIsComplete = true;
        }
    }

    addNewResponse(response) {
        const wasOnLatest = this.currentResponseIndex === this.responses.length - 1;
        const cleaned = this._extractScreenAnalysisMarkers(response);
        this.responses = [...this.responses, cleaned];
        if (wasOnLatest || this.currentResponseIndex === -1) {
            this.currentResponseIndex = this.responses.length - 1;
        }

        this._awaitingNewResponse = false;
        if (this.sessionActive) {
            this._track('answer_shown', {
                answer_number: this.responses.length,
                source: this._awaitingScreenAnalysis ? this._screenAnalysisMode || 'screen' : 'conversation',
                session_seconds: this._sessionSeconds(),
            });
        }
        this.requestUpdate();
    }

    updateCurrentResponse(response) {
        if (this.responses.length > 0) {
            const cleaned = this._extractScreenAnalysisMarkers(response);
            this.responses = [...this.responses.slice(0, -1), cleaned];
        } else {
            this.addNewResponse(response);
        }
        this.requestUpdate();
    }

    _extractScreenAnalysisMarkers(text) {
        // Debug screenshots keep the diagnosis inline so no popup click is required; other modes drop it.
        const keepDiagnosis = this._screenAnalysisMode === 'debug';
        const { text: cleaned, diagnosis } = cleanAnswer(text, { keepDiagnosis });
        if (keepDiagnosis && diagnosis) this._errorContent = diagnosis;

        // Once status goes to Listening/Ready, analysis is done
        if (this._awaitingScreenAnalysis && (this.statusText?.includes('Listening') || this.statusText?.includes('Ready'))) {
            this._awaitingScreenAnalysis = false;
        }

        return cleaned;
    }

    // ── Navigation ──

    _isSessionTimedOut() {
        const sessionLimitMs = this._getActiveSessionLimitMs();
        if (!sessionLimitMs) return false;
        return Boolean(this.startTime) && Date.now() - this.startTime >= sessionLimitMs;
    }

    _recordUsage(event, value) {
        window.electronAPI?.invoke('analytics:record', event, value)?.catch(() => {});
    }

    // Journey analytics: event names, labels and numbers only, never response or transcript text.
    _track(event, properties = {}) {
        window.electronAPI?.invoke('analytics:track', event, properties)?.catch(() => {});
    }

    _sessionSeconds() {
        return this.startTime ? Math.round((Date.now() - this.startTime) / 1000) : 0;
    }

    recordCompletedAnswer() {
        if (!this.sessionActive || this._recordedSessionAnswer) return;
        this._recordedSessionAnswer = true;
        this._recordUsage('session_answered', 'completed');
        this._track('first_answer', { seconds_after_start: this._sessionSeconds(), profile: this.selectedProfile });
    }

    async _endSessionToHome(endedBy = 'user') {
        const endedAt = Date.now();
        hintio.stopCapture();
        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            await ipcRenderer.invoke('close-session');
        }
        if (window.hintio?.clearSessionProviderSecrets) {
            await window.hintio.clearSessionProviderSecrets();
        }
        if (this.sessionActive && this.startTime) {
            const minutes = Math.max(0, endedAt - this.startTime) / 60000;
            const duration = minutes < 1 ? 'under_1m' : minutes < 5 ? '1_to_5m' : minutes < 15 ? '5_to_15m' : '15m_plus';
            this._recordUsage('session_ended', duration);
            this._track('session_summary', {
                duration_seconds: this._sessionSeconds(),
                answers: this.responses.length,
                ended_by: endedBy,
                profile: this.selectedProfile,
            });
        }
        this.sessionActive = false;
        this.startTime = null;
        this.sessionLimitMs = null;
        this._awaitingScreenAnalysis = false;
        this._screenAnalysisMode = '';
        this._errorContent = '';
        this._stopTimer();
        this.currentView = 'main';
        this.requestUpdate();
    }

    async _handleSessionTimeout() {
        if (this._sessionTimeoutHandled || this.currentView !== 'assistant') {
            return;
        }
        this._sessionTimeoutHandled = true;
        const sessionLimitMs = this._getActiveSessionLimitMs();
        const sessionLimitMinutes = sessionLimitMs ? Math.round(sessionLimitMs / 60000) : 15;
        this.setStatus(`Session timed out after ${sessionLimitMinutes} minutes. Returning to home.`);
        try {
            await this._endSessionToHome('timeout');
        } finally {
            this._sessionTimeoutHandled = false;
        }
    }

    navigate(view) {
        const feature = { history: 'history', customize: 'settings', 'ai-customize': 'ai_context' }[view];
        if (feature && view !== this.currentView) {
            window.electronAPI?.invoke('analytics:record', 'feature_used', feature)?.catch(() => {});
        }
        this.currentView = view;
        this.requestUpdate();
    }

    async handleClose() {
        if (this.currentView === 'assistant') {
            await this._endSessionToHome();
        } else {
            if (window.electronAPI) {
                const ipcRenderer = window.electronAPI;
                await ipcRenderer.invoke('quit-application');
            }
        }
    }

    async _handleMinimize() {
        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            await ipcRenderer.invoke('window-minimize');
        }
    }

    async handleHideToggle() {
        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            await ipcRenderer.invoke('toggle-window-visibility');
        }
    }

    // ── Session start ──

    async handleStart(accessToken = '') {
        const normalizedToken = String(accessToken || '').trim();
        if (normalizedToken) {
            await hintio.storage.setAccessToken(normalizedToken);
        }

        await this._startSession();
    }

    _showMainViewTokenError(message) {
        const showError = () => {
            const mainView = this.shadowRoot.querySelector('main-view');
            if (mainView && mainView.triggerApiKeyError) {
                mainView.triggerApiKeyError(message);
            }
        };

        if (this.currentView !== 'main') {
            this.currentView = 'main';
            this.requestUpdate();
            setTimeout(showError, 0);
            return;
        }

        showError();
    }

    // Ctrl+Enter reaches both the global shortcut and the home screen key
    // handler, and the Start button can be double-clicked. Without this guard a
    // second request starts another session and another screen/audio capture on
    // top of the first, so every audio chunk is sent to transcription twice.
    async _startSession() {
        if (this._sessionStarting || this.sessionActive) return;
        this._sessionStarting = true;
        try {
            await this._startSessionOnce();
        } finally {
            this._sessionStarting = false;
        }
    }

    async _startSessionOnce() {
        if (this._updateState?.required) {
            this._recordUsage('session_start_blocked', 'update_required');
            this.currentView = 'updates';
            this.requestUpdate();
            return;
        }
        const config = await hintio.storage.getConfig();
        if (!config.cloudConsent) {
            this._recordUsage('session_start_blocked', 'setup_required');
            this.currentView = 'onboarding';
            this.requestUpdate();
            return;
        }
        this._awaitingScreenAnalysis = false;
        this._screenAnalysisMode = '';
        this._errorContent = '';

        const creds = await hintio.storage.getCredentials();
        const accessToken = (creds.cloudToken || '').trim();
        if (!accessToken) {
            this._recordUsage('session_start_blocked', 'missing_key');
            this._showMainViewTokenError('Access token is required.');
            return;
        }

        const success = await hintio.initializeGemini(this.selectedProfile, this.selectedLanguage);
        if (!success) {
            this._recordUsage('session_start_blocked', 'initialization_failed');
            const initError = typeof hintio.getLastInitError === 'function' ? hintio.getLastInitError() : '';
            this._showMainViewTokenError(initError || 'Access token is invalid or expired.');
            return;
        }

        hintio.startCapture(this.selectedScreenshotInterval, this.selectedImageQuality);
        this.responses = [];
        this.currentResponseIndex = -1;
        this.startTime = Date.now();
        this.sessionLimitMs =
            typeof hintio.getSessionLimitMs === 'function' ? (hintio.getSessionLimitMs() ?? null) : HintioApp.DEFAULT_SESSION_LIMIT_MS;
        this._sessionTimeoutHandled = false;
        this.sessionActive = true;
        this.currentView = 'assistant';
        this._startTimer();
        this._recordedSessionAnswer = false;
        this._recordUsage('session_started');
        this._recordUsage('session_profile', this.selectedProfile);
        this._track('session_settings', {
            profile: this.selectedProfile,
            language: String(this.selectedLanguage || ''),
            image_quality: String(this.selectedImageQuality || ''),
        });
    }

    async handleAPIKeyHelp() {
        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            await ipcRenderer.invoke('open-external', 'https://www.hintio.tech/get-started');
        }
    }

    async handleGroqAPIKeyHelp() {
        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            await ipcRenderer.invoke('open-external', 'https://console.groq.com/keys');
        }
    }

    // ── Settings handlers ──

    async handleProfileChange(profile) {
        this.selectedProfile = profile;
        await hintio.storage.updatePreference('selectedProfile', profile);
    }

    async handleLanguageChange(language) {
        this.selectedLanguage = language;
        await hintio.storage.updatePreference('selectedLanguage', language);
    }

    async handleScreenshotIntervalChange(interval) {
        this.selectedScreenshotInterval = interval;
        await hintio.storage.updatePreference('selectedScreenshotInterval', interval);
    }

    async handleImageQualityChange(quality) {
        this.selectedImageQuality = quality;
        await hintio.storage.updatePreference('selectedImageQuality', quality);
    }

    async handleLayoutModeChange(layoutMode) {
        this.layoutMode = layoutMode;
        await hintio.storage.updateConfig('layout', layoutMode);
        if (window.electronAPI) {
            try {
                const ipcRenderer = window.electronAPI;
                await ipcRenderer.invoke('update-sizes');
            } catch (error) {
                console.error('Failed to update sizes:', error);
            }
        }
        this.requestUpdate();
    }

    async handleExternalLinkClick(url) {
        if (window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            await ipcRenderer.invoke('open-external', url);
        }
    }

    async handleSendText(message) {
        if (this.currentView === 'assistant' && this._isSessionTimedOut()) {
            await this._handleSessionTimeout();
            return;
        }

        this._awaitingScreenAnalysis = false;
        this._screenAnalysisMode = '';

        const result = await window.hintio.sendTextMessage(message);
        if (!result.success) {
            this.setStatus('Error sending message: ' + result.error);
        } else {
            this.setStatus('Message sent...');
            this._awaitingNewResponse = true;
        }
    }

    handleResponseIndexChanged(e) {
        this.currentResponseIndex = e.detail.index;
        this.shouldAnimateResponse = false;
        this.requestUpdate();
    }

    async withdrawCloudConsent() {
        await hintio.storage.updateConfig('cloudConsent', false);
        if (this.sessionActive) await this._endSessionToHome();
        this.currentView = 'onboarding';
        this.requestUpdate();
    }

    handleOnboardingComplete() {
        this.currentView = 'main';
    }

    updated(changedProperties) {
        super.updated(changedProperties);

        if (changedProperties.has('currentView') && window.electronAPI) {
            const ipcRenderer = window.electronAPI;
            ipcRenderer.send('view-changed', this.currentView);
        }
    }

    // ── Helpers ──

    _isLiveMode() {
        return this.currentView === 'assistant';
    }

    // ── Render ──

    renderCurrentView() {
        switch (this.currentView) {
            case 'updates':
                return this.renderUpdates();
            case 'onboarding':
                return html`
                    <onboarding-view .onComplete=${() => this.handleOnboardingComplete()} .onClose=${() => this.handleClose()}></onboarding-view>
                `;

            case 'main':
                return html`
                    <main-view
                        .selectedProfile=${this.selectedProfile}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                        .onStart=${token => this.handleStart(token)}
                        .onExternalLink=${url => this.handleExternalLinkClick(url)}
                        .whisperDownloading=${this._whisperDownloading}
                    ></main-view>
                `;

            case 'ai-customize':
                return html`
                    <ai-customize-view
                        .selectedProfile=${this.selectedProfile}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                    ></ai-customize-view>
                `;

            case 'customize':
                return html`
                    <customize-view
                        .onContactSupport=${() => this.navigate('help')}
                        .onWithdrawConsent=${() => this.withdrawCloudConsent()}
                        .protectedRecords=${this._updateState?.channel === 'microsoft-store'}
                        .selectedProfile=${this.selectedProfile}
                        .selectedLanguage=${this.selectedLanguage}
                        .selectedScreenshotInterval=${this.selectedScreenshotInterval}
                        .selectedImageQuality=${this.selectedImageQuality}
                        .layoutMode=${this.layoutMode}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                        .onLanguageChange=${l => this.handleLanguageChange(l)}
                        .onScreenshotIntervalChange=${i => this.handleScreenshotIntervalChange(i)}
                        .onImageQualityChange=${q => this.handleImageQualityChange(q)}
                        .onLayoutModeChange=${lm => this.handleLayoutModeChange(lm)}
                    ></customize-view>
                `;

            case 'feedback':
                return html`<feedback-view></feedback-view>`;

            case 'help':
                return html`<help-view .onExternalLinkClick=${url => this.handleExternalLinkClick(url)}></help-view>`;

            case 'history':
                return html`<history-view></history-view>`;

            case 'assistant':
                return html`
                    <assistant-view
                        .responses=${this.responses}
                        .currentResponseIndex=${this.currentResponseIndex}
                        .selectedProfile=${this.selectedProfile}
                        .onSendText=${msg => this.handleSendText(msg)}
                        .shouldAnimateResponse=${this.shouldAnimateResponse}
                        .errorContent=${this._errorContent}
                        @response-index-changed=${this.handleResponseIndexChanged}
                        @response-animation-complete=${() => {
                            this.shouldAnimateResponse = false;
                            this._currentResponseIsComplete = true;
                            this.requestUpdate();
                        }}
                        @screen-analysis-triggered=${() => {
                            this._awaitingScreenAnalysis = true;
                            this._screenAnalysisMode = 'manual';
                            this._errorContent = '';
                        }}
                        @dismiss-error-panel=${() => {
                            this._errorContent = '';
                            this.requestUpdate();
                        }}
                    ></assistant-view>
                `;

            default:
                return html`<div>Unknown view: ${this.currentView}</div>`;
        }
    }

    renderNavigationIcon(name) {
        return html`<hintio-icon class="nav-symbol" name=${name}></hintio-icon>`;
    }

    renderSidebar() {
        const items = [
            {
                id: 'main',
                label: 'Home',
                icon: this.renderNavigationIcon('home'),
            },
            {
                id: 'ai-customize',
                label: 'AI Context',
                icon: this.renderNavigationIcon('psychology'),
            },
            {
                id: 'history',
                label: 'History',
                icon: this.renderNavigationIcon('history'),
            },
            {
                id: 'customize',
                label: 'Settings',
                icon: this.renderNavigationIcon('tune'),
            },
            {
                id: 'feedback',
                label: 'Feedback',
                icon: this.renderNavigationIcon('rate_review'),
            },
            {
                id: 'help',
                label: 'Help & Contact',
                icon: this.renderNavigationIcon('help'),
            },
        ];

        return html`
            <div class="top-nav ${this._isLiveMode() ? 'hidden' : ''}">
                <!-- Brand -->
                <div class="nav-brand">
                    <img class="nav-brand-mark" src="assets/hintio-mark.svg" alt="" />
                    <span class="nav-brand-name">Hintio</span>
                </div>

                <!-- Nav items -->
                <nav class="nav-items">
                    ${items.map(
                        item => html`
                            <button class="nav-item ${this.currentView === item.id ? 'active' : ''}" @click=${() => this.navigate(item.id)}>
                                ${item.icon}${item.label}
                            </button>
                        `
                    )}
                </nav>

                <div class="nav-drag-spacer" aria-hidden="true"></div>

                <!-- End: version tag + wc buttons -->
                <div class="nav-end">
                    ${this._captureVisible
                        ? html`<button
                              class="capture-visible-pill"
                              title="Hintio shows in screen shares, recordings and screenshots. Turn it off in Settings, Developer."
                              @click=${() => this.navigate('customize')}
                          >
                              Visible on screen share
                          </button>`
                        : ''}
                    <button
                        class="version-tag"
                        style="cursor:pointer;background:transparent;border:1px solid var(--border);padding:5px 8px;max-width:150px;white-space:nowrap;font-size:11px;color:var(--text-primary)"
                        @click=${() => this.navigate('updates')}
                    >
                        ${this._updateState?.required ? 'Update required' : this._updateAvailable ? 'Update available' : 'Updates'}
                    </button>
                    ${this._localVersion ? html`<span class="version-tag">v${this._localVersion}</span>` : ''}
                    <button class="wc-btn minimize" @click=${() => this._handleMinimize()} title="Minimise" aria-label="Minimise">
                        ${this.renderNavigationIcon('minimize')}
                    </button>
                    <button class="wc-btn close" @click=${() => this.handleClose()} title="Close" aria-label="Close Hintio">
                        ${this.renderNavigationIcon('close')}
                    </button>
                </div>
            </div>
        `;
    }

    renderLiveBar() {
        if (!this._isLiveMode()) return '';
        const remainingSessionTime = this.getRemainingSessionTime();
        const remainingTimeClass = this.isSessionNearTimeout() ? 'warn' : '';
        const hasSessionLimit = Boolean(this._getActiveSessionLimitMs());

        const profileLabels = {
            interview: 'Interview',
            sales: 'Sales Call',
            meeting: 'Meeting',
            presentation: 'Presentation',
            negotiation: 'Negotiation',
            exam: 'Exam Prep',
        };

        return html`
            <div class="live-bar">
                <div class="live-bar-left">
                    <button class="live-bar-back" @click=${() => this.handleClose()} title="End session">← END</button>
                    <span class="live-profile-tag">${profileLabels[this.selectedProfile] || 'Session'}</span>
                </div>
                <div class="live-bar-center">
                    <span class="live-session-dot"></span>
                    <span class="live-session-label">LIVE</span>
                </div>
                <div class="live-bar-right">
                    ${this.statusText ? html`<span class="live-bar-text hot">${this.statusText}</span>` : ''}
                    ${hasSessionLimit ? html`<span class="live-bar-text ${remainingTimeClass}">Left ${remainingSessionTime}</span>` : ''}
                    <span class="live-bar-text">${this.getElapsedTime()}</span>
                    ${this._isClickThrough ? html`<span class="live-bar-text">[pass-thru]</span>` : ''}
                    <span class="live-bar-text clickable" @click=${() => this.handleHideToggle()}>[hide]</span>
                </div>
            </div>
        `;
    }

    render() {
        if (this._updateState?.required && !this.sessionActive) {
            return html`<div class="fullscreen">${this.renderUpdates()}</div>`;
        }
        // Onboarding is fullscreen, no nav
        if (this.currentView === 'onboarding') {
            return html` <div class="fullscreen">${this.renderCurrentView()}</div> `;
        }

        const isLive = this._isLiveMode();
        const showResizeHandles = this.currentView === 'assistant';

        return html`
            <div class="app-shell">
                <!-- Top navigation bar -->
                ${this.renderSidebar()}

                <div class="content">
                    ${isLive ? this.renderLiveBar() : ''}
                    ${
                        this.currentView === 'main' && this._updateState?.available
                            ? html`<div class="update-notice">
                                  <strong role="status"
                                      >Update available · ${this._updateState.latestVersion}${this._updateState.preview ? ' Preview' : ''}</strong
                                  >
                                  <button @click=${() => this.navigate('updates')}>Update Hintio</button>
                              </div>`
                            : ''
                    }
                    <div class="content-inner ${isLive ? 'live' : ''}">
                        ${this.renderCurrentView()} ${showResizeHandles ? html`<resize-handles></resize-handles>` : ''}
                    </div>
                </div>
            </div>
        `;
    }
}

customElements.define('hintio-app', HintioApp);

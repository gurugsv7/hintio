import '../icons/HintioIcon.js';
import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';
import { cleanSavedAnswer } from '../../utils/answerMarkers.js';

export class HistoryView extends LitElement {
    static styles = [
        unifiedPageStyles,
        css`
            .unified-page {
                overflow-y: hidden;
            }

            .unified-wrap {
                height: 100%;
            }

            .search-wrap {
                position: relative;
                max-width: 280px;
            }

            .search-icon {
                position: absolute;
                left: 10px;
                top: 50%;
                transform: translateY(-50%);
                font-size: 16px;
                color: var(--text-muted);
                pointer-events: none;
            }

            .search-wrap .control {
                padding-left: 30px;
            }

            .list-shell {
                border: 1px solid var(--border);
                border-radius: var(--radius-md);
                background: var(--bg-surface);
                overflow: hidden;
                flex: 1;
                display: flex;
                flex-direction: column;
                min-height: 0;
            }

            .sessions-list {
                overflow-y: auto;
                flex: 1;
            }

            .session-card {
                width: 100%;
                border: none;
                border-bottom: 1px solid var(--border);
                background: transparent;
                text-align: left;
                padding: var(--space-sm) var(--space-md);
                cursor: pointer;
                transition: background var(--transition);
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: var(--space-sm);
            }

            .session-card:hover {
                background: var(--bg-hover);
            }

            .session-left {
                display: flex;
                flex-direction: column;
                gap: 2px;
            }

            .session-profile {
                color: var(--text-primary);
                font-size: var(--font-size-sm);
            }

            .session-date {
                color: var(--text-muted);
                font-size: var(--font-size-xs);
            }

            .session-badge {
                color: var(--text-secondary);
                font-size: var(--font-size-xs);
                background: var(--bg-elevated);
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                padding: 2px 8px;
                white-space: nowrap;
            }

            .detail-top {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: var(--space-sm);
            }

            .detail-main {
                display: flex;
                align-items: center;
                gap: var(--space-sm);
                min-width: 0;
            }

            .detail-actions {
                display: flex;
                align-items: center;
                gap: 6px;
                flex-shrink: 0;
            }

            .action-btn {
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                background: var(--bg-elevated);
                color: var(--text-secondary);
                padding: 5px 10px;
                cursor: pointer;
                font-size: var(--font-size-xs);
            }

            .action-btn:hover {
                color: var(--text-primary);
                border-color: var(--text-secondary);
            }

            .action-status {
                color: var(--text-muted);
                font-size: var(--font-size-xs);
                min-height: 16px;
            }

            .back-btn {
                border: none;
                background: none;
                color: var(--text-muted);
                padding: 0;
                font-size: var(--font-size-sm);
                cursor: pointer;
                display: flex;
                align-items: center;
            }

            .back-btn .icon {
                cursor: pointer;
                font-size: 18px;
            }

            .back-btn:hover {
                color: var(--text-primary);
            }

            .detail-info {
                color: var(--text-secondary);
                font-size: var(--font-size-sm);
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .tab-row {
                display: flex;
                gap: 6px;
            }

            .tab-btn {
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                background: transparent;
                color: var(--text-muted);
                padding: 6px 10px;
                cursor: pointer;
                font-size: var(--font-size-xs);
            }

            .tab-btn:hover {
                color: var(--text-secondary);
            }

            .tab-btn.active {
                color: var(--text-primary);
                border-color: var(--text-secondary);
            }

            .details-scroll {
                overflow-y: auto;
                flex: 1;
                min-height: 0;
                display: flex;
                flex-direction: column;
                gap: var(--space-sm);
                padding: var(--space-sm) 0;
            }

            .message-row {
                display: flex;
            }

            .message-row.user {
                justify-content: flex-end;
            }

            .message-row.ai,
            .message-row.screen {
                justify-content: flex-start;
            }

            .message {
                max-width: 75%;
                border-radius: 16px;
                padding: 8px 12px;
                word-break: break-word;
                user-select: text;
                cursor: text;
                font-size: var(--font-size-sm);
                line-height: 1.45;
            }

            .message-body {
                white-space: pre-wrap;
            }

            .message-meta {
                font-size: 10px;
                margin-top: 4px;
                opacity: 0.5;
            }

            .message-row.user .message {
                background: var(--accent);
                color: var(--bg-app);
                border-bottom-right-radius: 4px;
            }

            .message-row.user .message-meta {
                text-align: right;
            }

            .message-row.ai .message {
                background: var(--bg-elevated);
                color: var(--text-primary);
                border: 1px solid var(--border);
                border-bottom-left-radius: 4px;
            }

            .message-row.screen .message {
                background: var(--bg-elevated);
                color: var(--text-primary);
                border: 1px solid var(--border);
                border-bottom-left-radius: 4px;
            }

            .context-row {
                display: flex;
                align-items: flex-start;
                gap: var(--space-sm);
                padding: var(--space-sm);
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                background: var(--bg-elevated);
            }

            .context-key {
                width: 84px;
                color: var(--text-muted);
                font-size: var(--font-size-xs);
                text-transform: uppercase;
                letter-spacing: 0.4px;
                flex-shrink: 0;
            }

            .context-value {
                color: var(--text-primary);
                font-size: var(--font-size-sm);
                line-height: 1.45;
                white-space: pre-wrap;
                word-break: break-word;
                user-select: text;
                cursor: text;
            }

            .empty {
                color: var(--text-muted);
                font-size: var(--font-size-sm);
                display: flex;
                align-items: center;
                justify-content: center;
                min-height: 120px;
                border: 1px dashed var(--border);
                border-radius: var(--radius-sm);
            }
        `,
    ];

    static properties = {
        sessions: { type: Array },
        selectedSession: { type: Object },
        selectedSessionId: { type: String },
        loading: { type: Boolean },
        activeTab: { type: String },
        searchQuery: { type: String },
        actionStatus: { type: String },
    };

    constructor() {
        super();
        this.sessions = [];
        this.selectedSession = null;
        this.selectedSessionId = null;
        this.loading = true;
        this.activeTab = 'conversation';
        this.searchQuery = '';
        this.actionStatus = '';
        this._actionStatusClearTimer = null;
        this.loadSessions();
    }

    async loadSessions() {
        try {
            this.loading = true;
            this.sessions = await hintio.storage.getAllSessions();
        } catch (error) {
            console.error('Error loading sessions:', error);
            this.sessions = [];
        } finally {
            this.loading = false;
            this.requestUpdate();
        }
    }

    async openSession(sessionId) {
        try {
            const session = await hintio.storage.getSession(sessionId);
            if (session) {
                this.selectedSession = session;
                this.selectedSessionId = sessionId;
                this.activeTab = 'conversation';
                this.requestUpdate();
            }
        } catch (error) {
            console.error('Error loading session:', error);
        }
    }

    closeSession() {
        this.selectedSession = null;
        this.selectedSessionId = null;
        this.activeTab = 'conversation';
        this._setActionStatus('');
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        if (this._actionStatusClearTimer) {
            clearTimeout(this._actionStatusClearTimer);
            this._actionStatusClearTimer = null;
        }
    }

    handleSearchInput(e) {
        this.searchQuery = e.target.value;
    }

    formatDate(timestamp) {
        const date = new Date(timestamp);
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }

    formatTime(timestamp) {
        const date = new Date(timestamp);
        return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    }

    formatTimestamp(timestamp) {
        const date = new Date(timestamp);
        return date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    }

    getProfileNames() {
        return {
            interview: 'Job Interview',
            'technical-interview': 'Technical Interview',
            // Retired id — kept so older saved sessions still show a label.
            'frontend-interview': 'Technical Interview',
            sales: 'Sales Call',
            meeting: 'Business Meeting',
            presentation: 'Presentation',
            negotiation: 'Negotiation',
            exam: 'Exam Prep',
        };
    }

    _getProfileLabel(session) {
        if (session.profile) {
            const names = this.getProfileNames();
            return names[session.profile] || session.profile;
        }
        return 'Session';
    }

    getSessionPreview(session) {
        const parts = [];
        if (session.messageCount > 0) parts.push(`${session.messageCount} messages`);
        if (session.screenAnalysisCount > 0) parts.push(`${session.screenAnalysisCount} screen`);
        if (session.profile) {
            const profileNames = this.getProfileNames();
            parts.push(profileNames[session.profile] || session.profile);
        }
        return parts.length > 0 ? parts.join(' · ') : 'Empty session';
    }

    getFilteredSessions() {
        if (!this.searchQuery.trim()) return this.sessions;
        const q = this.searchQuery.toLowerCase();
        return this.sessions.filter(session => {
            const preview = this.getSessionPreview(session).toLowerCase();
            const date = this.formatDate(session.createdAt).toLowerCase();
            return preview.includes(q) || date.includes(q);
        });
    }

    collectConversation(session) {
        const messages = [];
        const history = session.conversationHistory || [];
        history.forEach(turn => {
            if (turn.transcription) messages.push({ type: 'user', content: turn.transcription, timestamp: turn.timestamp });
            if (turn.ai_response) messages.push({ type: 'ai', content: cleanSavedAnswer(turn.ai_response), timestamp: turn.timestamp });
        });
        return messages;
    }

    _setActionStatus(message) {
        this.actionStatus = message;
        if (this._actionStatusClearTimer) {
            clearTimeout(this._actionStatusClearTimer);
            this._actionStatusClearTimer = null;
        }
        if (message) {
            this._actionStatusClearTimer = setTimeout(() => {
                this.actionStatus = '';
                this.requestUpdate();
            }, 3000);
        }
        this.requestUpdate();
    }

    _buildExportText() {
        if (!this.selectedSession) return '';

        const lines = [];
        const profileLabel = this._getProfileLabel(this.selectedSession);
        const created = `${this.formatDate(this.selectedSession.createdAt)} ${this.formatTime(this.selectedSession.createdAt)}`;
        lines.push(`Session: ${profileLabel}`);
        lines.push(`Created: ${created}`);
        lines.push('');

        if (this.activeTab === 'conversation') {
            const messages = this.collectConversation(this.selectedSession);
            lines.push('=== Conversation ===');
            if (!messages.length) {
                lines.push('No conversation data.');
            } else {
                messages.forEach(msg => {
                    const role = msg.type === 'user' ? 'Question' : 'Answer';
                    lines.push(`[${this.formatTime(msg.timestamp)}] ${role}:`);
                    lines.push(msg.content || '');
                    lines.push('');
                });
            }
            return lines.join('\n').trim();
        }

        if (this.activeTab === 'screen') {
            const screen = this.selectedSession.screenAnalysisHistory || [];
            lines.push('=== Screen Analysis ===');
            if (!screen.length) {
                lines.push('No screen analysis data.');
            } else {
                screen.forEach(entry => {
                    lines.push(`[${this.formatTime(entry.timestamp)}]`);
                    lines.push(cleanSavedAnswer(entry.response));
                    lines.push('');
                });
            }
            return lines.join('\n').trim();
        }

        lines.push('=== Context ===');
        lines.push(`Profile: ${profileLabel}`);
        lines.push('');
        lines.push('Prompt:');
        lines.push(this.selectedSession.customPrompt || '(none)');
        return lines.join('\n').trim();
    }

    _getExportFileName() {
        const label = (this._getProfileLabel(this.selectedSession) || 'session')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '');
        const tab = this.activeTab || 'conversation';
        const sessionId = this.selectedSessionId || Date.now().toString();
        return `${label || 'session'}-${tab}-${sessionId}.txt`;
    }

    async _copyCurrentTab() {
        const text = this._buildExportText();
        if (!text) {
            this._setActionStatus('Nothing to copy.');
            return;
        }

        try {
            await navigator.clipboard.writeText(text);
            this._setActionStatus('Copied to clipboard.');
        } catch (error) {
            try {
                const textarea = document.createElement('textarea');
                textarea.value = text;
                textarea.setAttribute('readonly', '');
                textarea.style.position = 'fixed';
                textarea.style.left = '-9999px';
                document.body.appendChild(textarea);
                textarea.select();
                const success = document.execCommand('copy');
                document.body.removeChild(textarea);

                if (success) {
                    this._setActionStatus('Copied to clipboard.');
                } else {
                    this._setActionStatus('Copy failed. Use Save instead.');
                }
            } catch (fallbackError) {
                this._setActionStatus('Copy failed. Use Save instead.');
            }
        }
    }

    async _saveCurrentTab() {
        const text = this._buildExportText();
        if (!text) {
            this._setActionStatus('Nothing to save.');
            return;
        }

        const defaultName = this._getExportFileName();
        try {
            const result = await hintio.saveTextFile(text, defaultName);
            if (result?.success) {
                this._setActionStatus('Saved to file.');
            } else if (!result?.canceled) {
                this._setActionStatus('Save failed.');
            }
        } catch (error) {
            this._setActionStatus('Save failed.');
        }
    }

    renderTabContent() {
        if (!this.selectedSession) return html`<div class="empty">Select a session.</div>`;

        if (this.activeTab === 'conversation') {
            const messages = this.collectConversation(this.selectedSession);
            if (!messages.length) return html`<div class="empty">No conversation data.</div>`;
            return messages.map(
                msg => html`
                    <div class="message-row ${msg.type}">
                        <div class="message">
                            <div class="message-body">${msg.content}</div>
                            <div class="message-meta">${this.formatTime(msg.timestamp)}</div>
                        </div>
                    </div>
                `
            );
        }

        if (this.activeTab === 'screen') {
            const screen = this.selectedSession.screenAnalysisHistory || [];
            if (!screen.length) return html`<div class="empty">No screen analysis data.</div>`;
            return screen.map(
                entry => html`
                    <div class="message-row screen">
                        <div class="message">
                            <div class="message-body">${cleanSavedAnswer(entry.response)}</div>
                            <div class="message-meta">${this.formatTime(entry.timestamp)}</div>
                        </div>
                    </div>
                `
            );
        }

        const profile = this.selectedSession.profile;
        const prompt = this.selectedSession.customPrompt;
        if (!profile && !prompt) return html`<div class="empty">No context saved for this session.</div>`;

        return html`
            ${profile
                ? html`
                      <div class="context-row">
                          <span class="context-key">Profile</span>
                          <span class="context-value">${this.getProfileNames()[profile] || profile}</span>
                      </div>
                  `
                : ''}
            ${prompt
                ? html`
                      <div class="context-row">
                          <span class="context-key">Prompt</span>
                          <span class="context-value">${prompt}</span>
                      </div>
                  `
                : ''}
        `;
    }

    renderListView() {
        const filteredSessions = this.getFilteredSessions();
        return html`
            <div class="page-title">History</div>

            <div class="search-wrap">
                <hintio-icon class="icon search-icon" name="search"></hintio-icon>
                <input class="control" type="text" placeholder="Search sessions..." .value=${this.searchQuery} @input=${this.handleSearchInput} />
            </div>

            <section class="list-shell">
                <div class="sessions-list">
                    ${this.loading ? html`<div class="empty" style="margin:var(--space-md);">Loading sessions...</div>` : ''}
                    ${!this.loading && filteredSessions.length === 0
                        ? html`<div class="empty" style="margin:var(--space-md);">No matching sessions.</div>`
                        : ''}
                    ${!this.loading
                        ? filteredSessions.map(
                              session => html`
                                  <button class="session-card" @click=${() => this.openSession(session.sessionId)}>
                                      <div class="session-left">
                                          <span class="session-profile">${this._getProfileLabel(session)}</span>
                                          <span class="session-date"
                                              >${this.formatDate(session.createdAt)} · ${this.formatTime(session.createdAt)}</span
                                          >
                                      </div>
                                      ${session.messageCount > 0 ? html`<span class="session-badge">${session.messageCount}</span>` : ''}
                                  </button>
                              `
                          )
                        : ''}
                </div>
            </section>
        `;
    }

    renderDetailView() {
        const conversationCount = this.collectConversation(this.selectedSession).length;
        const screenCount = this.selectedSession?.screenAnalysisHistory?.length || 0;

        return html`
            <div class="page-title">Session Detail</div>
            <div class="detail-top">
                <div class="detail-main">
                    <button class="back-btn" @click=${this.closeSession}>
                        <hintio-icon class="icon" name="arrow_back"></hintio-icon>
                    </button>
                    <span class="detail-info"
                        >${this._getProfileLabel(this.selectedSession)} · ${this.formatDate(this.selectedSession.createdAt)} ·
                        ${this.formatTime(this.selectedSession.createdAt)}</span
                    >
                </div>
                <div class="detail-actions">
                    <button class="action-btn" @click=${this._copyCurrentTab}>Copy</button>
                    <button class="action-btn" @click=${this._saveCurrentTab}>Save</button>
                </div>
            </div>
            ${this.actionStatus ? html`<div class="action-status">${this.actionStatus}</div>` : ''}
            <div class="tab-row">
                <button
                    class="tab-btn ${this.activeTab === 'conversation' ? 'active' : ''}"
                    @click=${() => {
                        this.activeTab = 'conversation';
                    }}
                >
                    Conversation (${conversationCount})
                </button>
                <button
                    class="tab-btn ${this.activeTab === 'screen' ? 'active' : ''}"
                    @click=${() => {
                        this.activeTab = 'screen';
                    }}
                >
                    Screen (${screenCount})
                </button>
                <button
                    class="tab-btn ${this.activeTab === 'context' ? 'active' : ''}"
                    @click=${() => {
                        this.activeTab = 'context';
                    }}
                >
                    Context
                </button>
            </div>
            <section class="details-scroll">${this.renderTabContent()}</section>
        `;
    }

    render() {
        return html`
            <div class="unified-page">
                <div class="unified-wrap">${this.selectedSession ? this.renderDetailView() : this.renderListView()}</div>
            </div>
        `;
    }
}

customElements.define('history-view', HistoryView);

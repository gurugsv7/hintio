import '../icons/HintioIcon.js';
import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';

export class OnboardingView extends LitElement {
    static styles = css`
        * {
            box-sizing: border-box;
            font-family: var(--font, 'Inter', -apple-system, sans-serif);
            cursor: default;
            user-select: none;
            margin: 0;
            padding: 0;
        }

        :host {
            display: block;
            height: 100%;
            width: 100%;
            position: fixed;
            top: 0;
            left: 0;
            overflow: auto;
            background: #09090b;
            color: #fafafa;
        }

        .icon {
            font-family: inherit;
            font-weight: normal;
            font-style: normal;
            line-height: 1;
            font-variation-settings:
                'FILL' 1,
                'wght' 400,
                'GRAD' 0,
                'opsz' 20;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            vertical-align: middle;
        }

        .onboarding {
            width: 100%;
            min-height: 100%;
            height: auto;
            display: flex;
            align-items: center;
            justify-content: center;
            background-image:
                radial-gradient(circle at 50% 0%, rgba(99, 102, 241, 0.12) 0%, transparent 50%),
                linear-gradient(rgba(255, 255, 255, 0.03) 1px, transparent 1px),
                linear-gradient(90deg, rgba(255, 255, 255, 0.03) 1px, transparent 1px);
            background-size:
                100% 100%,
                40px 40px,
                40px 40px;
            background-position:
                top center,
                center center,
                center center;
            padding: 40px;
        }

        .card {
            width: 100%;
            max-width: 460px;
            background: #0f0f12;
            border: 1px solid #27272a;
            border-radius: 12px;
            padding: 40px;
            box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
            animation: slideUpFade 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards;
            position: relative;
        }

        @keyframes slideUpFade {
            from {
                opacity: 0;
                transform: translateY(16px);
            }
            to {
                opacity: 1;
                transform: translateY(0);
            }
        }

        .step-indicator {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 24px;
        }

        .step-dot {
            height: 3px;
            flex: 1;
            background: #27272a;
            border-radius: 1.5px;
            transition: background 0.3s;
        }

        .step-dot.active {
            background: #6366f1;
        }

        .header-group {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin-bottom: 32px;
        }

        .title {
            font-size: 24px;
            font-weight: 600;
            letter-spacing: -0.02em;
            color: #fafafa;
        }

        .subtitle {
            font-size: 13px;
            line-height: 1.6;
            color: #a1a1aa;
        }

        .feature-list {
            display: flex;
            flex-direction: column;
            gap: 20px;
            margin-bottom: 40px;
        }

        .feature-item {
            display: flex;
            align-items: flex-start;
            gap: 12px;
        }

        .feature-icon-wrap {
            width: 32px;
            height: 32px;
            border-radius: 8px;
            background: rgba(99, 102, 241, 0.1);
            color: #6366f1;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            border: 1px solid rgba(99, 102, 241, 0.2);
        }

        .feature-icon-wrap .icon {
            font-size: 18px;
        }

        .feature-text {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .feature-text strong {
            font-size: 13px;
            font-weight: 600;
            color: #fafafa;
        }

        .feature-text span {
            font-size: 12px;
            color: #a1a1aa;
            line-height: 1.5;
        }

        .context-input {
            width: 100%;
            height: 160px;
            padding: 14px;
            background: #09090b;
            border: 1px solid #27272a;
            border-radius: 8px;
            color: #fafafa;
            font-size: 13px;
            line-height: 1.6;
            resize: none;
            transition: border-color 0.2s;
            margin-bottom: 32px;
        }

        .context-input:focus {
            outline: none;
            border-color: #6366f1;
        }

        .context-input::placeholder {
            color: #52525b;
        }

        .actions {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
            padding-top: 24px;
            border-top: 1px solid #27272a;
        }

        .btn-primary {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            background: #fafafa;
            color: #09090b;
            border: none;
            padding: 0 20px;
            height: 36px;
            border-radius: 6px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            transition: opacity 0.2s;
            margin-left: auto;
        }

        .btn-primary:hover {
            opacity: 0.9;
        }

        .btn-secondary {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            background: transparent;
            color: #a1a1aa;
            border: none;
            padding: 0 12px;
            height: 36px;
            border-radius: 6px;
            font-size: 13px;
            font-weight: 500;
            cursor: pointer;
            transition:
                color 0.2s,
                background 0.2s;
            margin-left: -12px; /* Pull left to align text visually */
        }

        .btn-secondary:hover {
            color: #fafafa;
            background: #18181b;
        }

        .btn-secondary .icon {
            font-size: 16px;
        }

        .policy-agreement {
            display: flex;
            align-items: flex-start;
            gap: 10px;
            margin-bottom: 24px;
            color: #d4d4d8;
            font-size: 14px;
            line-height: 1.6;
        }

        .policy-agreement input {
            margin-top: 4px;
            flex-shrink: 0;
            accent-color: #818cf8;
        }

        .policy-agreement a {
            color: #a5b4fc;
            text-underline-offset: 3px;
            cursor: pointer;
        }

        .btn-primary:disabled {
            opacity: 0.45;
            cursor: default;
        }

        .consent-note {
            margin: 0 0 16px;
            color: #a1a1aa;
            font-size: 13px;
            line-height: 1.6;
        }

        .skip-hint {
            font-size: 12px;
            color: #52525b;
            margin-right: auto;
            margin-left: 12px;
        }
    `;

    static properties = {
        currentSlide: { type: Number },
        contextText: { type: String },
        onComplete: { type: Function },
        privacyAccepted: { type: Boolean },
    };

    constructor() {
        super();
        this.currentSlide = 0;
        this.privacyAccepted = false;
        this.contextText = '';
        this.onComplete = () => {};
    }

    _openPolicy(event) {
        event.preventDefault();
        const url = event.currentTarget.href;
        if (window.electronAPI) {
            void window.electronAPI.invoke('open-external', url).catch(() => {});
        } else {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
    }

    connectedCallback() {
        super.connectedCallback();
        void window.electronAPI?.invoke('analytics:record', 'onboarding_step', 'welcome').catch(() => {});
    }

    _goToStep(step) {
        this.currentSlide = step;
        const name = { 1: 'context', 2: 'review' }[step];
        if (name) void window.electronAPI?.invoke('analytics:record', 'onboarding_step', name).catch(() => {});
    }

    handleContextInput(e) {
        this.contextText = e.target.value;
    }

    async completeOnboarding() {
        if (!this.privacyAccepted || this._completing) return;
        this._completing = true;
        try {
            const firstSetup = !(await hintio.storage.getConfig()).onboarded;
            const context = this.contextText.trim();
            if (context) await hintio.storage.updatePreference('customPrompt', context);
            const completed = await hintio.storage.setConfig({ cloudConsent: true, onboarded: true });
            if (!completed?.success) return;
            if (firstSetup) {
                void window.electronAPI?.invoke('analytics:record', 'onboarding_completed', context ? 'provided' : 'blank').catch(() => {});
            }
            this.onComplete();
        } finally {
            this._completing = false;
        }
    }

    renderSlideOne() {
        return html`
            <div class="card">
                <div class="step-indicator">
                    <div class="step-dot active"></div>
                    <div class="step-dot"></div>
                    <div class="step-dot"></div>
                </div>

                <div class="header-group">
                    <div class="title">Welcome to Hintio</div>
                    <div class="subtitle">
                        An assistant for questions, meetings, and learning, using the screen and audio context you choose to share.
                    </div>
                </div>

                <div class="feature-list">
                    <div class="feature-item">
                        <div class="feature-icon-wrap"><hintio-icon class="icon" name="bolt"></hintio-icon></div>
                        <div class="feature-text">
                            <strong>Real-time analysis</strong>
                            <span>Uses selected screen and audio context to help you prepare responses.</span>
                        </div>
                    </div>
                    <div class="feature-item">
                        <div class="feature-icon-wrap"><hintio-icon class="icon" name="visibility_off"></hintio-icon></div>
                        <div class="feature-text">
                            <strong>Flexible overlay</strong>
                            <span>Reposition or hide the overlay. Screen-sharing behavior depends on the platform and capture tool.</span>
                        </div>
                    </div>
                    <div class="feature-item">
                        <div class="feature-icon-wrap"><hintio-icon class="icon" name="tune"></hintio-icon></div>
                        <div class="feature-text">
                            <strong>Highly customizable</strong>
                            <span>Tune the assistant's context on-the-fly for specific scenarios.</span>
                        </div>
                    </div>
                </div>

                <div class="actions">
                    <button
                        class="btn-primary"
                        @click=${() => {
                            this._goToStep(1);
                        }}
                    >
                        Configure Setup <hintio-icon class="icon" style="font-size: 16px;" name="arrow_forward"></hintio-icon>
                    </button>
                </div>
            </div>
        `;
    }

    renderSlideTwo() {
        return html`
            <div class="card">
                <div class="step-indicator">
                    <div class="step-dot active"></div>
                    <div class="step-dot active"></div>
                    <div class="step-dot"></div>
                </div>

                <div class="header-group">
                    <div class="title">Set active context</div>
                    <div class="subtitle">Paste relevant materials so the assistant can provide perfectly targeted responses.</div>
                </div>

                <textarea
                    class="context-input"
                    placeholder="E.g., job descriptions, meeting agendas, your resume, or exam reference material..."
                    .value=${this.contextText}
                    @input=${this.handleContextInput}
                ></textarea>

                <div class="actions">
                    <button
                        class="btn-secondary"
                        @click=${() => {
                            this.currentSlide = 0;
                            this.privacyAccepted = false;
                        }}
                    >
                        <hintio-icon class="icon" name="arrow_back"></hintio-icon> Back
                    </button>
                    ${!this.contextText.trim() ? html`<span class="skip-hint">You can add this later.</span>` : ''}
                    <button
                        class="btn-primary"
                        @click=${() => {
                            this._goToStep(2);
                        }}
                    >
                        Continue
                    </button>
                </div>
            </div>
        `;
    }

    renderSlideThree() {
        return html`
            <div class="card">
                <div class="step-indicator">
                    <div class="step-dot active"></div>
                    <div class="step-dot active"></div>
                    <div class="step-dot active"></div>
                </div>

                <div class="header-group">
                    <div class="title">Terms and privacy</div>
                </div>

                <p class="consent-note">
                    Hintio transcribes everyone on the call, not just you. Tell the other people on the call and get their consent where the law
                    requires it.
                </p>

                <label class="policy-agreement">
                    <input
                        type="checkbox"
                        .checked=${this.privacyAccepted}
                        @change=${event => {
                            this.privacyAccepted = event.target.checked;
                        }}
                    />
                    <span>
                        I agree to the <a href="https://www.hintio.tech/terms" @click=${this._openPolicy}>Terms &amp; Conditions</a> and
                        <a href="https://www.hintio.tech/privacy" @click=${this._openPolicy}>Privacy Policy</a>, and to cloud processing of my
                        selected session content.
                    </span>
                </label>
                <div class="actions">
                    <button
                        class="btn-secondary"
                        @click=${() => {
                            this._goToStep(1);
                        }}
                    >
                        <hintio-icon class="icon" name="arrow_back"></hintio-icon> Back
                    </button>
                    <button class="btn-primary" ?disabled=${!this.privacyAccepted} @click=${this.completeOnboarding}>Go to Start Session</button>
                </div>
            </div>
        `;
    }

    render() {
        return html`
            <div class="onboarding">
                ${this.currentSlide === 0 ? this.renderSlideOne() : this.currentSlide === 1 ? this.renderSlideTwo() : this.renderSlideThree()}
            </div>
        `;
    }
}

customElements.define('onboarding-view', OnboardingView);

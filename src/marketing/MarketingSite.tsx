import type { Plan } from '../lib/holiday';
import { useEffect, useRef, useState, type ReactNode, type MouseEvent } from 'react';
import {
    ArrowUpRight,
    ArrowRight,
    Check,
    ChevronDown,
    Menu,
    X,
    Mic,
    Monitor,
    MessageSquare,
    Settings,
    Search,
    Layers,
    KeyRound,
    History,
    FileText,
    Play,
    Volume2,
    Copy,
    Download,
    Minus,
    Square,
    AlertTriangle,
    Keyboard,
    CheckCircle2,
} from 'lucide-react';
import { shortcuts, profiles, platformKeys, type ShortcutGroup } from './shortcutData';
import './marketing.css';
import { HolidayBanner, Lights, SantaHat, Snow } from './Holiday';
import { holidayActive } from '../lib/holiday';
import PricingPage from './PricingPage';
import DownloadPage from './DownloadPage';
import SendToLaptop from './SendToLaptop';
import { rememberCampaign } from '../lib/campaign';
import { supabase } from '../lib/supabase';
import { productionRelease } from '../lib/productionRelease';
import { completeBillingReturn } from '../lib/billingAccount';
import {
    analyticsEnabled,
    analyticsPrivacySignal,
    captureDesktopLink,
    getAnalyticsChoice,
    linkAnalyticsAccount,
    saveAnalyticsChoice,
    startJourneyAnalytics,
    trackWebEvent,
    type AnalyticsChoice,
} from '../lib/productAnalytics';
import { useCurrency } from '../lib/currency';

interface Props {
    onDownload: () => void;
    onPreviewDownload: () => void;
    onUpgrade: (plan: Plan) => void;
    onRecover: (plan: Plan) => void;
    onMacDownload: () => void;
    onInstallerDownload: () => void;
    checkoutLoading: boolean;
}

type Page = '/' | '/workflows' | '/shortcuts' | '/get-started' | '/download' | '/access' | '/pricing' | '/privacy' | '/terms' | '/contact';
const support = 'https://wa.me/918438365095';
const supportEmail = 'admin@builtbygsv.in';
const titles: Record<Page, string> = {
    '/': 'AI help for calls & screenshots',
    '/workflows': 'Voice, screenshots & session context',
    '/shortcuts': 'Keyboard shortcuts',
    '/get-started': 'Getting started',
    '/download': 'Download Hintio for Windows',
    '/access': 'Pricing & desktop access',
    '/pricing': 'Pricing & desktop access',
    '/contact': 'Contact Hintio',
    '/privacy': 'Privacy & data',
    '/terms': 'Billing & access terms',
};
function currentPage(): Page {
    const path = window.location.pathname.replace(/\/$/, '') || '/';
    if (path === '/help') return '/shortcuts';
    return Object.hasOwn(titles, path) ? (path as Page) : '/';
}
export function Brand() {
    return (
        <span className="hi-brand">
            {holidayActive() && <SantaHat />}
            Hintio
            <img className="hi-brand-icon" src="/favicon.svg" width={35} height={35} alt="" />
        </span>
    );
}
function Button({
    children,
    onClick,
    tone = 'yellow',
    disabled = false,
}: {
    children: ReactNode;
    onClick?: () => void;
    tone?: 'yellow' | 'ink' | 'outline';
    disabled?: boolean;
}) {
    return (
        <button className={`hi-btn hi-btn-${tone}`} onClick={onClick} disabled={disabled}>
            {children}
        </button>
    );
}
function Keycaps({ keys }: { keys: string[] }) {
    return (
        <span className="key-combo">
            {keys.map((key, i) => (
                <span className="key-part" key={`${key}-${i}`}>
                    {i > 0 && (
                        <span className="key-plus" aria-hidden="true">
                            +
                        </span>
                    )}
                    <kbd>{key}</kbd>
                </span>
            ))}
        </span>
    );
}
function Waveform() {
    return (
        <span className="waveform" aria-hidden="true">
            {[8, 17, 12, 29, 38, 22, 15, 32, 46, 30, 18, 37, 24, 12, 28, 19, 8].map((height, i) => (
                <i key={i} style={{ height }} />
            ))}
        </span>
    );
}
function DesktopWindow({ children, label = 'live', className = '' }: { children: ReactNode; label?: string; className?: string }) {
    return (
        <div className={`desktop-window ${className}`}>
            <div className="desktop-title">
                <span>
                    <img src="/favicon.svg" width={24} height={24} alt="" />
                    Hintio <em>/ {label}</em>
                </span>
                <span className="window-controls" aria-hidden="true">
                    <Minus size={13} />
                    <Square size={10} />
                    <X size={14} />
                </span>
            </div>
            {children}
        </div>
    );
}
function LivePreview({ compact = false, screen = false }: { compact?: boolean; screen?: boolean }) {
    return (
        <DesktopWindow className={compact ? 'compact-preview' : ''}>
            <div className="desktop-body">
                <aside className="desktop-tools" aria-hidden="true">
                    <span className="selected">
                        <Mic />
                    </span>
                    <span>
                        <Monitor />
                    </span>
                    <span>
                        <MessageSquare />
                    </span>
                    <span>
                        <Settings />
                    </span>
                </aside>
                <div className="desktop-answer">
                    <div className="listening">
                        <i /> Listening to the conversation
                    </div>
                    <h3>{screen ? 'Why is this request failing?' : 'How should we handle API timeouts?'}</h3>
                    <ul>
                        <li>{screen ? 'Check the status and response body.' : 'Set a deadline for each request.'}</li>
                        <li>{screen ? 'Verify the request parameters.' : 'Retry safe operations with backoff.'}</li>
                        <li>{screen ? 'Add timeout and error handling.' : 'Show the user how to retry.'}</li>
                    </ul>
                    <div className="preview-input">
                        <span>Ask a follow-up…</span>
                        <kbd>Ctrl + Alt + Enter</kbd>
                    </div>
                </div>
            </div>
        </DesktopWindow>
    );
}
function ContextPreview() {
    return (
        <DesktopWindow label="AI Context" className="context-preview">
            <div className="context-fields">
                <label>
                    Session profile
                    <span>
                        Technical Interview <ChevronDown size={14} />
                    </span>
                </label>
                <label>
                    Resume
                    <span>
                        <FileText size={16} /> Resume.pdf <small>LOADED</small>
                        <Check size={14} />
                    </span>
                </label>
                <label>
                    Interview domain<span>Frontend engineering</span>
                </label>
                <label>
                    Custom instructions<span className="textarea-look">Focus on accessibility and system design.</span>
                </label>
                <p>These details guide the AI’s responses.</p>
            </div>
        </DesktopWindow>
    );
}
function HistoryPreview() {
    return (
        <DesktopWindow label="History" className="history-preview">
            <div className="history-body">
                <aside>
                    <strong>Sessions</strong>
                    <span className="active-history">
                        Technical Interview<small>Today</small>
                    </span>
                    <span>
                        Sales Call<small>Yesterday</small>
                    </span>
                    <span>
                        Business Meeting<small>Earlier this week</small>
                    </span>
                </aside>
                <div>
                    <div className="history-tabs">
                        <span>Conversation</span>
                        <span>Screen analysis</span>
                        <Copy size={14} />
                        <Download size={14} />
                    </div>
                    <h4>How should we handle API timeouts?</h4>
                    <p>
                        Set a deadline for each request.
                        <br />
                        Retry safe operations with backoff.
                        <br />
                        Tell the user how to retry.
                    </p>
                </div>
            </div>
        </DesktopWindow>
    );
}
function ScreenshotStack() {
    return (
        <div className="screenshot-stack" aria-label="Three illustrative screenshots combined for one answer">
            {[1, 2, 3].map(n => (
                <div className={`screen-piece screen-piece-${n}`} key={n}>
                    <b>{n}</b>
                    <div className="screen-dots">● ● ●</div>
                    {n === 1 ? (
                        <pre>{'function decide(options) {\n  return options.filter(\n    option => option.isValid\n  );\n}'}</pre>
                    ) : n === 2 ? (
                        <div className="mock-browser">
                            <i />
                            <i />
                            <i />
                        </div>
                    ) : (
                        <div className="mock-diagram">
                            <span />
                            <span />
                            <span />
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}
function FAQ({ items }: { items?: [string, string][] }) {
    const usd = useCurrency() === 'USD';
    const faqs: [string, string][] = items ?? [
        [
            'What does Hintio do?',
            'Hintio is a Windows desktop AI assistant. It transcribes the audio you select, analyzes screenshots you capture, and answers typed questions in a movable overlay. Use it to draft replies, understand code or discuss a document.',
        ],
        [
            'Which desktop platform can I download?',
            'The current download is for Windows. There is no Mac installer available here. The unsigned Windows release can be blocked by Smart App Control; check that it opens on your PC before buying access.',
        ],
        [
            'When does my access expire?',
            (productionRelease.freeTrialsEnabled ? 'The free trial has three sessions of up to 10 minutes each and expires after 30 days. ' : '') +
            (holidayActive() ? 'The holiday offer is one payment of ' + (usd ? 'about $22 (₹2,049, charged in rupees)' : '₹2,049') + ' for 60 days, available until 5 January 2027, with no automatic renewal. ' : '') +
            'Monthly access renews until cancelled. Yearly access is prepaid for 365 days. Paid plans have no fixed session-count allowance; your key must remain active and unexpired.',
        ],
        [
            'Can I customize the shortcuts?',
            'Yes. Open Settings → Keyboard Shortcuts in the desktop app. Your saved shortcuts override the defaults shown in our guide.',
        ],
    ];
    return (
        <section className="hi-faq wrap">
            <div className="section-label">HOW HINTIO WORKS</div>
            <h2>Before you install.</h2>
            {faqs.map(([question, answer]) => (
                <details key={question}>
                    <summary>
                        {question}
                        <span aria-hidden="true">+</span>
                    </summary>
                    <p>{answer}</p>
                </details>
            ))}
        </section>
    );
}
function Home({ onDownload, go }: Pick<Props, 'onDownload'> & { go: (page: Page) => void }) {
    return (
        <>
            <section className="hi-hero wrap">
                <div className="hero-copy">
                    <span className="eyebrow">AI VOICE & SCREEN ASSISTANT</span>
                    <h1>
                        AI help for
                        <br />
                        <mark>calls & screens.</mark>
                    </h1>
                    <p>
                        Choose call audio or capture a screenshot. Hintio uses AI to suggest replies, explain code and answer questions in a movable
                        Windows desktop window.
                    </p>
                    <div className="hero-actions">
                        <Button tone="ink" onClick={() => go('/pricing')}>
                            {productionRelease.freeTrialsEnabled ? 'View plans & free trial' : 'View plans'} <ArrowUpRight size={19} />
                        </Button>
                        <Button tone="outline" onClick={() => go('/workflows')}>
                            <Play size={16} /> See how it works
                        </Button>
                    </div>
                    <span className="micro-copy">
                        Windows desktop <span>•</span> Activate with a key
                    </span>
                    <SendToLaptop />
                </div>
                <div className="hero-product">
                    <span className="yellow-offset offset-top" />
                    <span className="yellow-offset offset-bottom" />
                    <LivePreview />
                    <div className="transcript-float">
                        <div>
                            <strong>
                                <i />
                                Live transcript
                            </strong>
                            <span>…how should we handle an API request that times out?</span>
                        </div>
                        <Waveform />
                    </div>
                    <span className="preview-caption">ILLUSTRATIVE DESKTOP PREVIEW</span>
                </div>
            </section>
            <section className="feature-band">
                <div className="wrap">
                    <h2>
                        Select audio.
                        <br />
                        Get AI replies.
                    </h2>
                    <div>
                        <Mic />
                        <strong>
                            Live
                            <br />
                            transcription
                        </strong>
                    </div>
                    <div>
                        <Monitor />
                        <strong>
                            Screen
                            <br />
                            analysis
                        </strong>
                    </div>
                    <div>
                        <KeyRound />
                        <strong>
                            Copy your
                            <br />
                            access key
                        </strong>
                    </div>
                </div>
            </section>
            <section className="product-story wrap">
                <div>
                    <span className="section-label">RESUME + SESSION INSTRUCTIONS</span>
                    <h2>
                        Add your resume.
                        <br />
                        Guide the answer.
                    </h2>
                    <p>
                        Import a PDF or DOCX resume, choose a session profile, and add your own instructions. Hintio includes this background when it
                        generates responses.
                    </p>
                    <a
                        href="/workflows"
                        onClick={e => {
                            e.preventDefault();
                            go('/workflows');
                        }}
                        className="text-link"
                    >
                        Explore the features <ArrowUpRight />
                    </a>
                </div>
                <ContextPreview />
            </section>
            <section className="yellow-section">
                <div className="wrap home-steps">
                    <h2>
                        Install, activate,
                        <br />
                        then ask.
                    </h2>
                    <ol>
                        <li>
                            <b>01</b>
                            <div>
                                <h3>Install the Windows app.</h3>
                                <p>Use the complete installer and check that Hintio opens on your PC.</p>
                            </div>
                        </li>
                        <li>
                            <b>02</b>
                            <div>
                                <h3>Set up your session.</h3>
                                <p>Choose a profile and add the background the AI should use.</p>
                            </div>
                        </li>
                        <li>
                            <b>03</b>
                            <div>
                                <h3>Activate your access key.</h3>
                                <p>Paste your trial or paid key, then choose Start Session.</p>
                            </div>
                        </li>
                    </ol>
                </div>
            </section>
            <section className="wrap access-teaser">
                <div>
                    <span className="section-label">{productionRelease.freeTrialsEnabled ? 'FREE TRIAL + PAID ACCESS' : 'MONTHLY + YEARLY ACCESS'}</span>
                    <h2>
                        Test the assistant
                        <br />
                        on your own PC.
                    </h2>
                    <p>
                        {productionRelease.freeTrialsEnabled
                            ? 'Try three sessions of up to 10 minutes each. Monthly and yearly plans add paid access to the same voice, screenshot and text features.'
                            : 'Monthly and yearly plans give you the same voice, screenshot and text features. Check that Hintio opens on your PC before you buy.'}
                    </p>
                    <div className="hero-actions">
                        <Button onClick={() => go('/pricing')}>
                            Compare plans <ArrowUpRight size={18} />
                        </Button>
                        <Button tone="outline" onClick={onDownload}>
                            Download for Windows <Download size={17} />
                        </Button>
                    </div>
                </div>
                <div className="giant-key" aria-hidden="true">
                    <KeyRound />
                </div>
            </section>
            <FAQ />
        </>
    );
}
function Workflows({ go }: { go: (page: Page) => void }) {
    return (
        <>
            <section className="wrap workflow-hero page-hero">
                <div>
                    <span className="eyebrow">WHAT THE DESKTOP APP DOES</span>
                    <h1>
                        Select audio.
                        <br />
                        <mark>Capture screens.</mark>
                        <br />
                        Ask follow-ups.
                    </h1>
                    <p>
                        Pick a profile and add your background.
                        <br />
                        Ask about a call, code or document.
                    </p>
                </div>
                <div className="workflow-preview">
                    <LivePreview compact />
                    <div className="profile-tags">
                        {profiles.map(profile => (
                            <span key={profile} className={profile === 'Technical Interview' ? 'active-tag' : ''}>
                                {profile}
                            </span>
                        ))}
                    </div>
                </div>
            </section>
            <section className="dark-section workflow-context">
                <div className="wrap">
                    <h2>
                        <span>01 /</span> Answers with your background.
                    </h2>
                    <div className="preview-pair">
                        <ContextPreview />
                        <ArrowRight className="connector" />
                        <LivePreview compact />
                    </div>
                    <p className="center-copy">Add a PDF or DOCX resume, your interview domain, and your own instructions before you start.</p>
                </div>
            </section>
            <section className="wrap screenshot-story">
                <h2>
                    <span className="yellow-number">02 /</span> Ask about your screenshots.
                </h2>
                <p>Ask about code, an error, a chart or a document. Combine up to three screenshots when the question needs more than one image.</p>
                <div className="preview-pair">
                    <ScreenshotStack />
                    <ArrowRight className="connector" />
                    <LivePreview compact screen />
                </div>
                <div className="capture-instructions">
                    <div>
                        <Keycaps keys={['Ctrl', 'Shift', 'Enter']} />
                        <span>Add a screenshot to the batch.</span>
                    </div>
                    <div>
                        <Keycaps keys={['Ctrl', 'Shift', 'F']} />
                        <span>Send early with at least two screens.</span>
                    </div>
                </div>
                <div className="hint-strip">
                    <Monitor size={19} /> One screen? <strong>Ctrl + Enter</strong> during a live session. Batches also send after 20 seconds.
                </div>
            </section>
            <section className="yellow-section">
                <div className="wrap scenario-band">
                    <h2>
                        Interviews.
                        <br />
                        Meetings.
                        <br />
                        Presentations.
                    </h2>
                    <div>
                        <p>
                            <strong>Business Meeting</strong>
                            <br />
                            Ask for a concise reply or help comparing options.
                        </p>
                        <p>
                            <strong>Sales Call</strong>
                            <br />
                            Draft a response to a customer question using your session context.
                        </p>
                        <p>
                            <strong>Presentation + Negotiation</strong>
                            <br />
                            Rephrase a point or compare alternatives before responding.
                        </p>
                    </div>
                </div>
            </section>
            <section className="dark-section">
                <div className="wrap history-story">
                    <h2>
                        <span>03 /</span> Review saved responses.
                    </h2>
                    <HistoryPreview />
                    <p className="center-copy">
                        Open History to review saved responses, transcripts and screen analyses. Copy text or save a separate export.
                    </p>
                </div>
            </section>
            <Closing
                title="Learn the controls. Try a session."
                action="Explore shortcuts"
                onClick={() => go('/shortcuts')}
                secondary={() => go('/pricing')}
            />
        </>
    );
}
function ShortcutsPage() {
    const [query, setQuery] = useState('');
    const [group, setGroup] = useState<ShortcutGroup | 'All'>('All');
    const [platform, setPlatform] = useState<'windows' | 'mac'>('windows');
    const filtered = shortcuts.filter(
        item =>
            (group === 'All' || item.group === group) &&
            `${item.action} ${item.detail} ${item.keys.join(' ')}`.toLowerCase().includes(query.toLowerCase())
    );
    return (
        <>
            <section className="wrap shortcuts-hero page-hero">
                <div>
                    <span className="eyebrow">{platform === 'windows' ? 'WINDOWS' : 'MAC'} DEFAULTS</span>
                    <h1>
                        Capture, ask,
                        <br />
                        <mark>and navigate.</mark>
                    </h1>
                    <p>Capture screenshots, submit questions, move the overlay and browse responses from your keyboard.</p>
                    <div className="giant-keys" aria-hidden="true">
                        <kbd>{platform === 'windows' ? 'Ctrl' : 'Cmd'}</kbd>
                        <kbd>Enter ↵</kbd>
                    </div>
                </div>
                <div className="shortcut-context">
                    <div>
                        <Monitor />
                        <p>
                            On the home screen <ArrowRight size={16} />
                            <strong>Start session</strong>
                        </p>
                    </div>
                    <div>
                        <Play />
                        <p>
                            In a live session <ArrowRight size={16} />
                            <strong>Analyze current screen</strong>
                        </p>
                    </div>
                    <small>Saved custom shortcuts override these defaults.</small>
                    <div className="platform-toggle" aria-label="Shortcut platform">
                        {(['windows', 'mac'] as const).map(os => (
                            <button key={os} aria-pressed={platform === os} onClick={() => setPlatform(os)}>
                                {os === 'windows' ? 'Windows' : 'Mac'}
                            </button>
                        ))}
                    </div>
                </div>
            </section>
            <section className="shortcut-toolbar wrap">
                <label className="shortcut-search">
                    <Search size={20} />
                    <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a shortcut…" aria-label="Find a shortcut" />
                    {query && (
                        <button aria-label="Clear search" onClick={() => setQuery('')}>
                            <X size={16} />
                        </button>
                    )}
                </label>
                <div className="filter-tabs" aria-label="Shortcut categories">
                    {(['All', 'Capture', 'Responses', 'Window', 'Text'] as const).map(tab => (
                        <button key={tab} aria-pressed={group === tab} onClick={() => setGroup(tab)}>
                            {tab}
                        </button>
                    ))}
                </div>
            </section>
            <div aria-live="polite" className="sr-only">
                {filtered.length} shortcuts found
            </div>
            {(['Capture', 'Responses', 'Window', 'Text'] as const).map(category => {
                const items = filtered.filter(item => item.group === category);
                if (!items.length) return null;
                return (
                    <section
                        key={category}
                        className={`shortcut-section ${category === 'Capture' || category === 'Text' ? 'dark-section' : category === 'Window' ? 'yellow-section' : ''}`}
                    >
                        <div className="wrap">
                            <span className="section-label">{category.toUpperCase()}</span>
                            <h2>
                                {
                                    {
                                        Capture: 'See it. Ask about it.',
                                        Responses: 'Read at your own pace.',
                                        Window: 'Put Hintio where you need it.',
                                        Text: 'Keep the conversation going.',
                                    }[category]
                                }
                            </h2>
                            <div className="shortcut-list">
                                {items.map(item => (
                                    <div className="shortcut-row" key={item.action}>
                                        <Keycaps keys={platformKeys(item, platform)} />
                                        <div>
                                            <h3>{item.action}</h3>
                                            <p>{item.detail}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                            {category === 'Capture' && (
                                <div className="screen-queue" aria-hidden="true">
                                    {[1, 2, 3].map(n => (
                                        <span key={n}>
                                            <b>{n}</b>
                                            <Monitor />
                                        </span>
                                    ))}
                                    <p>
                                        Three screens.
                                        <br />
                                        One complete picture.
                                    </p>
                                </div>
                            )}
                        </div>
                    </section>
                );
            })}
            {!filtered.length && (
                <div className="wrap no-results">
                    <Search size={32} />
                    <h2>No matching shortcuts.</h2>
                    <p>Try a different word or category.</p>
                    <Button
                        tone="ink"
                        onClick={() => {
                            setQuery('');
                            setGroup('All');
                        }}
                    >
                        Show all shortcuts
                    </Button>
                </div>
            )}
            <section className="wrap shortcut-customize">
                <div>
                    <span className="section-label">REBIND IN SETTINGS</span>
                    <h2>
                        Change your
                        <br />
                        keyboard shortcuts.
                    </h2>
                    <p>Change bindings in Settings → Keyboard Shortcuts. If another app already uses a combination, choose a different one.</p>
                </div>
                <div className="bindings-preview">
                    <Keyboard />
                    <strong>Keyboard Shortcuts</strong>
                    {shortcuts.slice(0, 4).map(item => (
                        <div key={item.action}>
                            <span>{item.action}</span>
                            <code>{platformKeys(item, platform).join(' + ')}</code>
                        </div>
                    ))}
                </div>
            </section>
            <div className="wrap destructive-note">
                <AlertTriangle size={20} />
                <p>
                    <strong>Know before you press:</strong> {platform === 'windows' ? 'Ctrl' : 'Cmd'} + Shift + X clears local app data and quits
                    Hintio. This is destructive; save anything you need first.
                </p>
            </div>
        </>
    );
}
function GetStarted({ onDownload, go }: Pick<Props, 'onDownload'> & { go: (page: Page) => void }) {
    return (
        <>
            <section className="wrap page-hero getting-hero">
                <span className="eyebrow">THE QUICK-START GUIDE</span>
                <h1>
                    Set up Hintio.
                    <br />
                    <mark>Start a session.</mark>
                </h1>
                <p>Install the Windows app, get an access key, then choose the audio and screen input you want to use.</p>
                <ol className="setup-progress">
                    {['Install', 'Set context', 'Activate', 'Ask'].map((step, i) => (
                        <li key={step}>
                            <b>0{i + 1}</b>
                            {step}
                            {i < 3 && <ArrowRight size={20} />}
                        </li>
                    ))}
                </ol>
                <div className="download-banner">
                    <Monitor />
                    <div>
                        <h3>Hintio for Windows</h3>
                        <p>
                            Version {productionRelease.version}
                            {productionRelease.freeTrialsEnabled ? ' · Try three free sessions, up to 10 minutes each.' : ' · Activate with a monthly or yearly key.'}
                        </p>
                    </div>
                    <Button onClick={onDownload}>
                        Download desktop app <ArrowUpRight size={19} />
                    </Button>
                </div>
            </section>
            <section className="wrap setup-step">
                <div className="setup-copy">
                    <b className="step-index">01</b>
                    <h2>
                        Install and
                        <br />
                        open Hintio.
                    </h2>
                    <p>
                        Use the complete Windows installer. Smart App Control can block the current unsigned release, so check that Hintio opens
                        before purchasing access.
                    </p>
                </div>
                <DesktopWindow label="Setup">
                    <div className="install-preview">
                        <Monitor size={40} />
                        <div>
                            <h3>Install Hintio</h3>
                            <p>Set up Hintio on your computer.</p>
                            <span className="mock-button">Windows desktop application</span>
                        </div>
                    </div>
                </DesktopWindow>
            </section>
            <section className="wrap setup-step">
                <div className="setup-copy">
                    <b className="step-index">02</b>
                    <h2>
                        Add your resume
                        <br />
                        and instructions.
                    </h2>
                    <p>
                        Complete the first-launch setup. In AI Context, choose a profile, import your resume and add instructions for the answers you
                        want.
                    </p>
                    <div className="profile-tags">
                        {profiles.map(p => (
                            <span key={p}>{p}</span>
                        ))}
                    </div>
                </div>
                <ContextPreview />
            </section>
            <section className="yellow-section">
                <div className="wrap setup-step">
                    <div className="setup-copy">
                        <b className="step-index">03</b>
                        <h2>
                            Paste your key.
                            <br />
                            Start the session.
                        </h2>
                        <p>
                            Copy your key from this website, paste it into Access Token and choose Start Session. An active, unexpired key opens the
                            assistant.
                        </p>
                        <span className="setup-pill">
                            <CheckCircle2 size={17} /> Use the key from your account
                        </span>
                        <p className="small-copy">
                            Trials allow three sessions of up to 10 minutes each. Paid keys remain usable through their verified paid expiry.
                        </p>
                    </div>
                    <DesktopWindow label="Activate">
                        <div className="activation-preview">
                            <KeyRound />
                            <h3>Activate Hintio</h3>
                            <p>Enter your access key to start a session.</p>
                            <label>
                                Access Token<span>SKI-••••••••••••••••••••••••</span>
                            </label>
                            <span className="mock-button">Start Session</span>
                        </div>
                    </DesktopWindow>
                </div>
            </section>
            <section className="dark-section">
                <div className="wrap setup-step">
                    <div className="setup-copy">
                        <b className="step-index">04</b>
                        <h2>
                            Choose what
                            <br />
                            Hintio listens to.
                        </h2>
                        <p>
                            Start with Speaker Only, the default source for the other side of your conversation. Other modes are available in
                            Settings.
                        </p>
                    </div>
                    <div className="audio-preview">
                        <span className="section-label">AUDIO SOURCE</span>
                        {['Speaker Only (Interviewer)', 'Microphone Only (Me)', 'Both Speaker and Microphone', 'No Audio (Screenshots Only)'].map(
                            (mode, i) => (
                                <div className={i === 0 ? 'selected-audio' : ''} key={mode}>
                                    {i === 0 ? <Check size={18} /> : <Volume2 size={18} />}
                                    {mode}
                                </div>
                            )
                        )}
                    </div>
                </div>
                <div className="wrap">
                    <div className="hint-strip">
                        <Monitor size={20} />
                        <span>
                            Screenshots only? Choose No Audio, then use <strong>Ctrl + Enter</strong> in a live session.
                        </span>
                    </div>
                </div>
            </section>
            <section className="wrap setup-step">
                <div>
                    <h2>
                        Ask a question.
                        <br />
                        Capture a screen.
                    </h2>
                    <p>
                        Use the selected audio, capture a screenshot or type a follow-up. End stops the session. History lets you review saved
                        responses, transcripts and screen analyses.
                    </p>
                </div>
                <LivePreview compact />
            </section>
            <FAQ
                items={[
                    [
                        'Key rejected?',
                        'Copy the full key without extra spaces. It must be active and unexpired; trial keys also need sessions remaining. For a paid key, use the recovery link with the Google account you paid with.',
                    ],
                    [
                        'No transcription?',
                        'Check the audio mode in Settings and the capture permissions requested by the desktop app. Speaker Only is the recommended starting point.',
                    ],
                    [
                        'Shortcut conflict?',
                        'Change the binding in Settings → Keyboard Shortcuts, then try again. The shortcut guide shows the default combinations.',
                    ],
                ]}
            />
            <Closing
                title="Install Hintio. Start your first session."
                action="View all shortcuts"
                onClick={() => go('/shortcuts')}
                secondary={() => go('/pricing')}
            />
        </>
    );
}
function Closing({ title, action, onClick, secondary }: { title: string; action: string; onClick: () => void; secondary: () => void }) {
    return (
        <section className="wrap closing">
            <h2>{title}</h2>
            <div className="hero-actions">
                <Button tone="outline" onClick={onClick}>
                    {action}
                    <ArrowUpRight size={18} />
                </Button>
                <Button onClick={secondary}>
                    Get your access key <KeyRound size={17} />
                </Button>
            </div>
        </section>
    );
}
function Contact() {
    return (
        <section className="wrap contact-page page-hero">
            <span className="eyebrow">HINTIO / CONTACT</span>
            <h1>
                Setup or billing?
                <br />
                <mark>Contact Hintio.</mark>
            </h1>
            <p className="contact-intro">Get help with setup, desktop access, a bug, or a question about your data.</p>
            <address className="contact-directory">
                <div>
                    <span>Email</span>
                    <a href={`mailto:${supportEmail}`}>
                        {supportEmail}
                        <ArrowUpRight size={24} />
                    </a>
                    <p>For product support and privacy or data requests.</p>
                </div>
                <div>
                    <span>Phone / WhatsApp</span>
                    <a href="tel:+918438365095">
                        8438365095
                        <ArrowUpRight size={24} />
                    </a>
                    <p>
                        Call us, or{' '}
                        <a href={support} target="_blank" rel="noreferrer">
                            open a WhatsApp conversation
                        </a>
                        .
                    </p>
                </div>
            </address>
            <div className="contact-guide">
                <h2>Help us find the issue.</h2>
                <p>
                    Include your app version, operating system, what you expected, and the steps that caused the problem. For an access issue,
                    describe the error shown in Hintio.
                </p>
                <p>
                    Keep API keys, access tokens, payment details, and private conversations out of your message. Redact screenshots before sharing
                    them.
                </p>
            </div>
        </section>
    );
}
function Info({ type }: { type: 'privacy' | 'terms' }) {
    return (
        <section className="wrap info-page page-hero">
            <span className="eyebrow">HINTIO / INFORMATION</span>
            <h1>{type === 'privacy' ? 'Audio, screenshots\n& your data.' : 'Plans, payments\n& access keys.'}</h1>
            {type === 'privacy' ? (
                <>
                    <p className="info-lead">
                        See what the Windows app captures, where AI requests are sent, what is saved on your device, and how to remove it.
                    </p>
                    <div className="information-note">
                        The public Windows release is 1.0.4. Controls marked as Microsoft Store features apply to the prepared Store build, not the
                        current EXE. Provider data handling depends on the service you use.
                    </div>
                    <h2>01 / What enters a session</h2>
                    <p>
                        Your audio mode can use speaker output, microphone input, both, or no audio. Screen analysis uses the screenshots you choose
                        to capture. Resume text, your domain, and custom instructions can also become session context.
                    </p>
                    <p>
                        Free trials use a random identifier saved in this browser and keyed hashes of your public IP and that identifier to limit
                        repeat trials: one per account and browser, and five per public IP in 30 days. We do not store the raw IP or a hardware fingerprint in the trial eligibility table. These bindings remain
                        while the associated account is retained; browser/network changes can affect eligibility. People on a very busy shared network
                        may need support.
                    </p>
                    <p>
                        Review the selected audio source and screen controls before starting. Only capture conversations and content you have
                        permission to use.
                    </p>
                    <h2>02 / Where processing happens</h2>
                    <dl className="processing-list">
                        <div>
                            <dt>Cloud AI</dt>
                            <dd>
                                Session context sent to a cloud provider can include audio or transcripts, screenshots, resume text, and custom
                                instructions. The current Windows 1.0.4 release validates your access key through Hintio and then connects directly to
                                OpenAI for answers and Groq for speech transcription using company credentials delivered to the app. The upcoming
                                Microsoft Store client uses a server gateway that keeps company provider keys on the server. Infrastructure and AI
                                providers process requests under their own terms.
                            </dd>
                        </div>
                        <div>
                            <dt>Bring your own key</dt>
                            <dd>BYOK connects your selected provider using your key. It does not mean the context stays on your computer.</dd>
                        </div>
                        <div>
                            <dt>Local mode</dt>
                            <dd>
                                Ollama and on-device transcription support local inference after setup. Access validation, model downloads, and other
                                connected services can still need an internet connection.
                            </dd>
                        </div>
                    </dl>
                    <h2>03 / What stays on your device</h2>
                    <p>
                        Hintio stores configuration, provider credentials, preferences, and session history in its local <code>hintio-config</code>{' '}
                        folder. History can include responses, transcripts, and screen analyses. Treat this folder and any exported copies as private.
                    </p>
                    <p>
                        Microsoft Store builds protect local records with AES-256-GCM encryption and a key protected by Windows data protection. This
                        protects stored files from other Windows accounts; it does not isolate them from every program running as the same user.
                        Exported files are separate and may be unencrypted. EXE builds use local JSON files without application encryption.
                    </p>
                    <h2>04 / Your desktop controls</h2>
                    <p>
                        Settings → Privacy &amp; Data explains the data flow and provides separate controls for restoring settings and deleting local
                        data. Each asks for confirmation. Restoring settings resets preferences, shortcuts, resume text, and custom instructions;
                        session history is retained.
                    </p>
                    <p>
                        Deleting local data resets the Hintio configuration folder, including saved credentials and local history, then closes the
                        app. It does not remove exported copies or data held by an AI, sign-in, or payment provider.
                    </p>
                    <p>
                        The prepared Microsoft Store build adds affirmative cloud-processing consent and a withdrawal control in Settings that stops
                        the session and retains saved records. In the current EXE, end the session to stop capture and use its local-data controls as
                        needed. Only share third-party content with the required permission.
                    </p>
                    <h2>AI responses and reports</h2>
                    <p>
                        Hintio uses live generative AI, which can produce inaccurate or inappropriate content. Review responses before relying on
                        them. The prepared Store build adds Report response by email, which opens a draft to admin@builtbygsv.in with an excerpt for
                        review and redaction. Nothing is sent until you send the email. Feedback and reports can include information you choose to
                        provide and are used for support, safety review and response. Contact support about retention or deletion; provider records
                        are subject to the provider's policies.
                    </p>
                    <h2>Website sign-in and checkout</h2>
                    <p>
                        The website uses Supabase for Google sign-in and access-key services, and Razorpay for checkout. Those services process
                        information needed for their respective flows. Check the details shown by the service before signing in or confirming a
                        payment.
                    </p>
                    <h2>Optional usage analytics</h2>
                    <p>
                        Hintio measures product usage when analytics is enabled. It counts page visits and selected website actions, plus setup progress,
                        session milestones, duration ranges, audio modes, and feature usage on supported desktop builds. It records whether
                        onboarding context was skipped or provided. Random browser and install IDs let us see the steps each browser or install took,
                        such as visiting the download page and then completing setup. When you open hintio.tech from the desktop app, a one-time
                        random link code connects that visit to the install. When you sign in on the website, we store a keyed hash of your account
                        ID, not your email, so visits from different browsers can be grouped. Analytics excludes email addresses, IP addresses,
                        access keys, and session content such as screenshots, audio, and transcripts. You can turn it off under Analytics preferences in the website footer or
                        under Settings → Privacy &amp; Data in the desktop app. Hintio keeps analytics events for up to 90 days.
                    </p>
                    <p>
                        We use PostHog, an analytics provider, to understand how people move through the website and app. On the website it records
                        pages, clicks, scrolling, time on page, when you leave, and session recordings of the page with everything you type masked. In
                        the desktop app it records screens opened, shortcuts and features used, session length and answer counts, and error types. It
                        never records the desktop overlay's contents: no screenshots, audio, transcripts, answers, or access keys. PostHog receives your IP
                        address and uses it to estimate your approximate location. When you sign in, your account ID (not your email) joins your visits.
                        The same Analytics preferences and Settings switch turn PostHog off. If your browser sends Global Privacy Control or Do Not
                        Track, we only count page views, time on page and button clicks anonymously: nothing is stored in your browser, there is no
                        session recording, and your visits are not linked to each other, an install, or an account.
                    </p>
                    <h2>Error reports</h2>
                    <p>
                        When analytics is on, errors are reported to us so we can fix them quickly. The desktop app reports crashes and failures in
                        answers, screenshots, speech, screen or microphone capture, starting a session and checking for updates. The website reports
                        script errors and failures in sign-in, checkout, key delivery and the billing page. A report contains an error code and
                        message, a few lines of technical trace, the app version, operating system and page. Desktop reports also carry the random
                        install ID and, during a session, a session reference we use to find the licence (plan, email and key) so we can help you.
                        Access keys, tokens, email addresses, long numbers and your computer's user folder name are removed before a report is sent.
                        Reports never include transcripts, answers, prompts, screenshots, audio, resumes or file contents. Our servers also record
                        their own errors, with the licence reference where a key or session is involved. Reports are kept for 30 days. The same
                        Analytics preferences and Settings switch turn error reports off, and browsers that send Global Privacy Control or Do Not
                        Track send none.
                    </p>
                    <h2>Questions or a data request?</h2>
                    <p>
                        Email <a href={`mailto:${supportEmail}`}>{supportEmail}</a> or contact us on <a href="tel:+918438365095">8438365095</a>.
                        Describe the request without sending API keys, access keys, payment credentials, or private session content. We can help
                        identify whether the request concerns local Hintio records or a connected provider.
                    </p>
                </>
            ) : (
                <>
                    <p>
                        Choose a plan and review the current price, currency, billing terms, and payment details in the checkout before confirming
                        your purchase.
                    </p>
                    <h2>Your access key</h2>
                    <p>
                        Keep your key private. Trial access includes three sessions of up to 10 minutes and expires after 30 days. Paid access lasts
                        through its verified expiry without a fixed session-count allowance. Separately issued custom keys can have different terms.
                    </p>
                    <h2>Monthly and yearly billing</h2>
                    <p>
                        Monthly access is ₹2,049 per billing cycle and renews through Razorpay until cancelled, for up to 120 cycles. Cancel future
                        renewal through Manage my billing on the Pricing page. Access continues until the end of the verified paid period.
                        Uninstalling does not cancel billing.
                    </p>
                    <p>
                        Yearly access is ₹14,000 prepaid for 365 days, without automatic renewal. Manual yearly renewal retains remaining verified
                        paid time. Paid access has no purchased session quota or fixed active-session duration. Version 1.0.4 uses direct provider
                        connections with provider and abuse-protection limits. The upcoming gateway client applies 40 chat, 120 speech and 180 total
                        requests per minute, plus 10,000 managed AI requests per rolling 24 hours per license. Connectivity and provider availability
                        apply.
                    </p>
                    <p>
                        Cancellation stops future billing and does not itself request a refund. Contact admin@builtbygsv.in for refund requests and
                        applicable statutory rights. A full processed refund removes the corresponding access period; partial refunds retain access.
                        Review the final INR charge before authorization.
                    </p>
                </>
            )}
            <a className="hi-btn hi-btn-ink" href={support} target="_blank" rel="noreferrer">
                Contact support <ArrowUpRight size={18} />
            </a>
        </section>
    );
}

export default function MarketingSite(props: Props) {
    const [page, setPage] = useState<Page>(currentPage);
    const [analyticsChoice, setAnalyticsChoice] = useState(getAnalyticsChoice);
    const [analyticsPreferencesOpen, setAnalyticsPreferencesOpen] = useState(false);
    const lastTrackedPage = useRef<Page | null>(null);
    // Keep the link's campaign tags before in-site navigation drops them.
    useEffect(() => rememberCampaign(), []);
    const canOfferAnalytics = analyticsEnabled && !analyticsPrivacySignal();

    useEffect(() => {
        if (!canOfferAnalytics) return;
        const syncChoice = () => setAnalyticsChoice(getAnalyticsChoice());
        window.addEventListener('storage', syncChoice);
        return () => window.removeEventListener('storage', syncChoice);
    }, [canOfferAnalytics]);

    useEffect(() => {
        // Full tracking when allowed; anonymous counting only for browsers that send GPC or Do Not Track.
        startJourneyAnalytics();
        if (!canOfferAnalytics || analyticsChoice !== 'allow') {
            lastTrackedPage.current = null;
            return;
        }
        if (lastTrackedPage.current !== page) {
            lastTrackedPage.current = page;
            trackWebEvent('page_viewed', page);
        }
    }, [page, analyticsChoice, canOfferAnalytics]);

    useEffect(() => {
        captureDesktopLink();
        if (!supabase || !canOfferAnalytics || analyticsChoice !== 'allow') return;
        const { data } = supabase.auth.onAuthStateChange((_event, session) => linkAnalyticsAccount(session));
        return () => data.subscription.unsubscribe();
    }, [analyticsChoice, canOfferAnalytics]);

    const chooseAnalytics = (choice: AnalyticsChoice) => {
        saveAnalyticsChoice(choice);
        setAnalyticsChoice(choice);
        setAnalyticsPreferencesOpen(false);
    };
    useEffect(() => {
        let active = true;
        // Let Supabase finish reading the OAuth code/hash before changing the URL.
        void completeBillingReturn(
            sessionStorage,
            () => supabase?.auth.getSession() ?? Promise.resolve(),
            () => {
                if (!active) return;
                window.history.replaceState({}, '', '/access#billing');
                setPage('/access');
                requestAnimationFrame(() => document.getElementById('billing')?.scrollIntoView({ block: 'start' }));
            }
        ).catch(() => {});
        if (window.location.hash === '#billing') requestAnimationFrame(() => document.getElementById('billing')?.scrollIntoView({ block: 'start' }));
        return () => {
            active = false;
        };
    }, []);

    const [menuOpen, setMenuOpen] = useState(false);
    const mainRef = useRef<HTMLElement>(null);
    const go = (next: Page) => {
        if (window.location.pathname !== next) window.history.pushState({}, '', next);
        setPage(next);
        setMenuOpen(false);
        window.scrollTo({ top: 0, behavior: 'instant' });
        requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
    };
    useEffect(() => {
        const pop = () => {
            setPage(currentPage());
            setMenuOpen(false);
        };
        window.addEventListener('popstate', pop);
        return () => window.removeEventListener('popstate', pop);
    }, []);
    useEffect(() => {
        document.title = `Hintio — ${titles[page]}`;
        const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
        if (canonical) canonical.href = `https://www.hintio.tech${page === '/' ? '/' : page}`;
    }, [page]);
    const clickLink = (event: MouseEvent<HTMLAnchorElement>, next: Page) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        go(next);
    };
    const nav: [Page, string][] = [
        ['/workflows', 'Features'],
        ['/shortcuts', 'Shortcuts'],
        ['/get-started', 'Get started'],
        ['/download', 'Download'],
        ['/pricing', 'Pricing'],
        ['/contact', 'Contact'],
    ];
    return (
        <div className="hintio-site">
            <a className="skip-link" href="#main-content">
                Skip to content
            </a>
            <HolidayBanner onOpen={() => go('/pricing')} />
            <header className="hi-header">
                <div className="wrap hi-nav">
                    <a href="/" aria-label="Hintio home" onClick={e => clickLink(e, '/')}>
                        <Brand />
                    </a>
                    <nav aria-label="Main navigation" className={menuOpen ? 'mobile-open' : ''}>
                        {nav.map(([href, label]) => (
                            <a key={href} href={href} aria-current={page === href ? 'page' : undefined} onClick={e => clickLink(e, href)}>
                                {label}
                            </a>
                        ))}
                    </nav>
                    <Button onClick={props.onDownload}>
                        Download for Windows <ArrowUpRight size={17} />
                    </Button>
                    <button
                        className="mobile-menu-toggle"
                        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                        aria-expanded={menuOpen}
                        onClick={() => setMenuOpen(!menuOpen)}
                    >
                        {menuOpen ? <X /> : <Menu />}
                    </button>
                </div>
            </header>
            {holidayActive() && <Lights />}
            <Snow />
            <main id="main-content" ref={mainRef} tabIndex={-1}>
                {page === '/' ? (
                    <Home onDownload={props.onDownload} go={go} />
                ) : page === '/workflows' ? (
                    <Workflows go={go} />
                ) : page === '/shortcuts' ? (
                    <ShortcutsPage />
                ) : page === '/get-started' ? (
                    <GetStarted onDownload={props.onDownload} go={go} />
                ) : page === '/download' ? (
                    <DownloadPage onDownload={props.onDownload} onPreviewDownload={props.onPreviewDownload} />
                ) : page === '/contact' ? (
                    <Contact />
                ) : page === '/access' || page === '/pricing' ? (
                    <PricingPage {...props} />
                ) : (
                    <Info type={page === '/privacy' ? 'privacy' : 'terms'} />
                )}
            </main>
            <footer className="hi-footer">
                <div className="wrap">
                    <a href="/" onClick={e => clickLink(e, '/')}>
                        <Brand />
                    </a>
                    <p>AI assistance for your audio and screen.</p>
                    <div>
                        <a href="/download" onClick={e => clickLink(e, '/download')}>
                            Download
                        </a>
                        <a href="/contact" onClick={e => clickLink(e, '/contact')}>
                            Contact
                        </a>
                        <a href="/privacy" onClick={e => clickLink(e, '/privacy')}>
                            Privacy & data
                        </a>
                        <a href="/terms" onClick={e => clickLink(e, '/terms')}>
                            Billing & access terms
                        </a>
                        {canOfferAnalytics && (
                            <button className="analytics-preferences-link" onClick={() => setAnalyticsPreferencesOpen(open => !open)}>
                                Analytics preferences
                            </button>
                        )}
                    </div>
                </div>
            </footer>
            {canOfferAnalytics && analyticsPreferencesOpen && (
                <aside className="analytics-preferences" aria-label="Usage analytics preferences">
                    <p>Product analytics is {analyticsChoice === 'allow' ? 'on' : 'off'} for this browser.</p>
                    <div>
                        <button className="hi-btn hi-btn-outline" onClick={() => chooseAnalytics('decline')}>Turn off</button>
                        <button className="hi-btn hi-btn-ink" onClick={() => chooseAnalytics('allow')}>Turn on</button>
                    </div>
                </aside>
            )}
        </div>
    );
}

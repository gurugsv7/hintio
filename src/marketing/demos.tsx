import { useEffect, useState, type ReactNode } from 'react';
import {
    ArrowRight,
    Check,
    ChevronDown,
    Copy,
    Download,
    FileText,
    MessageSquare,
    Mic,
    Monitor,
    Pause,
    Play,
    Plus,
    RotateCcw,
    Settings,
    Volume2,
} from 'lucide-react';
import { useOnScreen, useReducedMotion } from '../lib/browserState';
import { audioModes, historySessions, profileExamples, scenes, studentCases, transcriptLine, type DemoCase, type SceneId } from './demoContent';
import { Answer, Button, DesktopWindow, Keycaps, Waveform, Words } from './ui';

const sceneIcons = { listen: Mic, screen: Monitor, type: MessageSquare } satisfies Record<SceneId, typeof Mic>;
const sceneLength = 7500;

// Reserves the height of the tallest example, so changing it never moves the page.
function Stage({ all, children }: { all: { question: string; points: string[] }[]; children: ReactNode }) {
    return (
        <div className="demo-stage">
            {all.map(item => (
                <div className="demo-sizer" aria-hidden="true" key={item.question}>
                    <h3>{item.question}</h3>
                    <ul>
                        {item.points.map(point => (
                            <li key={point}>
                                <span>{point}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            ))}
            <div className="demo-current">{children}</div>
        </div>
    );
}

export function Tools({ children }: { children: ReactNode }) {
    return (
        <aside className="desktop-tools">
            {children}
            <span aria-hidden="true">
                <Settings />
            </span>
        </aside>
    );
}

function SceneCard({ id }: { id: SceneId }) {
    if (id === 'listen')
        return (
            <>
                <div>
                    <strong>
                        <i />
                        Live transcript
                    </strong>
                    <span>
                        <Words text={transcriptLine} step={0.07} />
                    </span>
                </div>
                <Waveform />
            </>
        );
    if (id === 'screen')
        return (
            <>
                <div>
                    <strong>
                        <Monitor size={15} /> Screenshot
                    </strong>
                    <code>for i in range(len(marks) + 1):</code>
                    <code className="code-error">IndexError: list index out of range</code>
                </div>
                <i className="scan-line" aria-hidden="true" />
            </>
        );
    return (
        <>
            <div>
                <strong>
                    <FileText size={15} /> Resume.pdf
                </strong>
                <span>Added as background for this answer</span>
            </div>
            <Check className="card-check" size={26} aria-hidden="true" />
        </>
    );
}

// The hero window: plays three short examples and stops as soon as someone picks one, pauses it or scrolls past.
export function LiveDemo({ scene, onScene }: { scene: SceneId; onScene: (scene: SceneId) => void }) {
    // auto: moves on by itself. picked: stays on the chosen example. paused: nothing moves.
    const [mode, setMode] = useState<'auto' | 'picked' | 'paused'>('auto');
    const [ref, visible] = useOnScreen<HTMLDivElement>(0.3);
    const reduced = useReducedMotion();
    const current = scenes.find(item => item.id === scene)!;
    useEffect(() => {
        if (mode !== 'auto' || !visible || reduced) return;
        const timer = setInterval(() => {
            if (!document.hidden) onScene(scenes[(scenes.findIndex(item => item.id === scene) + 1) % scenes.length].id);
        }, sceneLength);
        return () => clearInterval(timer);
    }, [mode, visible, reduced, scene, onScene]);
    return (
        <div className="hero-product" ref={ref} data-paused={mode === 'paused' || undefined} role="group" aria-label="Example Hintio session">
            <span className="yellow-offset offset-top" />
            <span className="yellow-offset offset-bottom" />
            <DesktopWindow className="shared-window">
                <div className="desktop-body">
                    <Tools>
                        {scenes.map(item => {
                            const Icon = sceneIcons[item.id];
                            return (
                                <button
                                    type="button"
                                    key={item.id}
                                    aria-label={`Show the ${item.tab.toLowerCase()} example`}
                                    aria-pressed={item.id === scene}
                                    onClick={() => {
                                        setMode('picked');
                                        onScene(item.id);
                                    }}
                                >
                                    <Icon />
                                </button>
                            );
                        })}
                    </Tools>
                    <div className="desktop-answer">
                        <div className="listening">
                            <i /> <span key={scene}>{current.status}</span>
                        </div>
                        <Stage all={scenes}>
                            <Answer key={scene} question={current.question} points={current.points} start={0.55} />
                        </Stage>
                        <div className="preview-input">
                            {scene === 'type' ? (
                                <span className="typed-line" key="typed">
                                    {current.question}
                                </span>
                            ) : (
                                <span>Ask a follow-up…</span>
                            )}
                            <kbd>Ctrl + Alt + Enter</kbd>
                        </div>
                    </div>
                </div>
            </DesktopWindow>
            <div className="transcript-float" key={`card-${scene}`}>
                <SceneCard id={scene} />
            </div>
            <div className="preview-caption">
                <span>Example session</span>
                {!reduced && (
                    <button type="button" onClick={() => setMode(mode === 'paused' ? 'auto' : 'paused')}>
                        {mode === 'paused' ? <Play size={13} /> : <Pause size={13} />} {mode === 'paused' ? 'Play' : 'Pause'}
                    </button>
                )}
            </div>
        </div>
    );
}

// A still window with one example answer.
export function AnswerWindow({ question, points, label, className = '' }: { question: string; points: string[]; label?: string; className?: string }) {
    return (
        <DesktopWindow className={`compact-preview ${className}`} label={label}>
            <div className="desktop-body">
                <Tools>
                    {Object.entries(sceneIcons).map(([id, Icon]) => (
                        <span key={id} className={id === 'listen' ? 'selected' : ''} aria-hidden="true">
                            <Icon />
                        </span>
                    ))}
                </Tools>
                <div className="desktop-answer">
                    <div className="listening">
                        <i /> Listening to the audio you selected
                    </div>
                    <Answer question={question} points={points} />
                    <div className="preview-input">
                        <span>Ask a follow-up…</span>
                        <kbd>Ctrl + Alt + Enter</kbd>
                    </div>
                </div>
            </div>
        </DesktopWindow>
    );
}

export function ProfileDemo() {
    const [name, setName] = useState(profileExamples[0].name);
    const current = profileExamples.find(item => item.name === name)!;
    return (
        <div className="workflow-preview">
            <DesktopWindow className="compact-preview shared-window" label={name}>
                <div className="desktop-body">
                    <div className="desktop-answer">
                        <div className="listening">
                            <i /> <span key={name}>{current.gives}</span>
                        </div>
                        <Stage all={profileExamples}>
                            <Answer key={name} question={current.question} points={current.points} />
                        </Stage>
                    </div>
                </div>
            </DesktopWindow>
            <div className="profile-tags" role="group" aria-label="Choose a session profile">
                {profileExamples.map(item => (
                    <button type="button" key={item.name} aria-pressed={item.name === name} onClick={() => setName(item.name)}>
                        {item.name}
                    </button>
                ))}
            </div>
        </div>
    );
}

// Pick a situation on the left; see what Hintio gets and what comes back on the right.
export function CaseDemo({ cases, label }: { cases: DemoCase[]; label: string }) {
    const [id, setId] = useState(cases[0].id);
    const current = cases.find(item => item.id === id)!;
    return (
        <div className="student-demo">
            <div className="student-tabs" role="group" aria-label={label}>
                {cases.map(item => (
                    <button type="button" key={item.id} aria-pressed={item.id === id} onClick={() => setId(item.id)}>
                        <span>{item.title}</span>
                        <ArrowRight size={22} aria-hidden="true" />
                    </button>
                ))}
            </div>
            <div className="student-panel" aria-live="polite">
                <div className={`student-give student-give-${current.kind}`} key={`give-${id}`}>
                    <span>You give it</span>
                    <strong>{current.give}</strong>
                    <p>{current.kind === 'audio' ? <Words text={current.evidence} step={0.05} /> : current.evidence}</p>
                    {current.kind === 'audio' && <Waveform />}
                    {current.kind === 'chart' && (
                        <span className="mini-chart" aria-hidden="true">
                            {[42, 45, 31, 47].map(value => (
                                <i key={value} style={{ height: value }} />
                            ))}
                        </span>
                    )}
                    {(current.kind === 'code' || current.kind === 'chart') && <i className="scan-line" aria-hidden="true" />}
                </div>
                <DesktopWindow className="compact-preview" label="answer">
                    <div className="desktop-body">
                        <div className="desktop-answer">
                            <Stage all={cases}>
                                <Answer key={id} question={current.question} points={current.points} start={0.35} />
                            </Stage>
                        </div>
                    </div>
                </DesktopWindow>
                <p className="demo-note">Written examples. Real answers depend on your audio, screenshot and background, and can be wrong.</p>
            </div>
        </div>
    );
}

export function StudentDemo() {
    return <CaseDemo cases={studentCases} label="Choose a study example" />;
}

const shots = [
    <pre key="code">{'const res = await fetch(url);\nconst data = await res.json();\nshow(data.students);'}</pre>,
    <div className="mock-status" key="status">
        <b>401</b>
        <span>GET /api/students</span>
    </div>,
    <div className="mock-diagram" key="diagram">
        <span>App</span>
        <span>Login</span>
        <span>API</span>
    </div>,
];

export function ScreenshotDemo() {
    const [count, setCount] = useState(3);
    const [touched, setTouched] = useState(false);
    const [ref, visible] = useOnScreen<HTMLDivElement>(0.5);
    const reduced = useReducedMotion();
    // Shows the three captures once when the section first comes into view.
    useEffect(() => {
        if (!visible || touched || reduced) return;
        setTouched(true);
        setCount(0);
    }, [visible, touched, reduced]);
    const [auto, setAuto] = useState(true);
    useEffect(() => {
        if (!touched || !auto || count >= 3) return;
        const timer = setTimeout(() => setCount(count + 1), count === 0 ? 350 : 750);
        return () => clearTimeout(timer);
    }, [touched, auto, count]);
    const done = count === 3;
    return (
        <div ref={ref}>
            <div className="preview-pair">
                <div className="screenshot-stack" role="img" aria-label={`${count} of 3 screenshots added: code, a 401 response and a request diagram`}>
                    {shots.map((shot, i) => (
                        <div className={`screen-piece screen-piece-${i + 1}`} data-added={i < count || undefined} key={i}>
                            <b>{i + 1}</b>
                            <div className="screen-dots">● ● ●</div>
                            {shot}
                        </div>
                    ))}
                </div>
                <ArrowRight className="connector" aria-hidden="true" />
                <DesktopWindow className="compact-preview" label="screenshots">
                    <div className="desktop-body">
                        <div className="desktop-answer">
                            <div className="listening">
                                <i /> <span key={count}>{done ? 'Third screenshot added. Sent.' : `${count} of 3 screenshots added`}</span>
                            </div>
                            <Stage all={[{ question: 'Why is the student list empty?', points: ['The server answered 401: not signed in.', 'The request goes out before login finishes.', 'Wait for the login, then ask for the list.'] }]}>
                                {done && (
                                    <Answer
                                        question="Why is the student list empty?"
                                        points={['The server answered 401: not signed in.', 'The request goes out before login finishes.', 'Wait for the login, then ask for the list.']}
                                        start={0.25}
                                    />
                                )}
                            </Stage>
                        </div>
                    </div>
                </DesktopWindow>
            </div>
            <div className="shot-controls">
                <Keycaps keys={['Ctrl', 'Shift', 'Enter']} />
                <Button
                    tone="ink"
                    onClick={() => {
                        setTouched(true);
                        setAuto(false);
                        setCount(done ? 0 : count + 1);
                    }}
                >
                    {done ? 'Start again' : 'Add a screenshot'} {done ? <RotateCcw size={17} /> : <Plus size={18} />}
                </Button>
                <p>The third screenshot sends the set. Two also send by themselves after 20 seconds.</p>
            </div>
        </div>
    );
}

export function MeetingContextPreview() {
    return (
        <DesktopWindow label="AI Context" className="context-preview">
            <div className="context-fields">
                <label>
                    Session profile
                    <span>
                        Negotiation <ChevronDown size={16} />
                    </span>
                </label>
                <label>
                    Custom instructions
                    <span className="textarea-look">
                        Website, five pages: ₹40,000. First draft in two weeks, then one week for changes. A lower price means fewer pages.
                    </span>
                </label>
                <p>These details guide the AI’s responses.</p>
            </div>
        </DesktopWindow>
    );
}

export function ContextPreview() {
    return (
        <DesktopWindow label="AI Context" className="context-preview">
            <div className="context-fields">
                <label>
                    Session profile
                    <span>
                        Technical Interview <ChevronDown size={16} />
                    </span>
                </label>
                <label>
                    Resume
                    <span>
                        <FileText size={16} /> Resume.pdf <small>Loaded</small>
                        <Check size={16} />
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

export function HistoryDemo() {
    const [index, setIndex] = useState(0);
    const session = historySessions[index];
    return (
        <DesktopWindow label="History" className="history-preview">
            <div className="history-body">
                <aside role="group" aria-label="Example sessions">
                    <strong>Sessions</strong>
                    {historySessions.map((item, i) => (
                        <button type="button" key={item.name} aria-pressed={i === index} onClick={() => setIndex(i)}>
                            {item.name}
                            <small>{item.when}</small>
                        </button>
                    ))}
                </aside>
                <div>
                    <div className="history-tabs" aria-hidden="true">
                        <span>Conversation</span>
                        <span>Screen analysis</span>
                        <Copy size={16} />
                        <Download size={16} />
                    </div>
                    <div className="history-entry" key={index}>
                        <h4>{session.question}</h4>
                        {session.lines.map(line => (
                            <p key={line}>{line}</p>
                        ))}
                    </div>
                </div>
            </div>
        </DesktopWindow>
    );
}

export function AudioPicker({ modes = audioModes }: { modes?: typeof audioModes }) {
    const [index, setIndex] = useState(0);
    const mode = modes[index];
    return (
        <div className="audio-preview">
            <div className="audio-modes" role="group" aria-label="Audio source">
                {modes.map((item, i) => (
                    <button type="button" key={item.name} aria-pressed={i === index} onClick={() => setIndex(i)}>
                        {i === index ? <Check size={18} /> : <Volume2 size={18} />}
                        {item.name}
                    </button>
                ))}
            </div>
            <div className="audio-lanes" aria-hidden="true">
                <div data-on={mode.speaker || undefined}>
                    <span>Other side</span>
                    <Waveform quiet={!mode.speaker} />
                </div>
                <div data-on={mode.mic || undefined}>
                    <span>You</span>
                    <Waveform quiet={!mode.mic} />
                </div>
            </div>
            <p aria-live="polite">{mode.hears}</p>
        </div>
    );
}

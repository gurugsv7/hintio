import { ArrowRight, ArrowUpRight, CheckCircle2, KeyRound, Monitor } from 'lucide-react';
import { productionRelease } from '../lib/productionRelease';
import { profileExamples } from './demoContent';
import { AnswerWindow, AudioPicker, ContextPreview } from './demos';
import Closing from './Closing';
import FAQ from './FAQ';
import { setupQuestions } from './faqs';
import { Button, DesktopWindow } from './ui';

const steps = [
    ['install', 'Install'],
    ['context', 'Set context'],
    ['activate', 'Activate'],
    ['ask', 'Ask'],
];

export default function GetStartedPage({ onDownload }: { onDownload: () => void }) {
    return (
        <>
            <section className="wrap page-hero getting-hero">
                <span className="eyebrow">The quick-start guide</span>
                <h1>
                    Set up Hintio.
                    <br />
                    <mark>Start a session.</mark>
                </h1>
                <p>Install the Windows app, get an access key, then choose the audio and screen input you want to use.</p>
                <ol className="setup-progress" aria-label="Setup steps">
                    {steps.map(([id, step], i) => (
                        <li key={id}>
                            <a href={`#${id}`}>
                                <b>{i + 1}</b>
                                {step}
                            </a>
                            {i < 3 && <ArrowRight size={20} aria-hidden="true" />}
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
            <section className="wrap setup-step" id="install">
                <div className="setup-copy">
                    <b className="step-index">1</b>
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
            <section className="wrap setup-step" id="context">
                <div className="setup-copy">
                    <b className="step-index">2</b>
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
                        {profileExamples.map(({ name }) => (
                            <span key={name}>{name}</span>
                        ))}
                    </div>
                </div>
                <ContextPreview />
            </section>
            <section className="yellow-section" id="activate">
                <div className="wrap setup-step">
                    <div className="setup-copy">
                        <b className="step-index">3</b>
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
            <section className="dark-section" id="ask">
                <div className="wrap setup-step">
                    <div className="setup-copy">
                        <b className="step-index">4</b>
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
                    <AudioPicker />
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
                <AnswerWindow question={profileExamples[0].question} points={profileExamples[0].points} label="Exam Prep" />
            </section>
            <FAQ items={setupQuestions} title="If something doesn’t work." />
            <Closing title="Install Hintio. Start your first session." action="View all shortcuts" />
        </>
    );
}

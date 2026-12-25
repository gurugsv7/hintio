import { useState } from 'react';
import { ArrowUpRight, Download, KeyRound, Mic, Monitor, Play } from 'lucide-react';
import { productionRelease } from '../lib/productionRelease';
import { scenes, type SceneId } from './demoContent';
import { AudioPicker, ContextPreview, LiveDemo, StudentDemo } from './demos';
import FAQ from './FAQ';
import { homeQuestions } from './faqs';
import SendToLaptop from './SendToLaptop';
import { Button, PageLink } from './ui';

export default function HomePage({ onDownload }: { onDownload: () => void }) {
    const [scene, setScene] = useState<SceneId>('listen');
    const trials = productionRelease.freeTrialsEnabled;
    return (
        <>
            <section className="hi-hero wrap">
                <div className="hero-copy">
                    <span className="eyebrow">AI voice & screen assistant for students</span>
                    <h1>
                        <span className="sr-only">AI help for lectures, code and interviews</span>
                        <span aria-hidden="true">
                            AI help for
                            <br />
                            <mark key={scene}>{scenes.find(item => item.id === scene)!.headline}</mark>
                        </span>
                    </h1>
                    <p>
                        Hintio transcribes the audio you pick, reads the screenshots you take and answers the questions you type. It sits in a small window on
                        your Windows PC.
                    </p>
                    <div className="hero-actions">
                        <Button tone="ink" to="/pricing">
                            {trials ? 'View plans & free trial' : 'View plans'} <ArrowUpRight size={19} />
                        </Button>
                        <Button tone="outline" to="/workflows">
                            <Play size={16} /> See how it works
                        </Button>
                    </div>
                    <span className="micro-copy">{trials ? 'Three free sessions. No card needed.' : 'For Windows. Activate with a key.'}</span>
                    <SendToLaptop />
                </div>
                <LiveDemo scene={scene} onScene={setScene} />
            </section>
            <section className="feature-band">
                <div className="wrap">
                    <h2>
                        Select audio.
                        <br />
                        Get AI replies.
                    </h2>
                    <div className="band-mic">
                        <Mic />
                        <strong>
                            Live
                            <br />
                            transcription
                        </strong>
                    </div>
                    <div className="band-screen">
                        <Monitor />
                        <strong>
                            Screen
                            <br />
                            analysis
                        </strong>
                    </div>
                    <div className="band-key">
                        <KeyRound />
                        <strong>
                            Copy your
                            <br />
                            access key
                        </strong>
                    </div>
                </div>
            </section>
            <section className="wrap student-story">
                <header>
                    <h2>
                        For the part
                        <br />
                        you didn’t get.
                    </h2>
                    <p>Pick what you’re stuck on. See what you give Hintio and what comes back.</p>
                </header>
                <StudentDemo />
                <PageLink to="/students" className="text-link">
                    More ways to study with Hintio <ArrowUpRight />
                </PageLink>
            </section>
            <section className="dark-section">
                <div className="wrap audio-story">
                    <div>
                        <h2>
                            You choose
                            <br />
                            what it hears.
                        </h2>
                        <p>Pick one source before you start. Ask the other people first if you’re going to transcribe them.</p>
                    </div>
                    <AudioPicker />
                </div>
            </section>
            <section className="product-story wrap">
                <div>
                    <h2>
                        Add your resume.
                        <br />
                        Guide the answer.
                    </h2>
                    <p>
                        Import a PDF or DOCX resume, choose a session profile, and add your own instructions. Hintio includes this background when it generates
                        responses.
                    </p>
                    <PageLink to="/workflows" className="text-link">
                        Explore the features <ArrowUpRight />
                    </PageLink>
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
                            <b>1</b>
                            <div>
                                <h3>Install the Windows app.</h3>
                                <p>Use the complete installer and check that Hintio opens on your PC.</p>
                            </div>
                        </li>
                        <li>
                            <b>2</b>
                            <div>
                                <h3>Set up your session.</h3>
                                <p>Choose a profile and add the background the AI should use.</p>
                            </div>
                        </li>
                        <li>
                            <b>3</b>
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
                    <h2>
                        Test the assistant
                        <br />
                        on your own PC.
                    </h2>
                    <p>
                        {trials
                            ? 'Try three sessions of up to 10 minutes each. Monthly and yearly plans add paid access to the same voice, screenshot and text features.'
                            : 'Monthly and yearly plans give you the same voice, screenshot and text features. Check that Hintio opens on your PC before you buy.'}
                    </p>
                    <div className="hero-actions">
                        <Button to="/pricing">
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
            <FAQ items={homeQuestions} />
        </>
    );
}

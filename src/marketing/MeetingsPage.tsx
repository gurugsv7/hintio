import { ArrowUpRight, Download } from 'lucide-react';
import { productionRelease } from '../lib/productionRelease';
import { meetingAudioModes, meetingCases } from './demoContent';
import { AudioPicker, CaseDemo, MeetingContextPreview } from './demos';
import FAQ from './FAQ';
import { meetingQuestions } from './faqs';
import SendToLaptop from './SendToLaptop';
import { Button, Keycaps, PageLink } from './ui';

export default function MeetingsPage({ onDownload }: { onDownload: () => void }) {
    const trials = productionRelease.freeTrialsEnabled;
    return (
        <>
            <section className="wrap page-hero students-hero">
                <span className="eyebrow">For freelancers, founders and sales people</span>
                <h1>
                    They ask. You get
                    <br />
                    <mark>a reply on screen.</mark>
                </h1>
                <p>
                    Hintio is a meeting helper for client calls. It hears the question and puts a reply in a small window on your Windows PC while they’re still on
                    the call.
                </p>
                <div className="hero-actions">
                    <Button tone="ink" onClick={onDownload}>
                        {trials ? 'Start the free trial' : 'Download for Windows'} <Download size={18} />
                    </Button>
                    <Button tone="outline" to="/pricing">
                        Compare plans <ArrowUpRight size={18} />
                    </Button>
                </div>
                <span className="micro-copy">
                    {trials ? 'Three free sessions, up to 10 minutes each. No card needed. Windows only.' : 'Windows only. Activate with a key.'}
                </span>
                <SendToLaptop />
            </section>
            <section className="wrap student-story student-story-first">
                <CaseDemo cases={meetingCases} label="Choose a client call example" />
            </section>
            <section className="dark-section">
                <div className="wrap audio-story">
                    <div>
                        <h2>
                            You choose
                            <br />
                            what it hears.
                        </h2>
                        <p>Pick one setting before the call. Whichever you pick, ask the people on the call first.</p>
                    </div>
                    <AudioPicker modes={meetingAudioModes} />
                </div>
            </section>
            <section className="product-story wrap">
                <div>
                    <h2>
                        Add your price
                        <br />
                        and dates first.
                    </h2>
                    <p>
                        Open AI Context before the call. Choose a profile, then write your price, your dates and what’s included under Custom instructions. The reply
                        can use them.
                    </p>
                    <PageLink to="/workflows" className="text-link">
                        Explore the features <ArrowUpRight />
                    </PageLink>
                </div>
                <MeetingContextPreview />
            </section>
            <section className="dark-section">
                <div className="wrap study-guide">
                    <h2>
                        Set it up for
                        <br />
                        your kind of call.
                    </h2>
                    <article>
                        <h3>Freelancers: price and scope</h3>
                        <p>
                            Choose the Negotiation profile and add your price, your dates and what you won’t do for less. When the client starts a question, press{' '}
                            <Keycaps keys={['F9']} />. Press it again when they finish, and Hintio answers that question.
                        </p>
                    </article>
                    <article>
                        <h3>Founders: updates and numbers</h3>
                        <p>
                            Choose Business Meeting. When someone asks about a slide or a chart, press <Keycaps keys={['Ctrl', 'Enter']} /> and Hintio reads your
                            screen. Check the numbers before you say them.
                        </p>
                    </article>
                    <article>
                        <h3>Sales: product questions</h3>
                        <p>
                            Choose Sales Call and add what your product does, what it costs and what it can’t do. To ask something yourself during the call, type it
                            and press <Keycaps keys={['Ctrl', 'Alt', 'Enter']} />.
                        </p>
                    </article>
                </div>
            </section>
            <section className="yellow-section">
                <div className="wrap study-rules">
                    <h2>
                        Ask them first.
                        <br />
                        Check the reply.
                    </h2>
                    <ul>
                        <li>Tell everyone on the call that you’re using an AI assistant, and get their permission.</li>
                        <li>Check your client’s or employer’s rules on AI tools.</li>
                        <li>Read the reply before you say it. AI can be confidently wrong.</li>
                        <li>
                            Audio and screenshots go to online AI services. The <PageLink to="/privacy">privacy page</PageLink> lists them.
                        </li>
                    </ul>
                </div>
            </section>
            <FAQ items={meetingQuestions} title="Before your next call." />
            <section className="wrap closing">
                <h2>Try it on a practice call.</h2>
                <div className="hero-actions">
                    <Button tone="outline" to="/get-started">
                        Read the setup guide <ArrowUpRight size={18} />
                    </Button>
                    <Button to="/download">
                        Go to the download page <Download size={17} />
                    </Button>
                </div>
            </section>
        </>
    );
}

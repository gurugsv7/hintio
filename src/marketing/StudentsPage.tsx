import { ArrowUpRight, Download } from 'lucide-react';
import { productionRelease } from '../lib/productionRelease';
import { StudentDemo } from './demos';
import FAQ from './FAQ';
import { studentQuestions } from './faqs';
import { Button, Keycaps, PageLink } from './ui';

export default function StudentsPage({ onDownload }: { onDownload: () => void }) {
    return (
        <>
            <section className="wrap page-hero students-hero">
                <h1>
                    Study with help
                    <br />
                    <mark>on your screen.</mark>
                </h1>
                <p>
                    Hintio is a small window on your Windows PC. It can follow the class you’re listening to, read the error you’re stuck on and explain a topic
                    while you revise.
                </p>
                <div className="hero-actions">
                    <Button tone="ink" onClick={onDownload}>
                        {productionRelease.freeTrialsEnabled ? 'Start the free trial' : 'Download for Windows'} <Download size={18} />
                    </Button>
                    <Button tone="outline" to="/pricing">
                        Compare plans <ArrowUpRight size={18} />
                    </Button>
                </div>
            </section>
            <section className="wrap student-story student-story-first">
                <StudentDemo />
            </section>
            <section className="dark-section">
                <div className="wrap study-guide">
                    <h2>Three ways to set it up.</h2>
                    <article>
                        <h3>In an online lecture</h3>
                        <p>
                            Choose Speaker Only so Hintio hears the lecturer and not you. When a question comes up, press <Keycaps keys={['F9']} /> as it starts and
                            again as it ends. Afterwards, open History to read the transcript and answers again, or save an export for your notes.
                        </p>
                    </article>
                    <article>
                        <h3>In a coding lab or assignment</h3>
                        <p>
                            Choose No Audio. Press <Keycaps keys={['Ctrl', 'Enter']} /> to ask about what’s on screen. If the code, the error and the instructions
                            are in different windows, add each one with <Keycaps keys={['Ctrl', 'Shift', 'Enter']} /> and Hintio reads up to three together.
                        </p>
                    </article>
                    <article>
                        <h3>Before a placement interview</h3>
                        <p>
                            Import your resume and choose the Job Interview or Technical Interview profile. Ask a friend to play the interviewer, or type the
                            questions yourself. Practise until you can answer without the window open.
                        </p>
                    </article>
                </div>
            </section>
            <section className="yellow-section">
                <div className="wrap study-rules">
                    <h2>
                        Keep it fair.
                        <br />
                        Keep it yours.
                    </h2>
                    <ul>
                        <li>Check your college’s rules on AI tools before you use Hintio for graded work.</li>
                        <li>Ask your lecturer or classmates before you transcribe them.</li>
                        <li>Check the answer against your notes. AI can be confidently wrong.</li>
                        <li>
                            Know what leaves your PC. The <PageLink to="/privacy">privacy page</PageLink> lists it.
                        </li>
                    </ul>
                </div>
            </section>
            <FAQ items={studentQuestions} title="Questions students ask." />
            <section className="wrap closing">
                <h2>Try it on your next problem set.</h2>
                <div className="hero-actions">
                    <Button tone="outline" to="/get-started">
                        Read the setup guide <ArrowUpRight size={18} />
                    </Button>
                    <Button onClick={onDownload}>
                        Download for Windows <Download size={17} />
                    </Button>
                </div>
            </section>
        </>
    );
}

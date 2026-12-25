import { ArrowRight, Monitor } from 'lucide-react';
import { AnswerWindow, ContextPreview, HistoryDemo, ProfileDemo, ScreenshotDemo } from './demos';
import Closing from './Closing';
import { Keycaps } from './ui';

export default function FeaturesPage() {
    return (
        <>
            <section className="wrap workflow-hero page-hero">
                <div>
                    <span className="eyebrow">What the desktop app does</span>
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
                        Ask about a class, code or document.
                    </p>
                </div>
                <ProfileDemo />
            </section>
            <section className="dark-section workflow-context">
                <div className="wrap">
                    <h2>Answers with your background.</h2>
                    <div className="preview-pair">
                        <ContextPreview />
                        <ArrowRight className="connector" aria-hidden="true" />
                        <AnswerWindow
                            label="Technical Interview"
                            question="How would you build this sign-up form?"
                            points={['Give every field a visible label.', 'Announce errors and focus the first one.', 'Test the whole form with only a keyboard.']}
                        />
                    </div>
                    <p className="center-copy">Add a PDF or DOCX resume, your interview domain, and your own instructions before you start.</p>
                </div>
            </section>
            <section className="wrap screenshot-story">
                <h2>Ask about your screenshots.</h2>
                <p>Ask about code, an error, a chart or a document. Combine up to three screenshots when the question needs more than one image.</p>
                <ScreenshotDemo />
                <div className="hint-strip">
                    <Monitor size={20} />
                    <span>
                        One screen is enough? Press <Keycaps keys={['Ctrl', 'Enter']} /> during a live session. To send two early, press{' '}
                        <Keycaps keys={['Ctrl', 'Shift', 'F']} />
                    </span>
                </div>
            </section>
            <section className="yellow-section">
                <div className="wrap scenario-band">
                    <h2>
                        Classes.
                        <br />
                        Interviews.
                        <br />
                        Presentations.
                    </h2>
                    <div>
                        <p>
                            <strong>Exam Prep</strong>
                            <br />
                            Work through a practice question and see the method.
                        </p>
                        <p>
                            <strong>Job + Technical Interview</strong>
                            <br />
                            Practise answers that use your own resume.
                        </p>
                        <p>
                            <strong>Presentation + Business Meeting</strong>
                            <br />
                            Rephrase a point or compare options before you respond.
                        </p>
                    </div>
                </div>
            </section>
            <section className="dark-section">
                <div className="wrap history-story">
                    <h2>Review saved responses.</h2>
                    <HistoryDemo />
                    <p className="center-copy">Open History to review saved responses, transcripts and screen analyses. Copy text or save a separate export.</p>
                </div>
            </section>
            <Closing title="Learn the controls. Try a session." action="Explore shortcuts" />
        </>
    );
}

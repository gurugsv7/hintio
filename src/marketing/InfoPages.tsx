import { ArrowUpRight } from 'lucide-react';
import { productionRelease } from '../lib/productionRelease';
import { Button } from './ui';

const support = 'https://wa.me/918438365095';
const supportEmail = 'admin@builtbygsv.in';

export function NotFoundPage() {
    return (
        <section className="wrap page-hero not-found">
            <h1>
                This page
                <br />
                <mark>isn’t here.</mark>
            </h1>
            <p>The link may be old or mistyped. Try one of these.</p>
            <div className="hero-actions">
                <Button tone="ink" to="/">
                    Go to the home page <ArrowUpRight size={18} />
                </Button>
                <Button tone="outline" to="/workflows">
                    See the features
                </Button>
                <Button tone="outline" to="/pricing">
                    Compare plans
                </Button>
            </div>
        </section>
    );
}

export function ContactPage() {
    return (
        <section className="wrap contact-page page-hero">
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
export function InfoPage({ type }: { type: 'privacy' | 'terms' }) {
    return (
        <section className="wrap info-page page-hero">
            <h1>{type === 'privacy' ? 'Audio, screenshots\n& your data.' : 'Plans, payments\n& access keys.'}</h1>
            {type === 'privacy' ? (
                <>
                    <p className="info-lead">
                        See what the Windows app captures, where AI requests are sent, what is saved on your device, and how to remove it.
                    </p>
                    <div className="information-note">
                        This page describes the current Windows release, {productionRelease.version}, and this website. AI, sign-in and payment providers also
                        process data under their own terms.
                    </div>
                    <h2>What enters a session</h2>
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
                    <h2>Where processing happens</h2>
                    <dl className="processing-list">
                        <div>
                            <dt>Answers</dt>
                            <dd>
                                Session context goes through Hintio’s server gateway to OpenAI. It can include transcripts, screenshots, typed questions, resume text
                                and custom instructions.
                            </dd>
                        </div>
                        <div>
                            <dt>Speech</dt>
                            <dd>
                                The audio you select goes through the same gateway to Groq for transcription. If Groq cannot transcribe it, Cloudflare is used
                                instead. Speech from everyone on the call can be transcribed.
                            </dd>
                        </div>
                        <div>
                            <dt>On your PC</dt>
                            <dd>
                                Hintio has no offline mode. The gateway keeps access and usage counters, not the content of your requests. Older versions connect
                                differently, so keep the app up to date.
                            </dd>
                        </div>
                    </dl>
                    <h2>What stays on your device</h2>
                    <p>
                        Hintio stores its settings, your access key, preferences and session history in its local <code>hintio-config</code> folder. History can
                        include responses, transcripts and screen analyses. Treat this folder and any exported copies as private.
                    </p>
                    <p>
                        The Windows installer version saves these as local JSON files without application encryption. Anyone who can open your Windows account can
                        read them.
                    </p>
                    <h2>Your desktop controls</h2>
                    <p>
                        Settings → Privacy &amp; Data explains the data flow and provides separate controls for restoring settings and deleting local
                        data. Each asks for confirmation. Restoring settings resets preferences, shortcuts, resume text, and custom instructions;
                        session history is retained.
                    </p>
                    <p>
                        Deleting local data resets the Hintio configuration folder, including saved credentials and local history, then closes the
                        app. It does not remove exported copies or data held by an AI, sign-in, or payment provider.
                    </p>
                    <p>End the session to stop capture. Only share other people’s content when you have their permission.</p>
                    <h2>AI responses and reports</h2>
                    <p>
                        Hintio uses live generative AI, which can produce inaccurate or inappropriate content. Review responses before relying on them. To report a
                        response, email <a href={`mailto:${supportEmail}`}>{supportEmail}</a> with a short excerpt and remove anything private first. We use reports
                        for support and safety review. Contact support about keeping or deleting them.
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
                        paid time. Paid access has no purchased session quota or fixed active-session duration. To protect the service, each
                        licence can make up to 40 answer, 120 speech and 180 total requests per minute, and 10,000 AI requests in any 24 hours. Connectivity and provider availability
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


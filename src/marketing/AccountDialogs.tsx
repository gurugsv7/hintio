import type { Plan } from '../lib/holiday';
import { useId, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, ArrowUpRight, Check, Copy, Download, Loader2, X } from 'lucide-react';

function Wordmark() {
    return (
        <span className="account-brand">
            Hintio
            <img src="/favicon.svg" width={24} height={24} alt="" />
        </span>
    );
}

function DialogFrame({
    open,
    title,
    description,
    label,
    onClose,
    children,
    footer,
    tone = 'standard',
}: {
    open: boolean;
    title: string;
    description?: string;
    label: string;
    onClose?: () => void;
    children: ReactNode;
    footer?: ReactNode;
    tone?: 'standard' | 'key';
}) {
    const titleId = useId();
    const descriptionId = useId();
    const reducedMotion = useReducedMotion();
    return (
        <AnimatePresence>
            {open && (
                <div className="account-layer">
                    <motion.div
                        className="account-scrim"
                        aria-hidden="true"
                        onClick={onClose}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.16 }}
                    />
                    <motion.section
                        className={`account-dialog account-dialog-${tone}`}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={titleId}
                        aria-describedby={description ? descriptionId : undefined}
                        initial={{ opacity: 0, y: reducedMotion ? 0 : 36, scale: reducedMotion ? 1 : 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: reducedMotion ? 0 : 10, scale: reducedMotion ? 1 : 0.98, transition: { duration: reducedMotion ? 0 : 0.14 } }}
                        transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 32 }}
                    >
                        <header className="account-header">
                            <Wordmark />
                            <span className="account-header-label">{label}</span>
                            {onClose && (
                                <button className="account-close" onClick={onClose} aria-label="Close dialog">
                                    <X size={20} />
                                </button>
                            )}
                        </header>
                        <div className="account-body">
                            <h2 id={titleId}>{title}</h2>
                            {description && (
                                <p id={descriptionId} className="account-description">
                                    {description}
                                </p>
                            )}
                            {children}
                        </div>
                        {footer && <footer className="account-footer">{footer}</footer>}
                    </motion.section>
                </div>
            )}
        </AnimatePresence>
    );
}

function GoogleMark() {
    return (
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.36Z" />
            <path
                fill="#34A853"
                d="M12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.06v2.59A10 10 0 0 0 12 22Z"
            />
            <path
                fill="#FBBC05"
                d="M6.41 13.92A6 6 0 0 1 6.1 12c0-.67.11-1.32.31-1.92V7.49H3.06A10 10 0 0 0 2 12c0 1.61.38 3.14 1.06 4.51l3.35-2.59Z"
            />
            <path
                fill="#EA4335"
                d="M12 5.96c1.47 0 2.79.51 3.83 1.51l2.87-2.87A9.63 9.63 0 0 0 12 2a10 10 0 0 0-8.94 5.49l3.35 2.59A5.99 5.99 0 0 1 12 5.96Z"
            />
        </svg>
    );
}

export function AuthGateModal({
    isOpen,
    onClose,
    onSignIn,
    isSigningIn,
    error,
    intent = 'download',
}: {
    isOpen: boolean;
    onClose: () => void;
    onSignIn: () => void;
    isSigningIn: boolean;
    error: string | null;
    intent?: 'download' | 'download_preview' | `upgrade_${Plan}` | `recover_${Plan}`;
}) {
    const buying = intent !== 'download' && intent !== 'download_preview';
    const recovering = Boolean(intent?.startsWith('recover_'));
    const plan = intent?.endsWith('_holiday') ? 'Holiday offer' : intent?.endsWith('_yearly') ? 'Yearly Pro' : 'Monthly Pro';
    return (
        <DialogFrame
            open={isOpen}
            onClose={onClose}
            label="Your account"
            title={recovering ? 'Welcome back. Get your key.' : buying ? 'Sign in to get your key.' : 'Sign in for your free trial.'}
            description={
                recovering
                    ? 'Use the same Google account you paid with. We’ll retrieve your existing key without opening checkout.'
                    : buying
                      ? 'Sign in with Google, review your plan in Razorpay and pay. We’ll link the key to this Google account.'
                      : 'Sign in with Google to claim three free sessions, then copy your key and download the Windows app.'
            }
            footer={
                <>
                    <span>You’ll return here after Google sign-in.</span>
                    <ArrowUpRight size={15} />
                </>
            }
        >
            <div className="account-intent">
                <div className="intent-glyph" aria-hidden="true">
                    {buying ? '↗' : '↓'}
                </div>
                <div>
                    <span>{buying ? 'Your selected access' : 'Your free trial'}</span>
                    <strong>{buying ? plan : 'Hintio for Windows'}</strong>
                </div>
                <span className="intent-detail">{buying ? 'Desktop app' : 'Windows installer'}</span>
            </div>
            <button className="account-google" onClick={onSignIn} disabled={isSigningIn}>
                {isSigningIn ? <Loader2 className="account-spin" size={20} /> : <GoogleMark />}
                <span>{isSigningIn ? 'Connecting to Google…' : 'Continue with Google'}</span>
                <ArrowRight size={18} />
            </button>
            {error && (
                <div className="account-error" role="alert">
                    <strong>Couldn’t continue</strong>
                    <p>{error}</p>
                </div>
            )}
            {buying && !recovering && (
                <ol className="account-progress" aria-label="Purchase steps">
                    <li aria-current="step">
                        <b>1</b>Sign in
                    </li>
                    <li>
                        <b>2</b>Checkout
                    </li>
                    <li>
                        <b>3</b>Your key
                    </li>
                </ol>
            )}
        </DialogFrame>
    );
}

function AccessKey({ value, isCopied, onCopy, label }: { value: string; isCopied: boolean; onCopy: () => void; label: string }) {
    return (
        <div className="access-key-ticket" data-copied={isCopied || undefined}>
            <div className="access-key-label">
                <span>{label}</span>
                <span>Desktop access</span>
            </div>
            <code aria-label="Your access key" data-ph-mask className="ph-no-capture">{value}</code>
            <button className="account-copy" onClick={onCopy}>
                {isCopied ? <Check size={17} /> : <Copy size={17} />}
                <span aria-live="polite">{isCopied ? 'Key copied' : 'Copy access key'}</span>
            </button>
        </div>
    );
}

export function TrialKeyModal({
    isOpen,
    trialKey,
    onCopy,
    onDone,
    onClose,
    isCopied,
}: {
    isOpen: boolean;
    trialKey: string;
    onCopy: () => void;
    onDone: () => void;
    onClose: () => void;
    isCopied: boolean;
}) {
    return (
        <DialogFrame
            open={isOpen}
            onClose={onClose}
            label="Trial access"
            tone="key"
            title="Your free trial key is ready."
            description="Three sessions, up to 10 minutes each. Save your key before continuing."
            footer={
                <>
                    <span>Keep your access key private.</span>
                    <span className="account-footer-dot" />
                </>
            }
        >
            <AccessKey value={trialKey} isCopied={isCopied} onCopy={onCopy} label="Trial key" />
            <p className="account-key-note">
                Save your key for later. You can retrieve it again using “Try Hintio free” with the same Google account.
            </p>
            <button className="account-primary" onClick={onDone}>
                Continue to download <Download size={18} />
            </button>
            <button className="account-dismiss" onClick={onClose}>
                Back to plans
            </button>
        </DialogFrame>
    );
}

export function PaidLicenseModal({
    isOpen,
    plan,
    licenseKey,
    isCopied,
    onCopy,
    onDownload,
    onClose,
}: {
    isOpen: boolean;
    plan: Plan;
    licenseKey: string;
    isCopied: boolean;
    onCopy: () => void;
    onDownload: () => void;
    onClose: () => void;
}) {
    return (
        <DialogFrame
            open={isOpen}
            onClose={onClose}
            label="Payment complete"
            tone="key"
            title="Your access key is ready."
            description="Save your access key, then paste it into the desktop app to start a session."
            footer={
                <>
                    <span className="payment-confirmed">
                        <Check size={14} /> Payment received
                    </span>
                    <span>{plan === 'monthly' ? 'Monthly Pro' : plan === 'yearly' ? 'Yearly Pro' : 'Holiday offer'}</span>
                </>
            }
        >
            <AccessKey value={licenseKey} isCopied={isCopied} onCopy={onCopy} label={plan === 'monthly' ? 'Monthly Pro key' : plan === 'yearly' ? 'Yearly Pro key' : 'Holiday pass key'} />
            <div className="key-next-step">
                <span>1</span>
                <p>
                    <strong>Copy your key.</strong> Keep it somewhere private.
                </p>
            </div>
            <div className="key-next-step">
                <span>2</span>
                <p>
                    <strong>Open Hintio.</strong> Paste it into the Access Token field.
                </p>
            </div>
            <div className="account-actions">
                <button className="account-primary" onClick={onDownload}>
                    Download for Windows <Download size={18} />
                </button>
                <button className="account-secondary" onClick={onClose}>
                    Done
                </button>
            </div>
        </DialogFrame>
    );
}

export function MacComingSoonModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    return (
        <DialogFrame
            open={isOpen}
            onClose={onClose}
            label="Platforms"
            title="No Mac installer is available yet."
            description="We currently offer a Windows installer. There is no Mac download or confirmed release date."
        >
            <div className="platform-availability">
                <div>
                    <span>Windows</span>
                    <strong>
                        <i />
                        Available
                    </strong>
                </div>
                <div>
                    <span>macOS</span>
                    <strong className="not-yet">Not available yet</strong>
                </div>
            </div>
            <button className="account-primary" onClick={onClose}>
                Back to Hintio <ArrowRight size={18} />
            </button>
        </DialogFrame>
    );
}

export function PaymentSupportModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
    return (
        <DialogFrame
            open={isOpen}
            onClose={onClose}
            label="Checkout help"
            title="Checkout couldn’t open."
            description="We couldn’t start the payment window. Close this panel and try again, or contact us if it keeps happening."
            footer={<span>Have a payment reference? Keep it handy when contacting support.</span>}
        >
            <div className="checkout-help">
                <span aria-hidden="true">↗</span>
                <div>
                    <strong>We can help you continue.</strong>
                    <p>Talk to Hintio support on WhatsApp.</p>
                </div>
            </div>
            <div className="account-actions">
                <a className="account-primary" href="https://wa.me/918438365095" target="_blank" rel="noopener noreferrer">
                    Contact support <ArrowUpRight size={18} />
                </a>
                <button className="account-secondary" onClick={onClose}>
                    Back
                </button>
            </div>
        </DialogFrame>
    );
}

export function PendingLicenseModal({
    isOpen,
    isRecovering,
    reference,
    onDownload,
    onClose,
}: {
    isOpen: boolean;
    isRecovering: boolean;
    reference: string;
    onDownload: () => void;
    onClose: () => void;
}) {
    return (
        <DialogFrame
            open={isOpen}
            onClose={onClose}
            label={reference ? 'Payment received' : 'Key recovery'}
            title={reference ? 'Retrieving your access key.' : 'Looking for your access key.'}
            description={
                reference
                    ? 'Do not pay again. You can download Hintio while we retrieve your key. Keep this tab open; your key will appear here when it’s ready.'
                    : 'If you already paid, do not pay again. Keep this tab open; your key will appear here when we find it. If you have not bought this plan yet, close this and choose a plan.'
            }
            footer={<span data-ph-mask>{reference ? `Payment reference: ${reference}` : 'Your key is linked to the account you paid with.'}</span>}
        >
            <div className="checkout-help" role="status" aria-live="polite">
                {isRecovering ? <Loader2 className="account-spin" size={22} /> : <Check size={22} />}
                <div>
                    <strong>{isRecovering ? 'Checking for your access key' : 'Your key is still processing'}</strong>
                    <p>
                        {isRecovering
                            ? 'You can continue below. We’ll keep checking in this tab.'
                            : 'Automatic checks will resume shortly. There’s no need to pay again.'}
                    </p>
                </div>
            </div>
            <div className="account-actions">
                <button className="account-primary" onClick={onDownload}>
                    Download for Windows <Download size={18} />
                </button>
            </div>
            <a className="account-recovery-support" href="https://wa.me/918438365095" target="_blank" rel="noopener noreferrer">
                Contact support <ArrowUpRight size={18} />
            </a>
        </DialogFrame>
    );
}

export function CheckoutStatus() {
    return (
        <div className="checkout-status" role="status">
            <Loader2 className="account-spin" size={19} />
            <div>
                <strong>Opening checkout</strong>
                <span>Keep this tab open.</span>
            </div>
        </div>
    );
}

export type InstallGuideRelease = { version: string; windowsDownloadUrl: string; checksumUrl: string };

// A simplified drawing of the Windows SmartScreen prompt, with the two controls people need marked.
function SmartScreenSketch({ fileName }: { fileName: string }) {
    return (
        <div className="install-sketch" aria-hidden="true">
            <div className="install-sketch-window">
                <strong>Windows protected your PC</strong>
                <p>Microsoft Defender SmartScreen prevented an unrecognized app from starting.</p>
                <span className="install-sketch-link">
                    More info <i>1</i>
                </span>
            </div>
            <div className="install-sketch-window">
                <strong>Windows protected your PC</strong>
                <dl>
                    <div>
                        <dt>App:</dt>
                        <dd>{fileName}</dd>
                    </div>
                    <div>
                        <dt>Publisher:</dt>
                        <dd>Unknown publisher</dd>
                    </div>
                </dl>
                <div className="install-sketch-buttons">
                    <span className="install-sketch-run">
                        Run anyway <i>2</i>
                    </span>
                    <span>Don’t run</span>
                </div>
            </div>
        </div>
    );
}

export function InstallGuideModal({ release, onClose }: { release: InstallGuideRelease | null; onClose: () => void }) {
    const fileName = release ? `Hintio-${release.version}.Setup.exe` : '';
    return (
        <DialogFrame
            open={release !== null}
            onClose={onClose}
            label="Install on Windows"
            title="Your download has started."
            description="The Hintio installer isn’t signed yet, so Windows may warn you before it opens. Here’s how to continue."
            footer={
                release && (
                    <>
                        <a href={release.windowsDownloadUrl}>Download didn’t start? Try again</a>
                        <a href={release.checksumUrl}>Verify the SHA-256 checksum</a>
                    </>
                )
            }
        >
            <ol className="install-steps">
                <li>
                    Open <strong>{fileName}</strong> from your Downloads. If your browser says the file isn’t commonly downloaded, choose{' '}
                    <strong>Keep</strong>.
                </li>
                <li>
                    If a blue <strong>Windows protected your PC</strong> window appears, select <strong>More info</strong>.
                </li>
                <li>
                    Check that the app is <strong>{fileName}</strong>, then select <strong>Run anyway</strong>. “Unknown publisher” is expected until
                    the installer is signed.
                </li>
            </ol>
            <SmartScreenSketch fileName={fileName} />
            <p className="install-note">
                <strong>No Run anyway button?</strong> Smart App Control is probably on. It blocks unsigned apps with no override, so Hintio can’t
                be installed on that PC yet. Don’t turn Smart App Control off for Hintio; contact us instead.
            </p>
            <button className="account-primary" onClick={onClose}>
                Got it <ArrowRight size={18} />
            </button>
        </DialogFrame>
    );
}

import { useState } from 'react';
import { useHydrated } from '../lib/browserState';
import { currentCampaign, isPhone, laptopLink } from '../lib/campaign';

// Shown to phone visitors, who cannot install the Windows app on the device in their hand.
export default function SendToLaptop() {
    const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
    const hydrated = useHydrated();
    if (!hydrated || !isPhone(navigator.userAgent)) return null;

    const link = laptopLink(currentCampaign());
    const message = `Hintio for Windows, open this on your laptop: ${link}`;

    const share = () => {
        void navigator.share({ title: 'Hintio for Windows', text: 'Open this on your laptop', url: link }).catch(() => {});
    };
    const copy = () => {
        void Promise.resolve()
            .then(() => navigator.clipboard.writeText(link))
            .then(
                () => setCopied('yes'),
                () => setCopied('failed')
            );
    };

    return (
        <section className="send-laptop" aria-labelledby="send-laptop-title">
            <h2 id="send-laptop-title">On your phone? Send this to your laptop</h2>
            <p>Hintio runs on Windows. Save the link now and download it there.</p>
            <div className="send-laptop-actions">
                {typeof navigator.share === 'function' && (
                    <button type="button" className="hi-btn hi-btn-ink" onClick={share}>
                        Share link
                    </button>
                )}
                <a className="hi-btn hi-btn-outline" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
                    WhatsApp
                </a>
                <a className="hi-btn hi-btn-outline" href={`mailto:?subject=${encodeURIComponent('Hintio for Windows')}&body=${encodeURIComponent(message)}`}>
                    Email
                </a>
                <button type="button" className="hi-btn hi-btn-outline" onClick={copy}>
                    {copied === 'yes' ? 'Link copied' : 'Copy link'}
                </button>
            </div>
            {copied === 'failed' && <p role="status">Copy this link: {link}</p>}
        </section>
    );
}

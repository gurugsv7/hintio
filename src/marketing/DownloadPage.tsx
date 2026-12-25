import { ArrowUpRight, Download, Monitor } from 'lucide-react';
import { productionRelease } from '../lib/productionRelease';
import { previewRelease } from '../lib/previewRelease';
import SendToLaptop from './SendToLaptop';
import { PageLink } from './ui';

// A preview is only worth offering while it is newer than the stable release.
export function isNewerVersion(candidate: string, current: string) {
    const a = candidate.split('.').map(Number);
    const b = current.split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    }
    return false;
}

export default function DownloadPage({ onDownload, onPreviewDownload }: { onDownload: () => void; onPreviewDownload: () => void }) {
    return (
        <div className="wrap download-page">
            <header className="page-hero">
                <span className="eyebrow">Windows desktop app</span>
                <h1>Download Hintio</h1>
                <p>Download Hintio for Windows, open the app, and enter your access key to start a session.</p>
            </header>

            <SendToLaptop />

            <section className="download-builds" aria-label="Windows downloads">
                {isNewerVersion(previewRelease.version, productionRelease.version) && (
                    <article className="download-build download-build-preview">
                        <div className="download-build-meta">
                            <span>Latest preview</span>
                            <Monitor size={19} aria-hidden="true" />
                        </div>
                        <h2>Hintio {previewRelease.version}</h2>
                        <p>Run the Windows x64 installer, then open Hintio.</p>
                        <ul>
                            <li>Starting a session with Ctrl+Enter and the Start button together now opens only one session.</li>
                            <li>Choose whether Hintio appears in the Windows taskbar under Settings → Appearance.</li>
                            {productionRelease.freeTrialsEnabled && <li>Get a free key from Pricing using the link below the access-key field.</li>}
                            <li>Onboarding has a shorter Terms and Privacy Policy screen.</li>
                            <li>Usage analytics measures onboarding, activation, and session modes when the backend is available.</li>
                            <li>You can turn analytics off in Settings → Privacy &amp; Data.</li>
                        </ul>
                        <button type="button" className="hi-btn hi-btn-ink" onClick={onPreviewDownload}>
                            Download preview installer <Download size={17} aria-hidden="true" />
                        </button>
                        <div className="download-build-links">
                            <a href={previewRelease.releaseUrl}>
                                Release notes <ArrowUpRight size={14} aria-hidden="true" />
                            </a>
                            <a href={previewRelease.checksumUrl}>SHA-256 checksum</a>
                        </div>
                    </article>
                )}
                <article className="download-build">
                    <div className="download-build-meta">
                        <span>Stable release</span>
                    </div>
                    <h2>Hintio {productionRelease.version}</h2>
                    <p>The production installer for Windows x64.</p>
                    <button type="button" className="hi-btn hi-btn-outline" onClick={onDownload}>
                        Download stable <Download size={17} aria-hidden="true" />
                    </button>
                    <div className="download-build-links">
                        <a href={productionRelease.checksumUrl}>SHA-256 checksum</a>
                    </div>
                    <p className="download-install-note">
                        These Windows builds are unsigned. Windows SmartScreen may ask you to confirm, and Smart App Control may block them.
                    </p>
                </article>
            </section>
            <div className="download-build-links download-help">
                <PageLink to="/get-started">
                    Installation and setup <ArrowUpRight size={14} aria-hidden="true" />
                </PageLink>
                <PageLink to="/pricing">
                    Get or recover an access key <ArrowUpRight size={14} aria-hidden="true" />
                </PageLink>
            </div>
        </div>
    );
}

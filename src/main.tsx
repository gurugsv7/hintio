import { lazy, StrictMode, Suspense } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { readPendingLicense } from './lib/pendingLicense';
import { billingTestMode } from './lib/supabase';
import { installWebErrorReporting } from './lib/errorReports';

installWebErrorReporting();

const AnalyticsDashboard = lazy(() => import('./admin/AnalyticsDashboard'));
const adminPath = /^\/admin\/analytics\/?$/.test(window.location.pathname);

const site = (
    <StrictMode>
        {!adminPath && billingTestMode && (
            <div
                role="status"
                style={{ background: '#dcff00', color: '#101625', padding: '10px 20px', font: '600 12px system-ui', textAlign: 'center' }}
            >
                LOCAL PAYMENT TEST MODE · No real payments · Paid keys are sandbox-only · Free trial uses the real trial service
            </div>
        )}
        {adminPath ? (
            <Suspense fallback={<p role="status">Loading analytics…</p>}>
                <AnalyticsDashboard />
            </Suspense>
        ) : <App />}
    </StrictMode>
);

// Someone waiting for a paid key opens on a dialog that is not in the prerendered page, so their page is drawn from scratch.
function waitingForKey() {
    try {
        return Boolean(readPendingLicense(localStorage, sessionStorage));
    } catch {
        return false;
    }
}

const root = document.getElementById('root')!;
if (root.hasChildNodes() && !adminPath && !waitingForKey()) hydrateRoot(root, site);
else createRoot(root).render(site);

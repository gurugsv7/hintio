import type { WebAnalyticsEvent } from '../../supabase/functions/_shared/analyticsContract';
import posthog from 'posthog-js';
import { takeDesktopInstallId, takeDesktopLinkCode } from './desktopLink';

const analyticsOverride = import.meta.env.VITE_PRODUCT_ANALYTICS_ENABLED;
export const analyticsEnabled =
    analyticsOverride === 'true' || (analyticsOverride === undefined && import.meta.env.PROD && window.location.origin === 'https://www.hintio.tech');
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://vsybqtunyuanxspxhzue.supabase.co';
export const analyticsFunctionsUrl = `${supabaseUrl.replace(/\/$/, '')}/functions/v1`;

// PostHog records the full visitor journey: pages, clicks, time on page, exits and session replay.
// The project key is public (it can only send events). Without it, only the Supabase events are sent.
const posthogKey = (import.meta.env.VITE_POSTHOG_KEY as string | undefined) || 'phc_r9nif6buzF5repk9cPLP3YsRi7YkxXSa7KWBzrKNkUWS';
const posthogHost = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://us.i.posthog.com';
let posthogStarted = false;

const choiceKey = 'hintio-analytics-choice';
const browserKey = 'hintio-analytics-browser';
const accountKey = 'hintio-analytics-account';
export type AnalyticsChoice = 'allow' | 'decline';
let temporaryChoice: AnalyticsChoice | null = null;

export function analyticsPrivacySignal() {
    return navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

export function getAnalyticsChoice(): AnalyticsChoice {
    try {
        const value = localStorage.getItem(choiceKey);
        return value === 'allow' || value === 'decline' ? value : 'allow';
    } catch {
        return temporaryChoice ?? 'allow';
    }
}

export function saveAnalyticsChoice(choice: AnalyticsChoice) {
    temporaryChoice = choice;
    try {
        localStorage.setItem(choiceKey, choice);
        if (choice === 'decline') {
            localStorage.removeItem(browserKey);
            localStorage.removeItem(accountKey);
        }
    } catch {
        // Browsers that block storage cannot send analytics.
    }
    try {
        if (choice === 'decline' && posthogStarted) {
            posthog.opt_out_capturing();
            posthog.reset();
        } else if (choice === 'allow') {
            startJourneyAnalytics();
        }
    } catch {
        // Browsers that block storage cannot send analytics.
    }
}

function canTrack() {
    return analyticsEnabled && !analyticsPrivacySignal() && getAnalyticsChoice() === 'allow';
}

// Visitors whose browser sends Global Privacy Control or Do Not Track are counted anonymously only:
// page views, time on page and button clicks, with nothing stored in the browser, no session replay,
// no person profile and no joining to an install or account.
function canCountAnonymously() {
    return analyticsEnabled && analyticsPrivacySignal() && getAnalyticsChoice() === 'allow';
}

let posthogMode: 'full' | 'anonymous' | null = null;

// Starts PostHog once analytics is allowed. Typed text is masked in replays; add data-ph-mask to hide other text.
export function startJourneyAnalytics() {
    const mode = canTrack() ? 'full' : canCountAnonymously() ? 'anonymous' : null;
    if (!posthogKey || !mode) return;
    try {
        if (posthogStarted) {
            if (posthog.has_opted_out_capturing()) posthog.opt_in_capturing();
            return;
        }
        posthogStarted = true;
        posthogMode = mode;
        posthog.init(
            posthogKey,
            mode === 'full'
                ? {
                      api_host: posthogHost,
                      person_profiles: 'always',
                      capture_pageview: 'history_change',
                      capture_pageleave: true,
                      autocapture: true,
                      enable_heatmaps: true,
                      respect_dnt: true,
                      session_recording: { maskAllInputs: true, maskTextSelector: '[data-ph-mask]' },
                  }
                : {
                      api_host: posthogHost,
                      persistence: 'memory',
                      person_profiles: 'identified_only',
                      capture_pageview: 'history_change',
                      capture_pageleave: true,
                      autocapture: false,
                      enable_heatmaps: false,
                      disable_session_recording: true,
                      disable_surveys: true,
                      advanced_disable_feature_flags: true,
                      respect_dnt: false,
                  }
        );
        posthog.register({ site: 'hintio.tech', tracking: mode });
    } catch {
        // Analytics must never break the site.
    }
}

// Joins this browser to another ID (a desktop install or a signed-in account) as one person in PostHog.
function joinPerson(id: string, properties?: Record<string, string | boolean>) {
    if (!posthogStarted || posthogMode !== 'full' || posthog.get_distinct_id() === id) return;
    if (posthog.get_property('$user_state') === 'identified') posthog.alias(id);
    else posthog.identify(id, properties);
}

function sendWebEvent(event: string, value: string, accessToken?: string) {
    try {
        let actorId = localStorage.getItem(browserKey);
        if (!actorId) {
            actorId = crypto.randomUUID();
            localStorage.setItem(browserKey, actorId);
        }
        const headers: Record<string, string> = { 'Content-Type': 'text/plain;charset=UTF-8' };
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
        void fetch(`${analyticsFunctionsUrl}/product-analytics`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ source: 'web', event, value, actorId, eventId: crypto.randomUUID() }),
            keepalive: true,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            redirect: 'error',
        }).catch(() => {});
    } catch {
        // Tracking is optional and must not interfere with the action.
    }
}

// The random ID of this browser, when it has one. Used only to mark the admin's own browser as test traffic.
export function getAnalyticsBrowserId() {
    try {
        return localStorage.getItem(browserKey);
    } catch {
        return null;
    }
}

export function trackWebEvent(...[event, value]: WebAnalyticsEvent) {
    // PostHog records page views itself; anonymous visitors' actions are counted there without an ID.
    if (posthogStarted && event !== 'page_viewed' && (canTrack() || canCountAnonymously())) posthog.capture(event, { value });
    if (canTrack()) sendWebEvent(event, value);
}

// The desktop app adds #hl=<code> when it opens hintio.tech, and reports the same code itself.
// The code is always removed from the address bar, and reported only when analytics is allowed.
export function captureDesktopLink() {
    try {
        const link = takeDesktopLinkCode(window.location.hash);
        const install = takeDesktopInstallId(link.hash);
        if (!link.code && !install.installId) return;
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${install.hash}`);
        if (!canTrack()) return;
        if (link.code) sendWebEvent('desktop_linked', link.code);
        if (install.installId) {
            startJourneyAnalytics();
            joinPerson(`install_${install.installId}`);
            if (posthogStarted) posthog.capture('desktop_linked');
        }
    } catch {
        // Linking is optional.
    }
}

// Reports once per account and browser that this browser signed in. The server stores only a keyed hash.
export function linkAnalyticsAccount(session: { access_token: string; user: { id: string } } | null) {
    if (!session || !canTrack()) return;
    try {
        joinPerson(session.user.id, { signed_in: true });
    } catch {
        // Linking is optional.
    }
    try {
        if (localStorage.getItem(accountKey) === session.user.id) return;
        localStorage.setItem(accountKey, session.user.id);
        sendWebEvent('account_linked', 'signed_in', session.access_token);
    } catch {
        // Linking is optional.
    }
}

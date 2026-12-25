import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { motion } from 'motion/react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import type { Plan } from '../lib/holiday';
import { analyticsCatalog } from '../../supabase/functions/_shared/analyticsContract';
import { completeBillingReturn } from '../lib/billingAccount';
import { useHydrated } from '../lib/browserState';
import { currentCampaign, pageAddress, rememberCampaign } from '../lib/campaign';
import {
    analyticsEnabled,
    analyticsPrivacySignal,
    captureDesktopLink,
    getAnalyticsChoice,
    linkAnalyticsAccount,
    saveAnalyticsChoice,
    startJourneyAnalytics,
    trackWebEvent,
    type AnalyticsChoice,
} from '../lib/productAnalytics';
import { supabase } from '../lib/supabase';
import DownloadPage from './DownloadPage';
import FeaturesPage from './FeaturesPage';
import GetStartedPage from './GetStartedPage';
import { HolidayBanner, Lights, SantaHat, Snow, useHoliday } from './Holiday';
import HomePage from './HomePage';
import { ContactPage, InfoPage, NotFoundPage } from './InfoPages';
import MeetingsPage from './MeetingsPage';
import PricingPage from './PricingPage';
import ShortcutsPage from './ShortcutsPage';
import StudentsPage from './StudentsPage';
import { canonicalUrl, pageForPath, pages, type Page } from './pages';
import { Button, GoContext, PageLink } from './ui';
import './marketing.css';
import './motion.css';

interface Props {
    // Set only while the build writes each page's HTML.
    path?: string;
    onDownload: () => void;
    onPreviewDownload: () => void;
    onUpgrade: (plan: Plan) => void;
    onRecover: (plan: Plan) => void;
    onMacDownload: () => void;
    onInstallerDownload: () => void;
    onCheckoutLikely: () => void;
    checkoutLoading: boolean;
}

const footer: [Page, string][] = [
    ['/students', 'Students'],
    ['/meetings', 'Meetings'],
    ['/workflows', 'Features'],
    ['/shortcuts', 'Shortcuts'],
    ['/get-started', 'Setup guide'],
    ['/pricing', 'Pricing'],
    ['/download', 'Download'],
    ['/contact', 'Contact'],
    ['/privacy', 'Privacy & data'],
    ['/terms', 'Billing & access terms'],
];

function Brand() {
    const holiday = useHoliday();
    return (
        <span className="hi-brand">
            {holiday && <SantaHat />}
            Hintio
            <img className="hi-brand-icon" src="/favicon.svg" width={35} height={35} alt="" />
        </span>
    );
}

export default function MarketingSite({ path, ...props }: Props) {
    const [page, setPage] = useState<Page>(() => pageForPath(path ?? window.location.pathname));
    const hydrated = useHydrated();
    const [analyticsChoice, setAnalyticsChoice] = useState(getAnalyticsChoice);
    const [analyticsPreferencesOpen, setAnalyticsPreferencesOpen] = useState(false);
    const lastTrackedPage = useRef<Page | null>(null);
    // Keep the link's campaign tags before in-site navigation drops them.
    useEffect(() => rememberCampaign(), []);
    const canOfferAnalytics = hydrated && analyticsEnabled && !analyticsPrivacySignal();

    useEffect(() => {
        if (!canOfferAnalytics) return;
        const syncChoice = () => setAnalyticsChoice(getAnalyticsChoice());
        window.addEventListener('storage', syncChoice);
        return () => window.removeEventListener('storage', syncChoice);
    }, [canOfferAnalytics]);

    useEffect(() => {
        // Full tracking when allowed; anonymous counting only for browsers that send GPC or Do Not Track.
        startJourneyAnalytics();
        if (!canOfferAnalytics || analyticsChoice !== 'allow') {
            lastTrackedPage.current = null;
            return;
        }
        if (lastTrackedPage.current !== page) {
            lastTrackedPage.current = page;
            // The Supabase collector accepts only the pages it knows; PostHog counts the others.
            const known: readonly string[] = analyticsCatalog.web.page_viewed;
            if (known.includes(page)) trackWebEvent('page_viewed', page as (typeof analyticsCatalog.web.page_viewed)[number]);
        }
    }, [page, analyticsChoice, canOfferAnalytics]);

    useEffect(() => {
        captureDesktopLink();
        if (!supabase || !canOfferAnalytics || analyticsChoice !== 'allow') return;
        const { data } = supabase.auth.onAuthStateChange((_event, session) => linkAnalyticsAccount(session));
        return () => data.subscription.unsubscribe();
    }, [analyticsChoice, canOfferAnalytics]);

    const chooseAnalytics = (choice: AnalyticsChoice) => {
        saveAnalyticsChoice(choice);
        setAnalyticsChoice(choice);
        setAnalyticsPreferencesOpen(false);
    };
    useEffect(() => {
        let active = true;
        // Let Supabase finish reading the OAuth code/hash before changing the URL.
        void completeBillingReturn(
            sessionStorage,
            () => supabase?.auth.getSession() ?? Promise.resolve(),
            () => {
                if (!active) return;
                window.history.replaceState({}, '', '/access#billing');
                setPage('/access');
                requestAnimationFrame(() => document.getElementById('billing')?.scrollIntoView({ block: 'start' }));
            }
        ).catch(() => {});
        if (window.location.hash === '#billing') requestAnimationFrame(() => document.getElementById('billing')?.scrollIntoView({ block: 'start' }));
        return () => {
            active = false;
        };
    }, []);

    // The payment script loads only where someone can buy.
    useEffect(() => {
        if (page === '/pricing' || page === '/access') props.onCheckoutLikely();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page]);

    const [menuOpen, setMenuOpen] = useState(false);
    const mainRef = useRef<HTMLElement>(null);
    const menuButton = useRef<HTMLButtonElement>(null);
    const go = useCallback((next: Page) => {
        const show = () => {
            if (window.location.pathname !== next) window.history.pushState({}, '', pageAddress(next, currentCampaign()));
            flushSync(() => {
                setPage(next);
                setMenuOpen(false);
            });
            window.scrollTo({ top: 0, behavior: 'instant' });
            mainRef.current?.focus({ preventScroll: true });
        };
        // Browsers with view transitions carry the product window from one page to the next.
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (document.startViewTransition && !still) document.startViewTransition(show);
        else show();
    }, []);
    useEffect(() => {
        const pop = () => {
            setPage(pageForPath(window.location.pathname));
            setMenuOpen(false);
        };
        window.addEventListener('popstate', pop);
        return () => window.removeEventListener('popstate', pop);
    }, []);
    useEffect(() => {
        if (!menuOpen) return;
        const close = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            setMenuOpen(false);
            menuButton.current?.focus();
        };
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [menuOpen]);
    // Keep the tab title and search tags right while moving between pages without a reload.
    useEffect(() => {
        const { title, description } = pages[page];
        document.title = title;
        document.querySelector('meta[name="description"]')?.setAttribute('content', description);
        document.querySelector('link[rel="canonical"]')?.setAttribute('href', canonicalUrl(page));
    }, [page]);
    const nav: [Page, string][] = [
        ['/students', 'Students'],
        ['/meetings', 'Meetings'],
        ['/workflows', 'Features'],
        ['/shortcuts', 'Shortcuts'],
        ['/get-started', 'Get started'],
        ['/download', 'Download'],
        ['/pricing', 'Pricing'],
        ['/contact', 'Contact'],
    ];
    return (
        <GoContext.Provider value={go}>
        <div className="hintio-site">
            <a className="skip-link" href="#main-content">
                Skip to content
            </a>
            <HolidayBanner onOpen={() => go('/pricing')} />
            <header className="hi-header">
                <div className="wrap hi-nav">
                    <PageLink to="/" className="hi-home">
                        <span className="sr-only">Home: </span>
                        <Brand />
                    </PageLink>
                    <nav id="main-menu" aria-label="Main navigation" className={menuOpen ? 'mobile-open' : ''}>
                        {nav.map(([to, label]) => {
                            const current = to === page || (to === '/pricing' && page === '/access');
                            return (
                                <PageLink key={to} to={to} aria-current={current ? 'page' : undefined}>
                                    {label}
                                    {current && <motion.i className="nav-line" layoutId="nav-line" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
                                </PageLink>
                            );
                        })}
                    </nav>
                    <Button onClick={props.onDownload}>
                        <span>
                            Download<span className="wide-only"> for Windows</span>
                        </span>
                        <ArrowUpRight size={17} />
                    </Button>
                    <button
                        type="button"
                        ref={menuButton}
                        className="mobile-menu-toggle"
                        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                        aria-expanded={menuOpen}
                        aria-controls="main-menu"
                        onClick={() => setMenuOpen(!menuOpen)}
                    >
                        {menuOpen ? <X /> : <Menu />}
                    </button>
                </div>
            </header>
            <Lights />
            <Snow />
            <main id="main-content" ref={mainRef} tabIndex={-1}>
                {page === '/' ? (
                    <HomePage onDownload={props.onDownload} />
                ) : page === '/students' ? (
                    <StudentsPage onDownload={props.onDownload} />
                ) : page === '/meetings' ? (
                    <MeetingsPage onDownload={props.onDownload} />
                ) : page === '/workflows' ? (
                    <FeaturesPage />
                ) : page === '/shortcuts' ? (
                    <ShortcutsPage />
                ) : page === '/get-started' ? (
                    <GetStartedPage onDownload={props.onDownload} />
                ) : page === '/download' ? (
                    <DownloadPage onDownload={props.onDownload} onPreviewDownload={props.onPreviewDownload} />
                ) : page === '/contact' ? (
                    <ContactPage />
                ) : page === '/access' || page === '/pricing' ? (
                    <PricingPage {...props} />
                ) : page === '/404' ? (
                    <NotFoundPage />
                ) : (
                    <InfoPage type={page === '/privacy' ? 'privacy' : 'terms'} />
                )}
            </main>
            <footer className="hi-footer">
                <div className="wrap">
                    <PageLink to="/">
                        <span className="sr-only">Home: </span>
                        <Brand />
                    </PageLink>
                    <p>AI assistance for your audio and screen.</p>
                    <nav aria-label="Footer">
                        {footer.map(([to, label]) => (
                            <PageLink key={to} to={to}>
                                {label}
                            </PageLink>
                        ))}
                        {canOfferAnalytics && (
                            <button type="button" className="analytics-preferences-link" onClick={() => setAnalyticsPreferencesOpen(open => !open)}>
                                Analytics preferences
                            </button>
                        )}
                    </nav>
                </div>
            </footer>
            {canOfferAnalytics && analyticsPreferencesOpen && (
                <aside className="analytics-preferences" aria-label="Usage analytics preferences">
                    <p>Product analytics is {analyticsChoice === 'allow' ? 'on' : 'off'} for this browser.</p>
                    <div>
                        <button className="hi-btn hi-btn-outline" onClick={() => chooseAnalytics('decline')}>Turn off</button>
                        <button className="hi-btn hi-btn-ink" onClick={() => chooseAnalytics('allow')}>Turn on</button>
                    </div>
                </aside>
            )}
        </div>
        </GoContext.Provider>
    );
}

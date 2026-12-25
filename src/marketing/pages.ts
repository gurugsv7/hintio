// Every public page: its address, search title and description. Used by the site and by the build that writes each page's HTML.
export type Page =
    | '/'
    | '/students'
    | '/meetings'
    | '/workflows'
    | '/shortcuts'
    | '/get-started'
    | '/download'
    | '/access'
    | '/pricing'
    | '/privacy'
    | '/terms'
    | '/contact'
    | '/404';

export const siteUrl = 'https://www.hintio.tech';

interface PageInfo {
    name: string;
    title: string;
    description: string;
    // The address search engines should list, when it is not the page's own.
    canonical?: Page;
    // Kept out of search results and the sitemap.
    hidden?: boolean;
}

export const pages: Record<Page, PageInfo> = {
    '/': {
        name: 'Home',
        title: 'Hintio: AI help for lectures, code and interviews on Windows',
        description:
            'Hintio is a Windows AI assistant. It transcribes the audio you select, reads your screenshots and answers typed questions in a small desktop window.',
    },
    '/students': {
        name: 'Students',
        title: 'AI study assistant for online classes and coding | Hintio',
        description:
            'Use Hintio on Windows to follow online lectures, understand code errors, practise interview answers and revise topics step by step. Free trial, no card.',
    },
    '/meetings': {
        name: 'Meetings',
        title: 'AI meeting assistant for client calls on Windows | Hintio',
        description:
            'Hintio hears the question on a client call and puts a reply on your screen. For freelancers, founders and sales people. Try three free sessions.',
    },
    '/workflows': {
        name: 'Features',
        title: 'Features: live transcription and screenshot answers | Hintio',
        description:
            'See how Hintio works: seven session profiles, resume and custom instructions, up to three screenshots per question, and a saved history you can export.',
    },
    '/shortcuts': {
        name: 'Shortcuts',
        title: 'Hintio keyboard shortcuts for Windows',
        description:
            'Every default Hintio shortcut: capture a screenshot, mark a question with F9, move or hide the window, and browse answers from the keyboard.',
    },
    '/get-started': {
        name: 'Get started',
        title: 'How to install and set up Hintio on Windows',
        description: 'Install Hintio on Windows, add your background, activate your access key and choose which audio it hears. Includes fixes for common problems.',
    },
    '/download': {
        name: 'Download',
        title: 'Download Hintio for Windows (free trial)',
        description: 'Download the Hintio desktop app for 64-bit Windows and try three free sessions. Includes the checksum and help with Windows install warnings.',
    },
    '/pricing': {
        name: 'Pricing',
        title: 'Hintio pricing: free trial, monthly and yearly plans',
        description: 'Try Hintio free for three sessions with no card. Monthly access is ₹2,049 and yearly access is ₹14,000 for 365 days. Compare the plans.',
    },
    '/access': {
        name: 'Pricing',
        title: 'Hintio pricing: free trial, monthly and yearly plans',
        description: 'Try Hintio free for three sessions with no card. Monthly access is ₹2,049 and yearly access is ₹14,000 for 365 days. Compare the plans.',
        canonical: '/pricing',
    },
    '/contact': {
        name: 'Contact',
        title: 'Contact Hintio support',
        description: 'Get help with Hintio setup, billing, access keys or your data by email, phone or WhatsApp.',
    },
    '/privacy': {
        name: 'Privacy',
        title: 'Privacy: audio, screenshots and your data | Hintio',
        description: 'What the Hintio Windows app captures, where AI requests are sent, what stays on your PC, how long records are kept and how to delete them.',
    },
    '/terms': {
        name: 'Terms',
        title: 'Billing and access terms | Hintio',
        description: 'How Hintio access keys, the free trial, monthly renewal, yearly access, cancellation and refunds work.',
    },
    '/404': {
        name: 'Page not found',
        title: 'Page not found | Hintio',
        description: 'This page does not exist. Go to the Hintio home page, features or pricing.',
        hidden: true,
    },
};

export function pageForPath(pathname: string): Page {
    const path = pathname.replace(/\/+$/, '') || '/';
    if (path === '/help') return '/shortcuts';
    return path !== '/404' && Object.hasOwn(pages, path) ? (path as Page) : '/404';
}

export function canonicalUrl(page: Page) {
    const path = pages[page].canonical ?? page;
    return `${siteUrl}${path}`;
}

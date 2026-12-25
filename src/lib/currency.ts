import { useEffect, useSyncExternalStore } from 'react';

// Display currency for prices. Visitors in India see rupees; everyone else sees approximate US dollars.
// Checkout (Razorpay) always charges in INR, so the USD figures are the INR prices converted at about ₹92 per dollar.
export type Currency = 'INR' | 'USD';

export interface Price {
    INR: string;
    USD: string;
}

export const prices = {
    free: { INR: '₹0', USD: '$0' },
    monthly: { INR: '₹2,049', USD: '$22' },
    yearly: { INR: '₹14,000', USD: '$152' },
    yearlySaving: { INR: '₹10,588', USD: '$112' },
    holiday: { INR: '₹2,049', USD: '$22' },
    holidayWas: { INR: '₹4,098', USD: '$44' },
} satisfies Record<string, Price>;

export const usdChargeNote = 'Dollar prices are approximate. Checkout charges in Indian rupees, and your bank converts the amount.';

const storageKey = 'hintio-currency';

export function currencyForCountry(country: string | null | undefined): Currency {
    return (country || '').trim().toUpperCase() === 'IN' ? 'INR' : 'USD';
}

// A first guess before the network answers, so most visitors never see the price flip.
export function guessCurrency(): Currency {
    try {
        const cached = sessionStorage.getItem(storageKey);
        if (cached === 'INR' || cached === 'USD') return cached;
    } catch {
        /* storage blocked */
    }
    try {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (zone === 'Asia/Kolkata' || zone === 'Asia/Calcutta') return 'INR';
    } catch {
        /* no Intl */
    }
    return 'USD';
}

// Cloudflare answers /cdn-cgi/trace on every proxied hostname with the visitor's country (loc=XX), the same value as CF-IPCountry.
export function parseTraceCountry(body: string): string | null {
    const match = /^loc=([A-Za-z]{2})$/m.exec(body);
    return match ? match[1].toUpperCase() : null;
}

let pending: Promise<Currency | null> | null = null;

function detectCurrency(): Promise<Currency | null> {
    if (!pending) {
        pending = fetch('/cdn-cgi/trace', { cache: 'no-store' })
            .then(r => (r.ok ? r.text() : ''))
            .then(body => {
                const country = parseTraceCountry(body);
                if (!country) return null;
                const currency = currencyForCountry(country);
                try {
                    sessionStorage.setItem(storageKey, currency);
                } catch {
                    /* storage blocked */
                }
                return currency;
            })
            .catch(() => null);
    }
    return pending;
}

const listeners = new Set<() => void>();
let shown: Currency | null = null;

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

// The prerendered pages show rupees. The visitor's own currency replaces them as soon as the page starts.
export function useCurrency(): Currency {
    const currency = useSyncExternalStore(subscribe, () => (shown ??= guessCurrency()), () => 'INR' as const);
    useEffect(() => {
        void detectCurrency().then(found => {
            if (!found || found === shown) return;
            shown = found;
            for (const listener of listeners) listener();
        });
    }, []);
    return currency;
}

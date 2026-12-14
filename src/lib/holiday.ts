// The 2026 holiday offer and theme. Keep the end date in step with TERMS in supabase/functions/_shared/billing.ts.
export type Plan = 'monthly' | 'yearly' | 'holiday';

export const holidayEnds = Date.parse('2027-01-05T23:59:59+05:30');

export function holidayActive(now = Date.now()) {
    return now <= holidayEnds;
}

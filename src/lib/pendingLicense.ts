import type { Plan } from './holiday';
export interface PendingLicense {
    plan: Plan;
    reference: string;
}

const storageKey = 'hintio_pending_license';
type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// Store only a recovery hint, never a license key, signature, or login credential.
export function readPendingLicense(persistent: StorageAccess, legacy?: StorageAccess): PendingLicense | null {
    for (const storage of [persistent, legacy]) {
        if (!storage) continue;
        try {
            const saved: unknown = JSON.parse(storage.getItem(storageKey) || 'null');
            if (
                saved &&
                typeof saved === 'object' &&
                'plan' in saved &&
                'reference' in saved &&
                (saved.plan === 'monthly' || saved.plan === 'yearly' || saved.plan === 'holiday') &&
                typeof saved.reference === 'string' &&
                // Older versions also saved a request for a key, with no payment reference. That must not block buying.
                saved.reference
            ) {
                return { plan: saved.plan, reference: saved.reference };
            }
        } catch {
            /* Try the legacy tab hint if browser storage is unavailable or malformed. */
        }
    }
    return null;
}

export function rememberPendingLicense(pending: PendingLicense, persistent: StorageAccess, legacy?: StorageAccess): void {
    for (const storage of [persistent, legacy]) {
        try {
            storage?.setItem(storageKey, JSON.stringify({ plan: pending.plan, reference: pending.reference }));
        } catch {
            /* A blocked storage area must not interrupt key delivery. */
        }
    }
}

export function forgetPendingLicense(persistent: StorageAccess, legacy?: StorageAccess): void {
    for (const storage of [persistent, legacy]) {
        try {
            storage?.removeItem(storageKey);
        } catch {
            /* The delivered key remains visible. */
        }
    }
}

export function pendingPaymentReference(plan: Plan, persistent: StorageAccess, legacy?: StorageAccess): string | undefined {
    const pending = readPendingLicense(persistent, legacy);
    return pending?.plan === plan && /^pay_[A-Za-z0-9]{1,56}$/.test(pending.reference) ? pending.reference : undefined;
}

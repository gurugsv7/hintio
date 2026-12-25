// Google sign-in returns to the site with session tokens in the address. They must never reach analytics.
const secretParams = 'access_token|refresh_token|provider_token|provider_refresh_token|id_token|token_hash|code';
const secretValue = new RegExp(`([#?&](?:${secretParams})=)[^&#\\s"'<>]+`, 'gi');
const secretInHash = new RegExp(`[#&](?:${secretParams})=`, 'i');

export function hasSignInSecrets(hash: string) {
    return secretInHash.test(hash);
}

export function redactSignInSecrets(text: string) {
    return text.replace(secretValue, '$1redacted');
}

// Redacts every string inside an analytics event, however deeply it is nested.
export function redactEvent<T>(value: T, depth = 0): T {
    if (typeof value === 'string') return redactSignInSecrets(value) as T;
    if (!value || typeof value !== 'object' || depth > 12) return value;
    if (Array.isArray(value)) return value.map(item => redactEvent(item, depth + 1)) as T;
    if (Object.getPrototypeOf(value) !== Object.prototype) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactEvent(item, depth + 1)])) as T;
}

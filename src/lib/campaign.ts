// Marketing links carry standard UTM tags, such as ?utm_source=instagram&utm_medium=reel&utm_campaign=reel01.
// PostHog records them on its own. These helpers keep them on the link a phone visitor sends to a laptop.
const storageKey = 'hintio-campaign';
const utmKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];

export function campaignQuery(search: string) {
    const from = new URLSearchParams(search);
    const kept = new URLSearchParams();
    for (const key of utmKeys) {
        const value = from.get(key);
        if (value && /^[\w-]{1,40}$/.test(value)) kept.set(key, value);
    }
    return kept.toString();
}

export function rememberCampaign() {
    try {
        const query = campaignQuery(window.location.search);
        if (query) sessionStorage.setItem(storageKey, query);
    } catch {
        // Storage can be blocked; the link then goes without tags.
    }
}

export function currentCampaign() {
    try {
        return campaignQuery(window.location.search) || campaignQuery(sessionStorage.getItem(storageKey) ?? '');
    } catch {
        return '';
    }
}

// Moving around the site drops the tags from the address. The download page gets them back, so its visit is counted for the right post.
export function pageAddress(path: string, campaign: string) {
    return path === '/download' && campaign ? `${path}?${campaign}` : path;
}

export function isPhone(userAgent: string) {
    return /Android|iPhone|iPad|iPod|Mobi/i.test(userAgent);
}

export function laptopLink(campaign: string) {
    return `https://www.hintio.tech/download?${campaign || 'utm_source=phone-share'}`;
}

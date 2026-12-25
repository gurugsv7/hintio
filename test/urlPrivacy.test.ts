import test from 'node:test';
import assert from 'node:assert/strict';
import { hasSignInSecrets, redactEvent, redactSignInSecrets } from '../src/lib/urlPrivacy';

const returned = 'https://www.hintio.tech/?intent=download#access_token=eyJ.SECRET.sig&expires_in=3600&refresh_token=SECRET2&provider_token=ya29.SECRET3&token_type=bearer';

test('sign-in tokens are removed from every address an analytics event carries', () => {
    const event = {
        event: '$pageview',
        properties: { $current_url: returned, nested: [{ data: { href: returned } }], $set_once: { $initial_current_url: returned }, count: 3, ok: true, none: null },
        timestamp: new Date(0),
    };
    const clean = redactEvent(event);
    assert.doesNotMatch(JSON.stringify(clean), /SECRET/);
    assert.match(clean.properties.$current_url, /intent=download#access_token=redacted&expires_in=3600&refresh_token=redacted/);
    assert.equal(clean.properties.count, 3);
    assert.equal(clean.timestamp, event.timestamp);
    assert.match(event.properties.$current_url, /SECRET/, 'the original is untouched');
    assert.equal(redactEvent(null), null);
});

test('ordinary addresses and campaign tags are kept', () => {
    const url = 'https://www.hintio.tech/pricing?utm_source=instagram&utm_campaign=reel01#billing';
    assert.equal(redactSignInSecrets(url), url);
    assert.equal(hasSignInSecrets('#billing'), false);
    assert.equal(hasSignInSecrets('#access_token=x&token_type=bearer'), true);
    assert.match(redactSignInSecrets('/?code=SECRET&x=1'), /code=redacted&x=1/);
});

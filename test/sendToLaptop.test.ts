import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignQuery, isPhone, laptopLink } from '../src/lib/campaign';

test('the laptop link keeps only well-formed campaign tags', () => {
    const query = campaignQuery('?utm_source=instagram&utm_campaign=reel01&email=a@b.com&utm_content=a%20b');
    assert.equal(query, 'utm_source=instagram&utm_campaign=reel01');
    assert.equal(laptopLink(query), `https://www.hintio.tech/download?${query}`);
    assert.equal(laptopLink(''), 'https://www.hintio.tech/download?utm_source=phone-share');
});

test('only phones get the send-to-laptop card', () => {
    assert.ok(isPhone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Instagram'));
    assert.ok(isPhone('Mozilla/5.0 (Linux; Android 15) Mobile Safari'));
    assert.ok(!isPhone('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'));
});

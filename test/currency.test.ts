import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyForCountry, parseTraceCountry, prices } from '../src/lib/currency';

test('India gets rupees and every other country gets dollars', () => {
    assert.equal(currencyForCountry('IN'), 'INR');
    assert.equal(currencyForCountry('in'), 'INR');
    for (const c of ['US', 'GB', 'AE', 'SG', 'XX', '', null, undefined]) assert.equal(currencyForCountry(c), 'USD');
});

test('reads the country from Cloudflare trace output', () => {
    const body = 'fl=1\nh=www.hintio.tech\nip=203.0.113.9\nloc=IN\ntls=TLSv1.3\n';
    assert.equal(parseTraceCountry(body), 'IN');
    assert.equal(parseTraceCountry('h=x\nloc=US\n'), 'US');
    assert.equal(parseTraceCountry('h=x\n'), null);
});

test('rupee prices stay the ones checkout charges', () => {
    assert.equal(prices.monthly.INR, '₹2,049');
    assert.equal(prices.yearly.INR, '₹14,000');
    assert.equal(prices.holiday.INR, '₹2,049');
    assert.deepEqual([prices.monthly.USD, prices.yearly.USD, prices.holiday.USD], ['$22', '$152', '$22']);
});

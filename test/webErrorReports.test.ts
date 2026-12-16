import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserFamily, buildWebErrorReport, messageCode } from '../src/lib/errorReportShape';

test('a website error report carries what failed, the page and the browser family only', () => {
    const error = new TypeError('x is undefined');
    error.stack = 'TypeError: x is undefined\n    at a (https://www.hintio.tech/assets/index.js:1:2)';
    const report = buildWebErrorReport('checkout_failed', 'Checkout failed before Razorpay opened', { error, where: 'monthly' }, '/pricing',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0');
    assert.deepEqual(report, {
        source: 'web',
        code: 'checkout_failed',
        title: 'Checkout failed before Razorpay opened',
        severity: 'error',
        message: 'TypeError: x is undefined',
        stack: '    at a (https://www.hintio.tech/assets/index.js:1:2)',
        where: 'monthly',
        status: undefined,
        page: '/pricing',
        browser: 'Edge on Windows',
    });
    assert.equal(browserFamily('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari on iOS');
    assert.equal(messageCode('Google login did not finish. Please try signing in again.'), 'google-login-did-not-finish-please-try-s');
    assert.equal(buildWebErrorReport('Shown Error:Bad Thing!', 't', {}, '/', '').code, 'shown-error:bad-thing-');
});

test('checkout, payment failures, key delivery and page errors are all reported', () => {
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    for (const code of ['checkout_script_failed', 'checkout_create_failed', 'payment_failed', 'checkout_failed', 'paid_issue_retrying', 'paid_delivery_failed', 'shown_error:'])
        assert.match(app, new RegExp(`reportWebError\\(\\s*[\`']${code}`), code);
    assert.match(app, /'paid_delivery_failed'[\s\S]{0,120}severity: 'critical'/);
    assert.match(readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'), /installWebErrorReporting\(\);/);
    const reporter = readFileSync(new URL('../src/lib/errorReports.ts', import.meta.url), 'utf8');
    assert.match(reporter, /analyticsEnabled && getAnalyticsChoice\(\) === 'allow'/, 'reports follow the analytics preference');
    assert.match(reporter, /credentials: 'omit'/);
});

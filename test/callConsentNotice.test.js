const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const notice = 'Tell the other people on the call and get their consent where the law requires it.';
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\s+/g, ' ');

test('onboarding and the start screen remind users to get consent from others on the call', () => {
    assert.ok(read('src/components/views/OnboardingView.js').includes(notice));
    assert.ok(read('src/components/views/MainView.js').includes(notice));
});

test('the Store listing carries the same consent reminder', () => {
    const listing = JSON.parse(read('packaging/store/submission.json'));
    assert.match(listing.description, /get their consent where the law requires it/);
});

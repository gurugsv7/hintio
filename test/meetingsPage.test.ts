import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { campaignQuery, laptopLink, pageAddress } from '../src/lib/campaign';
import { meetingAudioModes, meetingCases } from '../src/marketing/demoContent';
import { meetingQuestions } from '../src/marketing/faqs';
import { canonicalUrl, pageForPath, pages } from '../src/marketing/pages';
import { structuredData } from '../src/marketing/structuredData';

test('the meetings page has its own address and is listed for search engines', () => {
    assert.equal(pageForPath('/meetings'), '/meetings');
    assert.equal(pageForPath('/meetings/'), '/meetings');
    assert.equal(canonicalUrl('/meetings'), 'https://www.hintio.tech/meetings');
    assert.ok(!pages['/meetings'].hidden && !pages['/meetings'].canonical);
    assert.match(JSON.stringify(structuredData('/meetings')), /FAQPage/);
});

test('campaign tags on the meetings link reach the download page and the laptop link', () => {
    const tags = 'utm_source=instagram&utm_medium=reel&utm_campaign=launchweek&utm_content=day1';
    const campaign = campaignQuery(`?${tags}`);
    assert.equal(pageAddress('/download', campaign), `/download?${tags}`);
    assert.equal(laptopLink(campaign), `https://www.hintio.tech/download?${tags}`);
    assert.equal(pageAddress('/download', ''), '/download');
    assert.equal(pageAddress('/pricing', campaign), '/pricing');
});

test('the meetings page names the four audio settings and stays honest', () => {
    assert.deepEqual(
        meetingAudioModes.map(mode => mode.name),
        ['Speaker Only', 'Microphone Only', 'Both', 'No Audio']
    );
    const copy = [
        readFileSync(new URL('../src/marketing/MeetingsPage.tsx', import.meta.url), 'utf8'),
        JSON.stringify([meetingCases, meetingQuestions, pages['/meetings']]),
    ].join('\n');
    assert.match(copy, /permission/i);
    assert.match(copy, /AI can be (confidently )?wrong/);
    assert.doesNotMatch(copy, /undetect|invisible|secretly|cheat|testimonial/i);
});

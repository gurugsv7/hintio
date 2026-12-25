import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { productionRelease } from '../src/lib/productionRelease';
import { previewRelease } from '../src/lib/previewRelease';
import { abortable, withDeadline } from '../src/lib/checkoutReliability';
const source = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
// Trial-flow tests below exercise the preserved claim path as if trials were reopened.
const trialsOn = { ...productionRelease, freeTrialsEnabled: true };
const trialsOff = { ...productionRelease, freeTrialsEnabled: false };
function actualFunction(name: string, context: Record<string, unknown>) {
    let declaration: ts.VariableDeclaration | undefined;
    function visit(node: ts.Node) {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) declaration = node;
        ts.forEachChild(node, visit);
    }
    visit(parsed);
    assert(declaration);
    const compiled = ts.transpileModule(`const fn=${declaration.initializer!.getText(parsed)};fn;`, {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    return vm.runInNewContext(compiled, { trackWebEvent: () => {}, productionRelease: trialsOn, abortable, withDeadline, ...context });
}
test('stable installer download opens 1.0.21 and the SmartScreen install guide', () => {
    const opened: unknown[][] = [];
    const guides: unknown[] = [];
    const download = actualFunction('triggerDownload', {
        debugLog: () => {},
        previewRelease,
        productionRelease,
        windowsDownloadUrl: productionRelease.windowsDownloadUrl,
        window: { open: (...args: unknown[]) => opened.push(args) },
        setInstallGuide: (release: unknown) => guides.push(release),
    });
    download();
    assert.equal(opened.length, 1);
    assert.match(String(opened[0][0]), /\/download\/v1\.0\.21\/Hintio-1\.0\.21\.Setup\.exe$/);
    assert.deepEqual(JSON.parse(JSON.stringify(guides)), [
        { version: '1.0.21', windowsDownloadUrl: productionRelease.windowsDownloadUrl, checksumUrl: productionRelease.checksumUrl },
    ]);

    download('preview');
    assert.equal(opened[1][0], previewRelease.windowsDownloadUrl);
    assert.deepEqual(JSON.parse(JSON.stringify(guides[1])), {
        version: previewRelease.version,
        windowsDownloadUrl: previewRelease.windowsDownloadUrl,
        checksumUrl: previewRelease.checksumUrl,
    });
});
test('signed-out trial user is asked to sign in before a key is claimed', async () => {
    let auth = false;
    const click = actualFunction('handleDownloadClick', {
        setAuthError: () => {},
        setAuthIntent: () => {},
        supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }) } },
        setIsAuthModalOpen: (value: boolean) => (auth = value),
        claimTrialAndDownload: () => assert.fail('Must sign in first'),
    });
    await click();
    assert.equal(auth, true);
});
test('a session check that fails shows a retry message instead of doing nothing', async () => {
    let error: unknown;
    let auth = false;
    const click = actualFunction('handleDownloadClick', {
        setAuthError: (value: unknown) => (error = value),
        setAuthIntent: () => {},
        supabase: { auth: { getSession: async () => Promise.reject(new Error('offline')) } },
        setIsAuthModalOpen: (value: boolean) => (auth = value),
        claimTrialAndDownload: () => assert.fail('No session'),
    });
    await click();
    assert.equal(error, 'Could not check sign-in. Please retry.');
    assert.equal(auth, true);
});
test('a failed Google redirect reopens the dialog with the reason and stops the spinner', async () => {
    const state: Record<string, unknown> = {};
    const oauth = actualFunction('startGoogleSignIn', {
        URL,
        Error,
        authIntent: 'download',
        setAuthError: (value: unknown) => (state.error = value),
        setIsAuthModalOpen: (value: unknown) => (state.auth = value),
        setIsSigningIn: (value: unknown) => (state.busy = value),
        AUTH_INTENT_STORAGE_KEY: 'hintio_auth_intent',
        window: { localStorage: { setItem: () => { throw new Error('storage blocked'); } }, location: { href: 'https://www.hintio.tech/', assign: () => {} } },
        supabase: { auth: { signInWithOAuth: async () => Promise.reject(new Error('Network down')) } },
    });
    await oauth();
    assert.deepEqual(state, { error: 'Network down', auth: true, busy: false });
});
test('signed-in trial user goes to key issuance', async () => {
    let claims = 0;
    const click = actualFunction('handleDownloadClick', {
        setAuthError: () => {},
        setAuthIntent: () => {},
        supabase: { auth: { getSession: async () => ({ data: { session: {} }, error: null }) } },
        setIsAuthModalOpen: () => assert.fail('Already signed in'),
        claimTrialAndDownload: async () => claims++,
    });
    await click();
    assert.equal(claims, 1);
});
test('OAuth download continuation retrieves a trial key', async () => {
    let claims = 0;
    const next = actualFunction('continueIntent', {
        debugLog: () => {},
        clearIntentMarkers: () => {},
        setIsAuthModalOpen: () => {},
        setAuthIntent: () => {},
        claimTrialAndDownload: async () => claims++,
    });
    await next('download');
    assert.equal(claims, 1);
});
test('preview visitors sign in, keep their installer choice after OAuth, and download only from the key dialog', async () => {
    let intent: unknown;
    let auth = false;
    const click = actualFunction('handleDownloadClick', {
        setAuthError: () => {},
        setAuthIntent: (value: unknown) => (intent = value),
        supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }) } },
        setIsAuthModalOpen: (value: boolean) => (auth = value),
        claimTrialAndDownload: () => assert.fail('Must sign in first'),
    });
    await click('download_preview');
    assert.equal(intent, 'download_preview');
    assert.equal(auth, true);

    let claims = 0;
    const next = actualFunction('continueIntent', {
        debugLog: () => {},
        clearIntentMarkers: () => {},
        setAuthIntent: (value: unknown) => (intent = value),
        claimTrialAndDownload: async () => claims++,
    });
    intent = undefined;
    await next('download_preview');
    assert.equal(intent, 'download_preview');
    assert.equal(claims, 1);

    const opened: unknown[] = [];
    const download = actualFunction('triggerDownload', {
        debugLog: () => {},
        previewRelease,
        productionRelease,
        window: { open: (url: unknown) => opened.push(url) },
        setInstallGuide: () => {},
    });
    const finish = actualFunction('downloadAfterTrialKey', {
        setIsTrialModalOpen: () => {},
        setIsKeyCopied: () => {},
        authIntent: intent,
        triggerDownload: download,
    });
    finish();
    assert.deepEqual(opened, [previewRelease.windowsDownloadUrl]);
});
test('preview Google sign-in uses the allowed root callback with the preview intent', async () => {
    let redirectTo: string | undefined;
    const oauth = actualFunction('startGoogleSignIn', {
        URL,
        authIntent: 'download_preview',
        setAuthError: () => {},
        setIsAuthModalOpen: () => {},
        setIsSigningIn: () => {},
        debugLog: () => {},
        AUTH_INTENT_STORAGE_KEY: 'hintio_auth_intent',
        window: {
            localStorage: { setItem: () => {} },
            location: { href: 'https://www.hintio.tech/download', assign: () => {} },
        },
        supabase: {
            auth: {
                signInWithOAuth: async (options: { provider: string; options: { redirectTo: string } }) => {
                    assert.equal(options.provider, 'google');
                    redirectTo = options.options.redirectTo;
                    return { data: { url: 'https://accounts.google.com/' }, error: null };
                },
            },
        },
    });
    await oauth();
    assert.equal(redirectTo, 'https://www.hintio.tech/?intent=download_preview');
});
for (const isNew of [true, false])
    test('trial key shown before download including returning user ' + isNew, async () => {
        const state: Record<string, unknown> = {};
        let requests = 0;
        const claim = actualFunction('claimTrialAndDownload', {
            getTrialDeviceId: () => '11111111-1111-4111-8111-111111111111',
            window: { localStorage: {} },
            supabase: {
                functions: {
                    invoke: async (name: string, options: any) => {
                        assert.equal(name, 'claim-trial-access');
                        assert(options.body.deviceId);
                        requests++;
                        return { data: { access_key: 'SYNTHETIC_TRIAL_KEY', is_new: isNew }, error: null };
                    },
                },
            },
            withDeadline: (fn: Function) => fn({}),
            setAuthError: (v: unknown) => (state.error = v),
            setIsAuthModalOpen: (v: unknown) => (state.auth = v),
            setTrialKey: (v: unknown) => (state.key = v),
            setIsKeyCopied: () => {},
            setIsTrialModalOpen: (v: unknown) => (state.modal = v),
        });
        await claim();
        assert.equal(requests, 1);
        assert.equal(state.key, 'SYNTHETIC_TRIAL_KEY');
        assert.equal(state.modal, true);
        assert.equal(state.auth, false);
    });
test('production and preserved Store candidate remain separate with free trials open', () => {
    assert.equal(productionRelease.version, '1.0.21');
    assert.match(productionRelease.checksumUrl, /\/download\/v1\.0\.21\/SHA256SUMS\.txt$/);
    assert.equal(productionRelease.storeCandidateVersion, '1.0.6');
    assert.equal(productionRelease.freeTrialsEnabled, true);
});

test('with trials switched off, download buttons go straight to the installer without sign-in or a trial claim', async () => {
    const downloads: unknown[] = [];
    const click = actualFunction('handleDownloadClick', {
        productionRelease: trialsOff,
        setAuthError: () => assert.fail('No auth step'),
        setAuthIntent: () => assert.fail('No auth step'),
        supabase: { auth: { getSession: async () => assert.fail('No session lookup') } },
        setIsAuthModalOpen: () => assert.fail('No sign-in dialog'),
        claimTrialAndDownload: async () => assert.fail('No trial claim'),
        triggerDownload: (channel: unknown) => downloads.push(channel),
    });
    await click();
    await click('download_preview');
    assert.deepEqual(downloads, ['production', 'preview']);
});
test('with trials switched off, a stale OAuth download intent downloads instead of claiming a trial', async () => {
    const downloads: unknown[] = [];
    const next = actualFunction('continueIntent', {
        productionRelease: trialsOff,
        debugLog: () => {},
        clearIntentMarkers: () => {},
        setIsAuthModalOpen: () => {},
        setAuthIntent: () => {},
        claimTrialAndDownload: async () => assert.fail('No trial claim'),
        triggerDownload: (channel: unknown) => downloads.push(channel),
    });
    await next('download_preview');
    assert.deepEqual(downloads, ['preview']);
});

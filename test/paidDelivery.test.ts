import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { readPendingLicense, rememberPendingLicense, forgetPendingLicense } from '../src/lib/pendingLicense';
import {
    REQUEST_TIMEOUT_MS,
    LICENSE_LOOKUP_TIMEOUT_MS,
    CHECKOUT_TIMEOUT_MS,
    KEY_RECOVERY_TIMEOUT_MS,
    withDeadline,
    abortable,
    recoverLicenseKeyAutomatically,
} from '../src/lib/checkoutReliability';

const source = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const app = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'App') as ts.FunctionDeclaration;
const declaration = app
    .body!.statements.filter(ts.isVariableStatement)
    .flatMap(node => [...node.declarationList.declarations])
    .find(node => ts.isIdentifier(node.name) && node.name.text === 'deliverPaidLicense')!;
const runnable = ts.transpileModule(`const deliver = ${declaration.initializer!.getText(parsed)}; deliver;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

function setup(issue: () => Promise<string>, recover: (plan: string, signal: AbortSignal) => Promise<string>, storage = new Map<string, string>(), pending: { plan: string; reference: string } | null = { plan: 'yearly', reference: 'PAID-REFERENCE' }) {
    const values: Record<string, unknown> = {};
    const controllerRef: { current: AbortController | null } = { current: null };
    const storageAccess = {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
            storage.set(k, v);
        },
        removeItem: (k: string) => {
            storage.delete(k);
        },
    };
    const context: Record<string, unknown> = {
        pendingLicense: readPendingLicense(storageAccess) || pending,
        licenseRecoveryInFlightRef: { current: false },
        licenseRecoveryControllerRef: controllerRef,
        AbortController,
        abortable,
        window: { localStorage: storageAccess, sessionStorage: storageAccess },
        reportWebError: () => {},
        rememberPendingLicense,
        forgetPendingLicense,
        issuePaidLicenseKey: issue,
        fetchPaidLicenseKey: recover,
    };
    for (const name of [
        'PendingLicense',
        'IsPendingLicenseOpen',
        'IsRecoveringLicense',
        'IsCheckoutLoading',
        'PaidLicensePlan',
        'PaidLicenseKey',
        'IsPaidLicenseCopied',
        'IsPaidLicenseModalOpen',
    ]) {
        context[`set${name}`] = (value: unknown) => {
            values[name] = value;
        };
    }
    return {
        values,
        storage,
        stop: () => controllerRef.current?.abort(),
        deliver: vm.runInNewContext(runnable, context) as (plan: string, response?: { razorpay_payment_id: string }) => Promise<void>,
    };
}

test('payment feedback and download panel appear immediately; a delayed issued key is still delivered', async () => {
    let finish!: (key: string) => void;
    let issues = 0;
    const fake = setup(
        () => {
            issues++;
            return new Promise(resolve => {
                finish = resolve;
            });
        },
        async () => assert.fail('Unexpected fallback')
    );
    const first = fake.deliver('yearly', { razorpay_payment_id: 'PAID-REFERENCE' });
    assert.equal(fake.values.IsPendingLicenseOpen, true);
    assert.equal(fake.values.IsCheckoutLoading, false);
    assert.equal(fake.values.IsRecoveringLicense, true);
    await fake.deliver('yearly', { razorpay_payment_id: 'PAID-REFERENCE' });
    assert.equal(issues, 1);
    finish('DEMO-ISSUED-KEY');
    await first;
    assert.equal(fake.values.PaidLicenseKey, 'DEMO-ISSUED-KEY');
    assert.equal(fake.values.PaidLicensePlan, 'yearly');
    assert.equal(fake.values.IsPaidLicenseModalOpen, true);
    assert.equal(fake.values.IsPendingLicenseOpen, false);
    assert.equal(fake.storage.size, 0);
});

test('issuer failure recovers the selected-plan key without starting another payment', async () => {
    const fake = setup(
        async () => {
            throw Error('Timeout');
        },
        async plan => {
            assert.equal(plan, 'monthly');
            return 'DEMO-RECOVERED';
        }
    );
    await fake.deliver('monthly', { razorpay_payment_id: 'PAID-REFERENCE' });
    assert.equal(fake.values.PaidLicenseKey, 'DEMO-RECOVERED');
});

test('failed recovery keeps the reference; retry/resume only reads the existing license', async () => {
    let issues = 0;
    let reads = 0;
    const fake = setup(
        async () => {
            issues++;
            throw Error('Offline');
        },
        async () => {
            reads++;
            if (reads === 1) throw Error('Not ready');
            return 'DEMO-LATE-KEY';
        }
    );
    await fake.deliver('yearly', { razorpay_payment_id: 'PAID-REFERENCE' });
    assert.equal(fake.values.IsRecoveringLicense, false);
    assert.equal(fake.values.IsPendingLicenseOpen, true);
    assert.match(fake.storage.get('hintio_pending_license')!, /PAID-REFERENCE/);
    assert.equal(fake.values.PaidLicenseKey, undefined);
    await fake.deliver('yearly');
    assert.equal(issues, 1);
    assert.equal(reads, 2);
    assert.equal(fake.values.PaidLicenseKey, 'DEMO-LATE-KEY');
    assert.equal(fake.storage.size, 0);
});

const noIssue = async () => assert.fail('Asking for a key must not issue one');

test('asking for a key without a payment does not mark the browser as waiting for a purchase', async () => {
    const fake = setup(noIssue, async () => Promise.reject(Error('No purchase')), new Map(), null);
    await fake.deliver('monthly');
    assert.equal(fake.storage.size, 0);
    assert.equal(fake.values.PendingLicense, undefined);
    assert.equal(fake.values.IsPendingLicenseOpen, true);
});

test('asking for another plan keeps the payment that is still waiting for its key', async () => {
    const waiting = JSON.stringify({ plan: 'yearly', reference: 'PAID-REFERENCE' });
    const fake = setup(noIssue, async () => 'DEMO-MONTHLY-KEY', new Map([['hintio_pending_license', waiting]]));
    await fake.deliver('monthly');
    assert.equal(fake.values.PaidLicenseKey, 'DEMO-MONTHLY-KEY');
    assert.equal(fake.storage.get('hintio_pending_license'), waiting);
    assert.equal(fake.values.PendingLicense, undefined);
});

test('shorter checkout deadlines preserve the longer nonblocking key recovery window', () => {
    assert.equal(REQUEST_TIMEOUT_MS, 8000);
    assert.equal(CHECKOUT_TIMEOUT_MS, 15000);
    assert.equal(KEY_RECOVERY_TIMEOUT_MS, 30000);
});

// Advance the real production deadlines with a virtual clock, including promise continuations.
async function advance(t: TestContext, milliseconds: number) {
    for (let elapsed = 0; elapsed < milliseconds; elapsed += 1000) {
        t.mock.timers.tick(Math.min(1000, milliseconds - elapsed));
        for (let microtask = 0; microtask < 30; microtask++) await Promise.resolve();
    }
}

test('a key created at 20 seconds is delivered after the actual 8-second issuance deadline', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    let issuerAborted = false;
    let issues = 0;
    let keyReady = false;
    const plans: string[] = [];
    // Represents a delayed webhook/server result; no network or real payment is used.
    setTimeout(() => {
        keyReady = true;
    }, 20_000);
    const fake = setup(
        () => {
            issues++;
            return withDeadline(signal => {
                signal.addEventListener('abort', () => {
                    issuerAborted = true;
                });
                return new Promise<string>(() => {});
            });
        },
        (plan, signal) =>
            recoverLicenseKeyAutomatically(
                plan as 'monthly' | 'yearly',
                async requestedPlan => {
                    plans.push(requestedPlan);
                    return keyReady
                        ? { data: { licenseKey: 'DEMO-DELAYED-KEY', plan: requestedPlan }, error: null }
                        : { data: null, error: { status: 404 } };
                },
                signal
            )
    );
    const delivery = fake.deliver('yearly', { razorpay_payment_id: 'PAID-REFERENCE' });
    await advance(t, 8000);
    assert.equal(issuerAborted, true);
    assert.equal(fake.values.IsPendingLicenseOpen, true);
    assert.equal(fake.values.PaidLicenseKey, undefined);
    await advance(t, 20_000);
    await delivery;
    assert.equal(fake.values.PaidLicenseKey, 'DEMO-DELAYED-KEY');
    assert.equal(issues, 1);
    assert.ok(plans.length > 1);
    assert.ok(plans.every(plan => plan === 'yearly'));
    assert.equal(fake.storage.size, 0);
});

test('a key arriving at 60 seconds is delivered automatically after tab reload without reissuing or paying', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
    let keyReady = false;
    let issues = 0;
    setTimeout(() => {
        keyReady = true;
    }, 60_000);
    const recover = (plan: string, signal: AbortSignal) =>
        recoverLicenseKeyAutomatically(
            plan as 'monthly' | 'yearly',
            async requestedPlan =>
                keyReady
                    ? { data: { licenseKey: 'DEMO-LATE-WEBHOOK-KEY', plan: requestedPlan }, error: null }
                    : { data: null, error: { status: 404 } },
            signal
        );
    const fake = setup(() => {
        issues++;
        return withDeadline(() => new Promise<string>(() => {}));
    }, recover);
    const first = fake.deliver('monthly', { razorpay_payment_id: 'PAID-REFERENCE' });
    await advance(t, 40_000);
    assert.equal(fake.values.IsRecoveringLicense, true);
    assert.equal(fake.values.IsPendingLicenseOpen, true);
    assert.match(fake.storage.get('hintio_pending_license')!, /PAID-REFERENCE/);
    fake.stop();
    await first;
    // New controller with the persisted tab state: same path used by the mount effect.
    const reloaded = setup(async () => assert.fail('Reload must not reissue or charge'), recover, fake.storage);
    const resumed = reloaded.deliver('monthly');
    await advance(t, 30_000);
    await resumed;
    assert.equal(reloaded.values.PaidLicenseKey, 'DEMO-LATE-WEBHOOK-KEY');
    assert.equal(reloaded.values.PaidLicensePlan, 'monthly');
    assert.equal(issues, 1);
    assert.equal(fake.storage.size, 0);
});

test('the actual paid-key lookup gives the SDK the full reconciliation timeout', async () => {
    const lookup = app
        .body!.statements.filter(ts.isVariableStatement)
        .flatMap(node => [...node.declarationList.declarations])
        .find(node => ts.isIdentifier(node.name) && node.name.text === 'fetchPaidLicenseKey')!;
    const code = ts.transpileModule(`const lookup=${lookup.initializer!.getText(parsed)};lookup;`, {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    let calls = 0;
    const fetchKey = vm.runInNewContext(code, {
        supabase: {
            functions: {
                invoke: async (name: string, options: { timeout: number; body: { plan: string }; signal: AbortSignal }) => {
                    calls++;
                    assert.equal(name, 'get-my-license');
                    assert.equal(options.timeout, LICENSE_LOOKUP_TIMEOUT_MS);
                    assert.equal(options.signal.aborted, false);
                    return { data: { licenseKey: 'DEMO-LOOKUP-KEY', plan: options.body.plan }, error: null };
                },
            },
        },
        recoverLicenseKeyAutomatically,
        LICENSE_LOOKUP_TIMEOUT_MS,
        pendingPaymentReference: () => undefined,
        window: { localStorage: {}, sessionStorage: {} },
    });
    assert.equal(await fetchKey('yearly', new AbortController().signal), 'DEMO-LOOKUP-KEY');
    assert.equal(calls, 1);
});

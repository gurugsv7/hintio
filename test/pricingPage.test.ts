import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { productionRelease } from '../src/lib/productionRelease';

const localRequire = createRequire(import.meta.url);
let release = { ...productionRelease, freeTrialsEnabled: true };
let currency: 'INR' | 'USD' = 'INR';
const source = fs.readFileSync(new URL('../src/marketing/PricingPage.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const HolidayOffer = () => null;
const scope = {
    exports: {} as Record<string, any>,
    require: (name: string) => {
        if (name.endsWith('.css')) return {};
        if (name === '../lib/productAnalytics') return { trackWebEvent: () => {} };
        if (name === './Holiday') return { HolidayOffer };
        if (name === '../lib/currency') return { ...localRequire('../src/lib/currency.ts'), useCurrency: () => currency };
        if (name.includes('BillingManager')) return { default: () => null };
        if (name.includes('productionRelease'))
            return {
                get productionRelease() {
                    return release;
                },
            };
        return localRequire(name);
    },
};
vm.runInNewContext(compiled, scope);
type Element = { type?: string; props: { children?: unknown; onClick?: () => void; disabled?: boolean; href?: string } };
function elements(node: unknown): Element[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!node || typeof node !== 'object' || !('props' in node)) return [];
    const el = node as Element;
    return [el, ...elements(el.props.children)];
}
function text(node: unknown): string {
    if (Array.isArray(node)) return node.map(text).join('');
    if (typeof node === 'string') return node;
    if (node && typeof node === 'object' && 'props' in node) return text((node as Element).props.children);
    return '';
}
function fixture(loading = false, trials = true, shown: 'INR' | 'USD' = 'INR') {
    currency = shown;
    release = { ...productionRelease, freeTrialsEnabled: trials };
    const calls: string[] = [];
    const root = scope.exports.default({
        onDownload: () => calls.push('trial'),
        onUpgrade: (plan: string) => calls.push('buy:' + plan),
        onRecover: (plan: string) => calls.push('recover:' + plan),
        onMacDownload: () => calls.push('mac'),
        onInstallerDownload: () => calls.push('installer'),
        checkoutLoading: loading,
    });
    const nodes = elements(root);
    return {
        calls,
        nodes,
        button: (label: string) => {
            const button = nodes.find(n => n.type === 'button' && text(n.props.children).includes(label));
            assert(button, 'Missing action: ' + label);
            return button;
        },
    };
}
test('the holiday offer buys and recovers the holiday plan', () => {
    const f = fixture();
    const offer = f.nodes.find(n => (n.type as unknown) === HolidayOffer)!.props as unknown as { onBuy: () => void; onRecover: () => void };
    offer.onBuy();
    offer.onRecover();
    assert.deepEqual(f.calls, ['buy:holiday', 'recover:holiday']);
});
test('free trial action claims trial without opening paid checkout', () => {
    const f = fixture();
    f.button('Try Hintio free').props.onClick!();
    assert.deepEqual(f.calls, ['trial']);
});
test('each paid choice forwards the exact plan without claiming a trial', () => {
    const f = fixture();
    f.button('Choose monthly').props.onClick!();
    f.button('Choose yearly').props.onClick!();
    assert.deepEqual(f.calls, ['buy:monthly', 'buy:yearly']);
});
test('returning customers recover the matching plan without paying again', () => {
    const f = fixture();
    f.button('Retrieve monthly key').props.onClick!();
    f.button('Retrieve yearly key').props.onClick!();
    assert.deepEqual(f.calls, ['recover:monthly', 'recover:yearly']);
});
test('pending checkout disables both paid choices while retaining trial and recovery actions', () => {
    const f = fixture(true);
    const pending = f.nodes.filter(n => n.type === 'button' && text(n.props.children).includes('Opening checkout'));
    assert.equal(pending.length, 2);
    assert(pending.every(n => n.props.disabled));
    assert(!f.button('Try Hintio free').props.disabled);
    assert(!f.button('Retrieve monthly key').props.disabled);
});
test('existing key download stays on the stable installer independently of trial issuance', () => {
    const f = fixture();
    const a = f.nodes.find(n => n.type === 'a' && text(n.props.children).includes('Download Windows app'));
    assert.equal(a?.props.href, productionRelease.windowsDownloadUrl);
    assert.deepEqual(f.calls, []);
    let prevented = false;
    (a!.props.onClick as unknown as (event: { preventDefault: () => void }) => void)({ preventDefault: () => (prevented = true) });
    assert.equal(prevented, true);
    assert.deepEqual(f.calls, ['installer'], 'opens the installer download and the SmartScreen guide, not the trial flow');
});

test('with trials switched off, pricing shows only the paid plans and no trial wording', () => {
    const f = fixture(false, false);
    assert.equal(f.nodes.some(n => n.type === 'button' && text(n.props.children).includes('Try Hintio free')), false);
    assert.equal(f.nodes.some(n => text(n.props.children).includes('Free trial')), false);
    f.button('Choose monthly');
    f.button('Choose yearly');
});

test('India sees rupee prices', () => {
    const all = text(fixture().nodes.map(n => n.props.children));
    for (const price of ['₹2,049', '₹14,000']) assert(all.includes(price), 'Missing ' + price);
    assert(!all.includes('$22'));
});
test('everyone else sees dollar prices and that checkout charges in rupees', () => {
    const all = elements(fixture(false, true, 'USD').nodes[0]).map(n => text(n.props.children)).join(' ');
    for (const price of ['$22', '$152', '$112']) assert(all.includes(price), 'Missing ' + price);
    assert(all.includes('charged in rupees'));
});

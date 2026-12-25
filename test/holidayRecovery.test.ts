import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const localRequire = createRequire(import.meta.url);
const source = fs.readFileSync(new URL('../src/marketing/Holiday.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

for (const active of [true, false]) {
    test(`holiday buyers can retrieve their key ${active ? 'during' : 'after'} the offer`, () => {
        const scope = {
            exports: {} as Record<string, ComponentType<Record<string, unknown>>>,
            require: (name: string) => {
                if (name.endsWith('.css')) return {};
                if (name === '../lib/holiday') return { holidayActive: () => active };
                return localRequire(name.startsWith('../lib/') ? name.replace('../lib/', '../src/lib/') + '.ts' : name);
            },
        };
        vm.runInNewContext(compiled, scope);
        const markup = renderToStaticMarkup(createElement(scope.exports.HolidayOffer, { busy: false, onBuy: () => {}, onRecover: () => {} }));
        assert.match(markup, /Retrieve holiday key/);
        assert.equal(markup.includes('Get 2 months'), active);
    });
}

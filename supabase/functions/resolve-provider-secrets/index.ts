// Access-key check for app versions up to 1.0.4. They can no longer start sessions; later versions use managed-runtime.
// @ts-nocheck
import { classifyServerOnly, withErrorAlerts } from '../_shared/errorAlerts.ts';
const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-intent,x-runtime-secret',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    'Cache-Control': 'no-store',
};
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const upgrade = () =>
    reply({ error: 'A Hintio security update is required. Contact admin@builtbygsv.in.', code: 'UPDATE_REQUIRED', secretsIssued: false }, 426);
Deno.serve(withErrorAlerts('gateway', 'resolve-provider-secrets', async req => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (req.method !== 'POST') return reply({ error: 'Method not allowed', secretsIssued: false }, 405);
    if (!req.headers.get('content-type')?.toLowerCase().includes('application/json'))
        return reply({ error: 'JSON required', secretsIssued: false }, 415);
    try {
        if (req.headers.has('x-runtime-secret')) return upgrade(); // No internal bypass, including empty header.
        const reader = req.body?.getReader();
        if (!reader) return reply({ error: 'Invalid request', secretsIssued: false }, 400);
        let bytes = 0;
        const chunks = [];
        while (true) {
            const item = await reader.read();
            if (item.done) break;
            bytes += item.value.length;
            if (bytes > 1024) {
                await reader.cancel();
                return reply({ error: 'Request too large', secretsIssued: false }, 413);
            }
            chunks.push(item.value);
        }
        const joined = new Uint8Array(bytes);
        let offset = 0;
        for (const c of chunks) {
            joined.set(c, offset);
            offset += c.length;
        }
        let p;
        try {
            p = JSON.parse(new TextDecoder().decode(joined));
        } catch {
            return reply({ error: 'Invalid request', secretsIssued: false }, 400); // The sender's mistake, not an outage.
        }
        if (!p || typeof p !== 'object' || Array.isArray(p) || (p.consume !== undefined && typeof p.consume !== 'boolean'))
            return reply({ error: 'Invalid request', secretsIssued: false }, 400);
        const auth = req.headers.get('authorization') || '';
        const token = /^Bearer\s+([A-Za-z0-9_-]{6,256})$/i.exec(auth)?.[1] || '';
        if (!token || token.startsWith('HGW-')) return reply({ error: 'Access denied', secretsIssued: false }, 401);
        if (p.accessToken !== undefined && (typeof p.accessToken !== 'string' || p.accessToken.trim() !== token))
            return reply({ error: 'Access denied', secretsIssued: false }, 401);
        const url = Deno.env.get('SUPABASE_URL') || '';
        const anon = Deno.env.get('SUPABASE_ANON_KEY') || '';
        if (!url || !anon) return reply({ error: 'Access service unavailable', secretsIssued: false }, 503);
        if (![anon, 'sb_publishable_3QAlmxPFz8uNsjg1GaV00A_fznmgMEm'].includes(req.headers.get('apikey') || ''))
            return reply({ error: 'Access denied', secretsIssued: false }, 401);
        if (req.headers.get('x-client-intent') !== 'desktop-runtime') return reply({ error: 'Access denied', secretsIssued: false }, 403);
        if (p.consume !== true) {
            const result = await fetch(url + '/functions/v1/managed-runtime', {
                method: 'POST',
                headers: {
                    Authorization: auth,
                    apikey: anon,
                    'Content-Type': 'application/json',
                    ...(req.headers.get('x-hintio-audit') === '1' ? { 'X-Hintio-Audit': '1' } : {}),
                },
                body: JSON.stringify({ operation: 'status' }),
                signal: AbortSignal.timeout(15000),
            });
            const body = await result.json();
            // Construct an allowlisted nonsecret shape even if the upstream response changes.
            const d = body.data || {};
            const c = d.providerConfiguration || {};
            return reply(
                result.ok
                    ? {
                          success: true,
                          data: {
                              providerMode: d.providerMode,
                              llmProvider: d.llmProvider,
                              openaiModel: d.openaiModel,
                              expiresAt: d.expiresAt,
                              maxInterviews: d.maxInterviews,
                              interviewsUsed: d.interviewsUsed,
                              interviewsRemaining: d.interviewsRemaining,
                              providerConfiguration: { openaiConfigured: !!c.openaiConfigured, groqConfigured: !!c.groqConfigured },
                              secretsIssued: false,
                          },
                      }
                    : { error: 'Access service rejected validation', secretsIssued: false },
                result.status
            );
        }
        return upgrade(); // Starting a session needs a newer app. No credit is used.
    } catch {
        return reply({ error: 'Invalid request or unavailable access service', secretsIssued: false }, 503);
    }
}, classifyServerOnly, { heedAuditMark: true }));

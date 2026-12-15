// A local stand-in for the managed-runtime gateway, with switchable failures.
// Speaks the same protocol as supabase/functions/managed-runtime: status, session, chat, transcribe, close.
const http = require('node:http');
const crypto = require('node:crypto');

function startFakeGateway() {
    const state = {
        transcribe: 'ok', // ok | busy | fail | hang | slow | empty
        chat: 'ok', // ok | busy | fail | hang | slow | stall | garbage | huge
        transcripts: [], // queued transcript texts; empty queue gives `defaultTranscript`
        defaultTranscript: '',
        slowMs: 4000,
        calls: [],
        sessions: new Set(),
        closed: new Set(),
        validKeys: new Set(['HQA-fake-audit-key']),
        lastChatMessages: null,
        chatLog: [],
    };
    const open = new Set();

    const server = http.createServer(async (req, res) => {
        open.add(res);
        res.on('close', () => open.delete(res));
        let raw = '';
        for await (const chunk of req) raw += chunk;
        let p = {};
        try {
            p = JSON.parse(raw || '{}');
        } catch {
            return send(res, 400, { error: 'Invalid JSON' });
        }
        const credential = String(req.headers.authorization || '').replace(/^Bearer /i, '');
        state.calls.push({ op: p.operation, at: Date.now(), bytes: raw.length });

        if (p.operation === 'status' || p.operation === 'session') {
            if (!state.validKeys.has(credential)) return send(res, 401, { error: 'Access token is invalid or expired.' });
            const data = { openaiModel: 'gpt-audit-fake', maxInterviews: 300, interviewsUsed: 1, interviewsRemaining: 299, planType: 'paid_qa' };
            if (p.operation === 'session') {
                const token = 'HGW-' + crypto.randomBytes(32).toString('hex');
                state.sessions.add(token);
                Object.assign(data, { gatewayToken: token, gatewayExpiresAt: new Date(Date.now() + 3 * 3600_000).toISOString() });
            }
            return send(res, 200, { data });
        }
        if (!credential.startsWith('HGW-')) return send(res, 401, { error: 'Access denied' });
        if (!state.sessions.has(credential) || state.closed.has(credential)) return send(res, 403, { error: 'Session expired' });
        if (p.operation === 'close') {
            state.closed.add(credential);
            return send(res, 200, { data: { closed: true } });
        }
        if (p.operation === 'transcribe') {
            const mode = state.transcribe;
            if (mode === 'busy') return send(res, 429, { error: 'AI service is busy. Try again shortly.' });
            if (mode === 'fail') return send(res, 502, { error: 'AI service request failed' });
            if (mode === 'hang') return; // never answers
            if (mode === 'slow') await sleep(state.slowMs);
            const text = mode === 'empty' ? '' : state.transcripts.length ? state.transcripts.shift() : state.defaultTranscript;
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end(text ? ' ' + text : '');
        }
        if (p.operation === 'chat') {
            state.lastChatMessages = p.messages;
            state.chatLog.push({ at: Date.now(), hasImage: raw.includes('"image_url"'), stream: Boolean(p.stream) });
            const mode = state.chat;
            if (mode === 'busy') return send(res, 429, { error: 'AI service is busy. Try again shortly.' });
            if (mode === 'fail') return send(res, 502, { error: 'AI service request failed' });
            if (mode === 'hang') return;
            if (mode === 'slow') await sleep(state.slowMs);
            const question = String(p.messages?.at(-1)?.content || '')
                .split('\n')[0]
                .slice(0, 80);
            let answer = `Answer: ${question}. First point about the topic.\n\nSecond point with an example.\n\nThird point to close.`;
            if (mode === 'huge') answer = ('This is a very long answer line that keeps going. ').repeat(1200);
            if (!p.stream) return send(res, 200, { choices: [{ message: { role: 'assistant', content: answer } }] });
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            if (mode === 'garbage') {
                res.write('data: {not json\n\n');
                res.write('event: weird\n\n');
                res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Recovered after a bad line.' } }] })}\n\n`);
                return res.end('data: [DONE]\n\n');
            }
            const tokens = answer.match(/.{1,24}/gs) || [answer];
            for (let i = 0; i < tokens.length; i++) {
                if (mode === 'stall' && i === 3) return; // headers and three tokens, then nothing, connection kept open
                res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: tokens[i] } }] })}\n\n`);
                if (mode !== 'huge') await sleep(15);
            }
            return res.end('data: [DONE]\n\n');
        }
        return send(res, 400, { error: 'Invalid request' });
    });

    return new Promise(resolve =>
        server.listen(0, '127.0.0.1', () => {
            const url = `http://127.0.0.1:${server.address().port}`;
            resolve({
                url,
                state,
                calls: op => state.calls.filter(c => !op || c.op === op),
                reset() {
                    Object.assign(state, { transcribe: 'ok', chat: 'ok', transcripts: [], defaultTranscript: '', slowMs: 4000 });
                },
                close: () =>
                    new Promise(r => {
                        for (const res of open) res.destroy();
                        server.close(r);
                    }),
            });
        })
    );
}

function send(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = { startFakeGateway };

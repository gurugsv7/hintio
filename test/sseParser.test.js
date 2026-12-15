const test = require('node:test');
const assert = require('node:assert/strict');
const { consumeOpenAIStream } = require('../src/utils/sseParser');

function streamBody(chunks) {
    let index = 0;
    return {
        getReader() {
            return {
                async read() {
                    if (index >= chunks.length) return { done: true };
                    return { done: false, value: new TextEncoder().encode(chunks[index++]) };
                },
            };
        },
    };
}

test('preserves JSON events split across arbitrary network chunks', async () => {
    const body = streamBody([
        'data: {"choices":[{"delta":{"cont',
        'ent":"hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}',
        '\n\ndata: [DONE]\n\n',
    ]);
    const tokens = [];
    await consumeOpenAIStream(body, token => tokens.push(token));
    assert.deepEqual(tokens, ['hel', 'lo']);
});

test('ignores comments and empty events', async () => {
    const body = streamBody([': keepalive\n\ndata: {}\n\ndata: [DONE]\n']);
    const tokens = [];
    await consumeOpenAIStream(body, token => tokens.push(token));
    assert.deepEqual(tokens, []);
});

test('a malformed event line is skipped and the rest of the answer still arrives', async () => {
    const body = streamBody(['data: {not json\n\ndata: {"choices":[{"delta":{"content":"kept"}}]}\n\ndata: [DONE]\n\n']);
    const tokens = [];
    await consumeOpenAIStream(body, token => tokens.push(token));
    assert.deepEqual(tokens, ['kept']);
});

test('a stream that stops sending gives up after the idle timeout instead of waiting forever', async () => {
    let cancelled = false;
    const body = {
        getReader() {
            let sent = false;
            return {
                read() {
                    if (!sent) {
                        sent = true;
                        return Promise.resolve({ done: false, value: new TextEncoder().encode('data: {"choices":[{"delta":{"content":"part"}}]}\n\n') });
                    }
                    return new Promise(() => {}); // the connection goes quiet
                },
                cancel() {
                    cancelled = true;
                    return Promise.resolve();
                },
            };
        },
    };
    const tokens = [];
    await assert.rejects(consumeOpenAIStream(body, token => tokens.push(token), { idleTimeoutMs: 50 }), { code: 'STREAM_STALLED' });
    assert.deepEqual(tokens, ['part']);
    assert.equal(cancelled, true);
});

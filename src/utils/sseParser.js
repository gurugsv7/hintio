class StreamStalledError extends Error {
    constructor(ms) {
        super(`No answer data for ${Math.round(ms / 1000)} s`);
        this.name = 'StreamStalledError';
        this.code = 'STREAM_STALLED';
    }
}

function cancelQuietly(reader) {
    try {
        reader.cancel?.()?.catch?.(() => {});
    } catch {}
}

// One read, abandoned if nothing arrives in time. A connection that sends its headers and then
// goes quiet would otherwise hold the answer slot forever: every later question queues behind it.
async function readWithin(reader, idleTimeoutMs) {
    if (!idleTimeoutMs) return reader.read();
    let timer;
    const read = reader.read();
    try {
        return await Promise.race([
            read,
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new StreamStalledError(idleTimeoutMs)), idleTimeoutMs);
            }),
        ]);
    } catch (error) {
        read.catch(() => {});
        cancelQuietly(reader);
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

async function consumeOpenAIStream(body, onToken, { idleTimeoutMs = 0 } = {}) {
    if (!body || typeof body.getReader !== 'function') throw new Error('Streaming response body is unavailable');

    const reader = body.getReader();
    const decoder = new TextDecoder();
    let pending = '';

    // Lines come out of split() whole (the unfinished tail stays in `pending`), so a line that is
    // not valid JSON is a bad event, not half of one: skip it rather than lose the rest of the answer.
    const parseLine = line => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return null;
        const data = trimmed.slice(5).trimStart();
        if (data === '[DONE]') return { done: true };
        if (!data) return null;
        try {
            return { event: JSON.parse(data) };
        } catch {
            console.warn('[Stream] Skipped a malformed event line');
            return null;
        }
    };
    const consumeLine = line => {
        const parsed = parseLine(line);
        if (!parsed) return false;
        if (parsed.done) return true;
        const token = parsed.event.choices?.[0]?.delta?.content || '';
        if (token) onToken(token, parsed.event);
        return false;
    };

    while (true) {
        const { done, value } = await readWithin(reader, idleTimeoutMs);
        pending += decoder.decode(value || new Uint8Array(), { stream: !done });
        const lines = pending.split(/\r?\n/);
        pending = done ? '' : lines.pop() || '';
        for (const line of lines) {
            if (consumeLine(line)) return;
        }
        if (done) return;
    }
}

module.exports = { consumeOpenAIStream, StreamStalledError };

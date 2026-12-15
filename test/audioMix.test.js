const test = require('node:test');
const assert = require('node:assert/strict');
const { mixPcmBase64, createMicMixer } = require('../src/utils/audioMix');

const pcm = values => {
    const b = Buffer.alloc(values.length * 2);
    values.forEach((v, i) => b.writeInt16LE(v, i * 2));
    return b.toString('base64');
};
const samples = base64 => {
    const b = Buffer.from(base64, 'base64');
    return Array.from({ length: b.length / 2 }, (_, i) => b.readInt16LE(i * 2));
};

test('mixing sums the two streams and clips at the 16-bit range', () => {
    assert.deepEqual(samples(mixPcmBase64(pcm([100, -200, 30000]), pcm([50, -50, 10000]))), [150, -250, 32767]);
    assert.deepEqual(samples(mixPcmBase64(pcm([-30000]), pcm([-10000]))), [-32768]);
});

test('in both mode each speaker chunk carries one mic chunk, so the streams are never interleaved', () => {
    const pushed = [];
    const mixer = createMicMixer({ push: data => pushed.push(samples(data)) });
    mixer.mic(pcm([1, 1]));
    mixer.speaker(pcm([10, 10]));
    mixer.speaker(pcm([20, 20])); // no mic chunk waiting
    mixer.mic(pcm([2, 2]));
    mixer.speaker(pcm([30, 30]));
    assert.deepEqual(pushed, [
        [11, 11],
        [20, 20],
        [32, 32],
    ]);
});

test('mic audio still gets through if the speaker stream stalls', () => {
    const pushed = [];
    const mixer = createMicMixer({ push: data => pushed.push(samples(data)[0]), maxWaiting: 2 });
    for (const v of [1, 2, 3, 4]) mixer.mic(pcm([v]));
    assert.deepEqual(pushed, [1, 2]);
    mixer.reset();
    mixer.speaker(pcm([9]));
    assert.deepEqual(pushed, [1, 2, 9]);
});

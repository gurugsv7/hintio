import test from 'node:test';
import assert from 'node:assert/strict';
import { isNewerVersion } from '../src/marketing/DownloadPage';

test('the preview card only shows while the preview is newer than the stable release', () => {
    assert.equal(isNewerVersion('1.0.13', '1.0.14'), false);
    assert.equal(isNewerVersion('1.0.14', '1.0.14'), false);
    assert.equal(isNewerVersion('1.0.15', '1.0.14'), true);
    assert.equal(isNewerVersion('1.1.0', '1.0.99'), true);
});

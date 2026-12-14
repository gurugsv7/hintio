// Public release policy. Do not point buyers at the unsigned Store candidate.
const releaseAssets = 'https://github.com/gurugsv7/hintio/releases/download/v1.0.14';

export const productionRelease = Object.freeze({
    version: '1.0.14',
    windowsDownloadUrl: `${releaseAssets}/Hintio-1.0.14.Setup.exe`,
    checksumUrl: `${releaseAssets}/SHA256SUMS.txt`,
    storeCandidateVersion: '1.0.6',
    // Free trials switched off by the owner on 2026-12-14. Existing trial keys keep working.
    freeTrialsEnabled: false,
});

// Public release policy. Do not point buyers at the unsigned Store candidate.
const releaseAssets = 'https://github.com/gurugsv7/hintio/releases/download/v1.0.15';

export const productionRelease = Object.freeze({
    version: '1.0.15',
    windowsDownloadUrl: `${releaseAssets}/Hintio-1.0.15.Setup.exe`,
    checksumUrl: `${releaseAssets}/SHA256SUMS.txt`,
    storeCandidateVersion: '1.0.6',
    // Reopened for the 2026 holidays: three sessions of 10 minutes.
    freeTrialsEnabled: true,
});

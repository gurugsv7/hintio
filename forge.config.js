const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');
const fs = require('fs');
const path = require('path');

const { windowsSigningOptions } = require('./scripts/windows-signing');
const storeBuild = process.env.HINTIO_DISTRIBUTION === 'store';
const windowsSign = storeBuild ? undefined : windowsSigningOptions();
const store = storeBuild ? require('./scripts/store-manifest').prepareStore() : null;
const remoteReleases = process.env.SQUIRREL_REMOTE_RELEASES;

const baseDir = __dirname;
// SystemAudioDump is the macOS system-audio helper; Windows builds never use it.
const extraResource = process.platform === 'darwin' ? [path.join(baseDir, 'src/assets/SystemAudioDump')] : [];
const optionalWindowsBundle = path.join(baseDir, 'build/windows');
if (fs.existsSync(optionalWindowsBundle)) {
    extraResource.push(optionalWindowsBundle);
}

module.exports = {
    packagerConfig: {
        electronZipDir: process.env.HINTIO_ELECTRON_ZIP_DIR,
        ignore: [
            /^\/forge\.config\.js$/,
            /^\/(?:packaging|hintio-website|design|supabase|test|scripts|audit|out|logs|prep|\.git|\.codex|\.agents|\.cache|\.npm|\.specstory)(?:\/|$)/,
            /^\/src\/(?:data|profiles\/[^/]+\.local\.js)(?:\/|$)/,
            // pdf-parse carries four PDF engines and its own sample files. The app only loads its default, v1.10.100.
            /^\/node_modules\/pdf-parse\/(?:test|lib\/pdf\.js\/(?!v1\.10\.100(?:\/|$))[^/]+)(?:\/|$)/,
            /(?:^|\/)\.env(?:[./]|$)/,
            /^\/[^/]+\.(?:md|pfx|p12|pem|key|log)$/i,
        ],
        ...(storeBuild
            ? {
                  afterCopy: [
                      async ({ buildPath }) => {
                          await fs.promises.writeFile(path.join(buildPath, 'distribution.json'), JSON.stringify({ channel: 'microsoft-store' }));
                      },
                  ],
              }
            : {}),
        asar: true,
        extraResource,
        name: 'Hintio',
        win32metadata: {
            CompanyName: 'Hintio',
            FileDescription: 'Hintio',
            OriginalFilename: 'Hintio.exe',
            ProductName: 'Hintio',
            InternalName: 'Hintio',
        },
        icon: 'src/assets/logo',
        ...(!storeBuild && windowsSign ? { windowsSign } : {}),
    },
    rebuildConfig: {},
    makers: storeBuild
        ? [
              {
                  name: '@electron-forge/maker-msix',
                  config: {
                      appManifest: store.manifest,
                      packageAssets: path.join(baseDir, 'packaging', 'store', 'assets'),
                      windowsKitPath: process.env.HINTIO_WINDOWS_KIT_PATH || path.join(baseDir, '.cache', 'msix-sdk', 'bin', '10.0.28000.0', 'x64'),
                      sign: false,
                      createPri: true,
                      logLevel: 'warn',
                  },
              },
          ]
        : [
              {
                  name: '@electron-forge/maker-squirrel',
                  config: {
                      name: 'Hintio',
                      productName: 'Hintio',
                      shortcutName: 'Hintio',
                      // A 1x1 transparent image: without it Squirrel shows its pale green spinner while installing.
                      loadingGif: path.join(baseDir, 'packaging/windows/installer-loading.gif'),
                      // Without it the Setup.exe file shows Squirrel's generic icon.
                      setupIcon: path.join(baseDir, 'src/assets/logo.ico'),
                      ...(windowsSign ? { windowsSign } : {}),
                      createDesktopShortcut: true,
                      createStartMenuShortcut: true,
                      ...(remoteReleases ? { remoteReleases } : {}),
                  },
              },
              {
                  name: '@electron-forge/maker-zip',
                  platforms: ['win32'],
              },
              {
                  name: '@electron-forge/maker-dmg',
                  platforms: ['darwin'],
              },
              {
                  name: '@reforged/maker-appimage',
                  platforms: ['linux'],
                  config: {
                      options: {
                          name: 'Hintio',
                          productName: 'Hintio',
                          genericName: 'AI Assistant',
                          description: 'AI assistant for interviews and learning',
                          categories: ['Development', 'Education'],
                          icon: 'src/assets/logo.png',
                      },
                  },
              },
          ],
    plugins: [
        {
            name: '@electron-forge/plugin-auto-unpack-natives',
            config: {},
        },
        // Fuses are used to enable/disable various Electron functionality
        // at package time, before code signing the application
        new FusesPlugin({
            version: FuseVersion.V1,
            [FuseV1Options.RunAsNode]: false,
            [FuseV1Options.EnableCookieEncryption]: true,
            [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
            [FuseV1Options.EnableNodeCliInspectArguments]: false,
            [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
            [FuseV1Options.OnlyLoadAppFromAsar]: true,
        }),
    ],
};

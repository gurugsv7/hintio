if (!process.windowsStore && require('electron-squirrel-startup')) {
    process.exit(0);
}

// A .env file only configures development runs; an installed app never reads one.
if (!require('electron').app.isPackaged) require('dotenv').config();

const { app, BrowserWindow, shell, ipcMain, dialog, safeStorage, net } = require('electron');
const { UpdateService } = require('./utils/updates');
const { isStoreDistribution, StoreUpdateService } = require('./utils/distribution');
const { refreshWindowsIcon } = require('./utils/windowsIcon');
const path = require('path');
const fs = require('fs');
const { createWindow, setQuestionCaptureShortcut } = require('./utils/window');
const {
    setupProviderRuntimeIpcHandlers,
    stopMacOSAudioCapture,
    sendToRenderer,
    clearRuntimeProviderSecrets,
    getGatewaySessionToken,
} = require('./utils/providerRuntime');
const storage = require('./storage');
const { createUsageAnalytics, forgetInstallId, getInstallId } = require('./utils/usageAnalytics');
const { createPostHog } = require('./utils/posthog');
const posthogConfig = require('./utils/posthogConfig');
const { url: supabaseUrl } = require('./utils/supabaseConfig');
const { configureErrorReports, reportAppError, reportFromRenderer } = require('./utils/errorReports');
let recordUsage = null;
let posthog = null;
let analyticsFlushedOnQuit = false;
const { enforceIpcRateLimit } = require('./utils/abuseProtection');
const { sanitizeText, ensureSafeUrl, ensureSafeFilename, ensurePlainObject } = require('./utils/inputValidation');

let updateService = null;

let mainWindow = null;
const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
    });
}

// Crashes and failures anywhere in the main process reach the owner (see utils/errorReports.js). The monitor
// only observes: Electron's own handling of an uncaught exception is unchanged.
process.on('uncaughtExceptionMonitor', (error, origin) => {
    void reportAppError('main_crash', 'App crashed in the main process', { error, severity: 'critical', where: origin });
});
process.on('unhandledRejection', reason => {
    console.error('[Hintio] Unhandled promise rejection:', reason);
    void reportAppError('main_unhandled_rejection', 'App main process: a promise failed without being handled', { error: reason });
});
app.on('render-process-gone', (_event, _contents, details) => {
    if (details.reason === 'clean-exit') return;
    void reportAppError(`renderer_gone:${details.reason}`, `App window crashed (${details.reason})`, {
        message: `exit code ${details.exitCode}`,
        severity: 'critical',
    });
});
app.on('child-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || details.reason === 'killed') return;
    void reportAppError(`process_gone:${details.type}:${details.reason}`, `App ${details.type} process stopped (${details.reason})`, {
        message: [details.name, details.serviceName, `exit code ${details.exitCode}`].filter(Boolean).join(' · '),
    });
});

const IPC_RATE_POLICIES = {
    historyRead: {
        windowMs: 60 * 1000,
        max: 45,
        blockDurationMs: 2 * 60 * 1000,
        message: 'Too many history requests. Please slow down.',
    },
    parseDocument: {
        windowMs: 60 * 1000,
        max: 12,
        blockDurationMs: 2 * 60 * 1000,
        message: 'Too many document parse requests. Please slow down.',
    },
    openFileDialog: {
        windowMs: 60 * 1000,
        max: 20,
        blockDurationMs: 60 * 1000,
        message: 'Too many file picker requests. Please slow down.',
    },
};

function createMainWindow() {
    let windowsIcon;
    if (process.platform === 'win32' && app.isPackaged && !isStoreDistribution(app)) {
        try {
            windowsIcon = refreshWindowsIcon({
                executable: app.getPath('exe'),
                desktop: app.getPath('desktop'),
                appData: app.getPath('appData'),
                shell,
            });
            if (windowsIcon) app.setAppUserModelId(windowsIcon.appId);
        } catch (error) {
            console.warn('[Hintio] Windows icon refresh failed:', error.message);
            void reportAppError('windows_icon_failed', 'Windows icon refresh failed', { error, severity: 'warning' });
        }
    }
    mainWindow = createWindow(sendToRenderer);
    const contents = mainWindow.webContents;
    contents.on('unresponsive', () => void reportAppError('window_unresponsive', 'App window stopped responding'));
    contents.on('preload-error', (_event, _path, error) => void reportAppError('preload_failed', 'App window bridge failed to load', { error, severity: 'critical' }));
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
        if (isMainFrame && code !== -3) void reportAppError('window_load_failed', 'App window failed to load', { message: `${code} ${description}`, severity: 'critical' });
    });
    if (windowsIcon) {
        mainWindow.setAppDetails({ appId: windowsIcon.appId, appIconPath: windowsIcon.iconPath, appIconIndex: 0 });
    }
    return mainWindow;
}

function setupUpdateNotices() {
    const Service = isStoreDistribution(app) ? StoreUpdateService : UpdateService;
    updateService = new Service({
        app,
        cachePath: path.join(app.getPath('userData'), 'updates', 'policy-cache.json'),
        minimumVersion: require('../update-policy.json').minimumSupportedVersion,
        includePreviews: require('../package.json').hintioUpdateChannel === 'preview',
        notify: state => {
            if (state?.phase === 'error')
                void reportAppError('update_check_failed', 'Update check failed', { message: String(state.error || ''), severity: 'warning' });
            sendToRenderer('updates:state', state);
        },
        openExternal: url => shell.openExternal(url),
    });
    ipcMain.handle('updates:get-state', () => updateService.getState());
    ipcMain.handle('updates:check', () => updateService.check());
    ipcMain.handle('updates:open-installer', () => updateService.openInstaller());
    const checkTimer = setTimeout(() => updateService.check(), 1000);
    checkTimer.unref();
    const periodicCheck = setInterval(() => updateService.check(), 60 * 60 * 1000);
    periodicCheck.unref();
}

app.whenReady().then(async () => {
    if (!hasSingleInstanceLock) return;

    if (isStoreDistribution(app)) {
        const directory = path.join(app.getPath('userData'), 'hintio-config');
        storage.configureStorageRoot(directory);
        try {
            storage.configureProtection(await require('./utils/protectedStorage').openProtectedStorage(directory, safeStorage));
        } catch {
            dialog.showErrorBox(
                'Hintio data protection',
                'Local records could not be unlocked. Existing data was left unchanged. Contact admin@builtbygsv.in.'
            );
            app.quit();
            return;
        }
    }

    // Initialize storage (checks version, resets if needed)
    try {
        storage.initializeStorage();
    } catch {
        dialog.showErrorBox(
            'Hintio local data',
            'Local records could not be opened safely. Existing data was left unchanged. Contact admin@builtbygsv.in.'
        );
        app.quit();
        return;
    }

    // Trigger screen recording permission prompt on macOS if not already granted
    if (process.platform === 'darwin') {
        const { desktopCapturer } = require('electron');
        desktopCapturer.getSources({ types: ['screen'] }).catch(() => {});
    }

    recordUsage = createUsageAnalytics({
        storage,
        endpoint: app.isPackaged ? `${supabaseUrl.replace(/\/$/, '')}/functions/v1/product-analytics` : process.env.HINTIO_ANALYTICS_URL,
        version: app.getVersion(),
        distribution: isStoreDistribution(app) ? 'store' : 'installer',
        linkInstallId: Boolean(posthogConfig.key),
    });
    posthog = createPostHog({
        apiKey: posthogConfig.key,
        host: posthogConfig.host,
        isEnabled: () => storage.getPreferences().usageAnalytics === true,
        getDistinctId: () => {
            const id = getInstallId(storage.getConfigDir());
            return id ? `install_${id}` : null;
        },
        version: app.getVersion(),
        distribution: isStoreDistribution(app) ? 'store' : 'installer',
        // Chromium's network stack: uses system proxy settings and connects faster than Node's fetch here.
        fetchImpl: (url, init) => net.fetch(url, init),
    });
    // Local storage could not be opened before this point, so whether reports are allowed is unknown: those
    // failures (the dialogs above) are not reported.
    configureErrorReports({
        endpoint: app.isPackaged ? `${supabaseUrl.replace(/\/$/, '')}/functions/v1/report-error` : process.env.HINTIO_ERROR_REPORT_URL,
        isEnabled: () => storage.getPreferences().usageAnalytics === true,
        getInstallId: () => getInstallId(storage.getConfigDir()),
        getSession: getGatewaySessionToken,
        version: app.getVersion(),
        distribution: isStoreDistribution(app) ? 'store' : 'installer',
        audit: process.env.HINTIO_AUDIT_RUN === '1',
        fetchImpl: (url, init) => net.fetch(url, init),
    });
    const fromMainWindow = event => event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;
    ipcMain.handle('errors:report', async (event, input) => {
        if (fromMainWindow(event)) await reportFromRenderer(input);
    });
    ipcMain.handle('analytics:record', (event, name, value) => {
        if (!fromMainWindow(event)) return;
        void recordUsage(name, value);
        if (name === 'session_started') posthog.capture(name, { audio_mode: storage.getPreferences().audioMode });
        else posthog.capture(name, typeof value === 'string' ? { value } : {});
    });
    // Journey events with short labels and numbers only (see utils/posthog.js).
    ipcMain.handle('analytics:track', (event, name, properties) => {
        if (fromMainWindow(event)) posthog.capture(name, properties);
    });
    ipcMain.on('view-changed', (event, view) => {
        if (fromMainWindow(event) && typeof view === 'string') posthog.capture('$screen', { $screen_name: view });
    });
    const firstLaunch = !fs.existsSync(path.join(storage.getConfigDir(), 'usage-analytics-id'));
    void recordUsage('app_launched');
    posthog.capture('app_opened', { first_launch: firstLaunch });

    createMainWindow();
    setupUpdateNotices();
    setupProviderRuntimeIpcHandlers({
        assertSessionAllowed: async () => {
            await updateService.assertSessionAllowed();
            if (!storage.getConfig().cloudConsent)
                throw new Error('Cloud processing consent is required. Complete the privacy step before starting a session.');
        },
        onListeningChange: setQuestionCaptureShortcut,
    });
    setupStorageIpcHandlers();
    setupGeneralIpcHandlers();
});

app.on('window-all-closed', () => {
    stopMacOSAudioCapture();
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('before-quit', event => {
    // Send the exit and anything still queued before the app closes (at most 4 seconds).
    if (posthog && !analyticsFlushedOnQuit) {
        analyticsFlushedOnQuit = true;
        event.preventDefault();
        posthog.shutdown('quit').finally(() => app.quit());
        return;
    }
    stopMacOSAudioCapture();
    clearRuntimeProviderSecrets();
    try {
        const creds = storage.getCredentials();
        if ((creds.cloudToken || '').trim()) {
            storage.clearProviderSecrets();
        }
    } catch (error) {
        console.error('Failed to clear provider secrets on quit:', error);
    }
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
    }
});

function setupStorageIpcHandlers() {
    // ============ CONFIG ============
    ipcMain.handle('storage:get-config', async () => {
        try {
            return { success: true, data: storage.getConfig() };
        } catch (error) {
            console.error('Error getting config:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:set-config', async (event, config) => {
        try {
            storage.setConfig(config);
            return { success: true };
        } catch (error) {
            console.error('Error setting config:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:update-config', async (event, key, value) => {
        try {
            storage.updateConfig(key, value);
            return { success: true };
        } catch (error) {
            console.error('Error updating config:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ CREDENTIALS ============
    ipcMain.handle('storage:get-credentials', async () => {
        try {
            return { success: true, data: storage.getCredentials() };
        } catch (error) {
            console.error('Error getting credentials:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:set-credentials', async (event, credentials) => {
        try {
            storage.setCredentials(credentials);
            return { success: true };
        } catch (error) {
            console.error('Error setting credentials:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:clear-provider-secrets', async () => {
        try {
            storage.clearProviderSecrets();
            return { success: true };
        } catch (error) {
            console.error('Error clearing provider secrets:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ PREFERENCES ============
    ipcMain.handle('storage:get-preferences', async () => {
        try {
            return { success: true, data: storage.getPreferences() };
        } catch (error) {
            console.error('Error getting preferences:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:set-preferences', async (event, preferences) => {
        try {
            storage.setPreferences(preferences);
            if (process.platform === 'win32' && typeof preferences.hideFromTaskbar === 'boolean') {
                mainWindow?.setSkipTaskbar(preferences.hideFromTaskbar);
            }
            return { success: true };
        } catch (error) {
            console.error('Error setting preferences:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:update-preference', async (event, key, value) => {
        try {
            storage.updatePreference(key, value);
            if (key === 'usageAnalytics' && value === false) {
                posthog?.discard();
                forgetInstallId(storage.getConfigDir());
            }
            if (process.platform === 'win32' && key === 'hideFromTaskbar') {
                mainWindow?.setSkipTaskbar(value);
            }
            return { success: true };
        } catch (error) {
            console.error('Error updating preference:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ KEYBINDS ============
    ipcMain.handle('storage:get-keybinds', async () => {
        try {
            return { success: true, data: storage.getKeybinds() };
        } catch (error) {
            console.error('Error getting keybinds:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:set-keybinds', async (event, keybinds) => {
        try {
            storage.setKeybinds(keybinds);
            return { success: true };
        } catch (error) {
            console.error('Error setting keybinds:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ HISTORY ============
    ipcMain.handle('storage:get-all-sessions', async event => {
        try {
            enforceIpcRateLimit(event, 'storage.get-all-sessions', IPC_RATE_POLICIES.historyRead);
            return { success: true, data: storage.getAllSessions() };
        } catch (error) {
            console.error('Error getting sessions:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:get-session', async (event, sessionId) => {
        try {
            enforceIpcRateLimit(event, 'storage.get-session', IPC_RATE_POLICIES.historyRead);
            return { success: true, data: storage.getSession(sessionId) };
        } catch (error) {
            console.error('Error getting session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:save-session', async (event, sessionId, data) => {
        try {
            storage.saveSession(sessionId, data);
            return { success: true };
        } catch (error) {
            console.error('Error saving session:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ CLEAR ALL ============
    ipcMain.handle('storage:clear-all', async () => {
        try {
            storage.clearAllData();
            return { success: true };
        } catch (error) {
            console.error('Error clearing all data:', error);
            return { success: false, error: error.message };
        }
    });
}

function setupGeneralIpcHandlers() {
    ipcMain.handle('get-app-version', async () => {
        return app.getVersion();
    });

    ipcMain.handle('quit-application', async event => {
        try {
            stopMacOSAudioCapture();
            app.quit();
            return { success: true };
        } catch (error) {
            console.error('Error quitting application:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('open-external', async (event, url) => {
        try {
            const safeUrl = ensureSafeUrl(url, {
                fieldName: 'external URL',
                protocols: ['https:', 'http:', 'mailto:'],
                allowLocalhost: false,
            });
            await shell.openExternal(recordUsage ? recordUsage.linkUrl(safeUrl) : safeUrl);
            return { success: true };
        } catch (error) {
            console.error('Error opening external URL:', error);
            return { success: false, error: error.message };
        }
    });

    // Open a native file picker filtered to PDF / DOCX
    ipcMain.handle('open-file-dialog', async (event, options) => {
        enforceIpcRateLimit(event, 'system.open-file-dialog', IPC_RATE_POLICIES.openFileDialog);
        const safeOptions = {
            title: 'Select Document',
            filters: [{ name: 'Documents', extensions: ['pdf', 'docx'] }],
            properties: ['openFile'],
        };
        if (options && typeof options.title === 'string' && options.title.trim()) {
            safeOptions.title = sanitizeText(options.title, { fieldName: 'dialog title', maxLength: 80, multiline: false });
        }

        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, safeOptions);
        if (canceled || filePaths.length === 0) return null;
        return filePaths[0];
    });

    // Parse PDF or DOCX and return raw text
    ipcMain.handle('parse-document', async (event, filePath) => {
        enforceIpcRateLimit(event, 'system.parse-document', IPC_RATE_POLICIES.parseDocument);
        return require('./utils/documentImport').parseDocument(filePath);
    });

    ipcMain.handle('save-text-file', async (event, payload = {}) => {
        try {
            ensurePlainObject(payload, 'save-text-file payload');
            const text = sanitizeText(String(payload.text || ''), { fieldName: 'export text', maxLength: 2 * 1024 * 1024, allowEmpty: true });
            const defaultName = ensureSafeFilename(payload.defaultName, 'session-export.txt');

            const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
                title: 'Save Session Export',
                defaultPath: defaultName,
                filters: [
                    { name: 'Text Files', extensions: ['txt'] },
                    { name: 'All Files', extensions: ['*'] },
                ],
                properties: ['createDirectory', 'showOverwriteConfirmation'],
            });

            if (canceled || !filePath) {
                return { success: false, canceled: true };
            }

            fs.writeFileSync(filePath, text, 'utf8');
            return { success: true, filePath };
        } catch (error) {
            console.error('Error saving text file:', error);
            return { success: false, error: error.message };
        }
    });
}

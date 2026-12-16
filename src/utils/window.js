const { BrowserWindow, globalShortcut, ipcMain, screen, shell } = require('electron');
const os = require('node:os');
const path = require('node:path');
const storage = require('../storage');
const { reportAppError } = require('./errorReports');

let mouseEventsIgnored = false;
let currentView = 'main';
let captureVisible = false;

const DEFAULT_WIDTH = 1080;
const DEFAULT_HEIGHT = 560;

function normalizeAcceleratorForPlatform(keybind) {
    const raw = String(keybind || '').trim();
    if (!raw) return '';

    if (process.platform === 'darwin') {
        return raw.replace(/\bCtrl\b/gi, 'Cmd');
    }

    return raw.replace(/\bCmd\b/gi, 'Ctrl');
}

function registerGlobalShortcut(action, keybind, handler) {
    const accelerator = normalizeAcceleratorForPlatform(keybind);
    if (!accelerator) {
        console.warn(`[Shortcuts] Skipped ${action}: empty accelerator`);
        return false;
    }

    try {
        const success = globalShortcut.register(accelerator, handler);
        if (!success) {
            console.error(`[Shortcuts] Failed to register ${action}: ${accelerator} (conflict or invalid accelerator)`);
            // Another app holds the key: the shortcut silently does nothing for this user.
            void reportAppError(`shortcut_taken:${action}`.toLowerCase().replace(/[^a-z0-9_.:-]/g, '-'), `Shortcut could not be registered: ${action}`, {
                message: accelerator,
                severity: 'warning',
            });
            return false;
        }

        console.log(`Registered ${action}: ${accelerator}`);
        return true;
    } catch (error) {
        console.error(`Failed to register ${action} (${accelerator}):`, error);
        void reportAppError('shortcut_failed', `Shortcut registration failed: ${action}`, { error, severity: 'warning' });
        return false;
    }
}

function dispatchRendererShortcut(mainWindow, shortcutKey) {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    mainWindow.webContents
        .executeJavaScript(
            `
        (() => {
            if (window.hintio && typeof window.hintio.handleShortcut === 'function') {
                window.hintio.handleShortcut(${JSON.stringify(shortcutKey)});
            } else {
                console.warn('[SHORTCUT] window.hintio.handleShortcut unavailable for:', ${JSON.stringify(shortcutKey)});
            }
        })();
    `
        )
        .catch(error => {
            console.error('[SHORTCUT] Failed to dispatch shortcut to renderer:', error);
        });
}

function createWindow(sendToRenderer) {
    const visibleMode = false;

    // Default app shell size for navigation pages
    const workArea = screen.getPrimaryDisplay().workAreaSize;
    let windowWidth = Math.min(Math.floor(workArea.width * 0.92), DEFAULT_WIDTH);
    let windowHeight = Math.min(Math.floor(workArea.height * 0.85), DEFAULT_HEIGHT);

    const mainWindow = new BrowserWindow({
        icon: path.join(__dirname, '../assets/logo.png'),
        width: windowWidth,
        height: windowHeight,
        minWidth: 560,
        minHeight: 420,
        maxHeight: workArea.height,
        frame: false,
        transparent: !visibleMode,
        hasShadow: visibleMode,
        alwaysOnTop: !visibleMode,
        skipTaskbar: process.platform === 'win32' && storage.getPreferences().hideFromTaskbar !== false,
        maximizable: false,
        webPreferences: {
            preload: path.join(__dirname, '../preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            backgroundThrottling: false,
            enableBlinkFeatures: 'GetDisplayMedia',
            webSecurity: true,
            allowRunningInsecureContent: false,
            devTools: !require('electron').app.isPackaged,
        },
        backgroundColor: visibleMode ? '#0A0A0A' : '#00000000',
    });

    mouseEventsIgnored = false;
    mainWindow.setIgnoreMouseEvents(false);

    const { session, desktopCapturer } = require('electron');
    session.defaultSession.setDisplayMediaRequestHandler(
        (request, callback) => {
            desktopCapturer
                .getSources({ types: ['screen'] })
                .then(sources => {
                    callback(sources.length ? { video: sources[0], ...(request.audioRequested ? { audio: 'loopback' } : {}) } : {});
                })
                .catch(() => callback({}));
        },
        { useSystemPicker: true }
    );

    mainWindow.setResizable(true);
    // Recording switch for demo videos. Only works when running from source, never in a packaged build.
    // Developer mode can also show the window to screen capture; that resets to hidden on every launch.
    captureVisible = !require('electron').app.isPackaged && process.env.HINTIO_ALLOW_CAPTURE === '1';
    mainWindow.setContentProtection(!visibleMode && !captureVisible);
    mainWindow.setVisibleOnAllWorkspaces(!visibleMode, { visibleOnFullScreen: !visibleMode });

    // Hide from Mission Control on macOS
    if (!visibleMode && process.platform === 'darwin') {
        try {
            mainWindow.setHiddenInMissionControl(true);
        } catch (error) {
            console.warn('Could not hide from Mission Control:', error.message);
        }
    }

    // Center window horizontally and align to top work area
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width: screenWidth } = primaryDisplay.workAreaSize;
    const x = Math.floor((screenWidth - windowWidth) / 2);
    const y = 0;
    mainWindow.setPosition(x, y);

    mainWindow.loadFile(path.join(__dirname, '../index.html'));

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        try {
            const parsed = new URL(url);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
                void shell.openExternal(parsed.toString());
            }
        } catch (error) {
            console.warn('[Window] Blocked invalid external URL:', error.message);
        }
        return { action: 'deny' };
    });

    mainWindow.webContents.once('did-finish-load', () => {
        mainWindow.webContents.on('will-navigate', event => {
            event.preventDefault();
        });
    });

    // After window is created, initialize keybinds
    mainWindow.webContents.once('dom-ready', () => {
        setTimeout(() => {
            const defaultKeybinds = getDefaultKeybinds();
            let keybinds = defaultKeybinds;

            // Load keybinds from storage
            const savedKeybinds = storage.getKeybinds();
            if (savedKeybinds) {
                keybinds = { ...defaultKeybinds, ...savedKeybinds };
            }

            updateGlobalShortcuts(keybinds, mainWindow, sendToRenderer);
        }, 150);
    });

    setupWindowIpcHandlers(mainWindow, sendToRenderer);

    return mainWindow;
}

function getDefaultKeybinds() {
    const isMac = process.platform === 'darwin';
    return {
        moveUp: isMac ? 'Alt+Up' : 'Ctrl+Up',
        moveDown: isMac ? 'Alt+Down' : 'Ctrl+Down',
        moveLeft: isMac ? 'Alt+Left' : 'Ctrl+Left',
        moveRight: isMac ? 'Alt+Right' : 'Ctrl+Right',
        toggleVisibility: isMac ? 'Cmd+\\' : 'Ctrl+\\',
        toggleClickThrough: isMac ? 'Cmd+M' : 'Ctrl+M',
        nextStep: isMac ? 'Cmd+Enter' : 'Ctrl+Enter',
        dualScreenshot: isMac ? 'Cmd+Shift+Enter' : 'Ctrl+Shift+Enter',
        dualScreenshotFinish: isMac ? 'Cmd+Shift+F' : 'Ctrl+Shift+F',
        debugScreenshot: isMac ? 'Cmd+Shift+D' : 'Ctrl+Shift+D',
        previousResponse: isMac ? 'Cmd+[' : 'Ctrl+[',
        nextResponse: isMac ? 'Cmd+]' : 'Ctrl+]',
        scrollUp: isMac ? 'Cmd+Shift+Up' : 'Ctrl+Shift+Up',
        scrollDown: isMac ? 'Cmd+Shift+Down' : 'Ctrl+Shift+Down',
        dockLeft: isMac ? 'Cmd+Shift+R' : 'Ctrl+Shift+R',
        dockRight: isMac ? 'Cmd+Shift+Q' : 'Ctrl+Shift+Q',
        dockDefault: isMac ? 'Cmd+Shift+T' : 'Ctrl+Shift+T',
        focusTextInput: isMac ? 'Cmd+Shift+Space' : 'Ctrl+Shift+Space',
        submitTextInput: isMac ? 'Cmd+Alt+Enter' : 'Ctrl+Alt+Enter',
        captureQuestion: 'F9',
    };
}

let captureShortcutWanted = false;
let captureShortcutAccelerator = '';

function registerCaptureShortcut() {
    if (!captureShortcutAccelerator) return;
    registerGlobalShortcut('captureQuestion', captureShortcutAccelerator, () => {
        const state = require('./providerRuntime').toggleQuestionCapture();
        console.log(`Capture question shortcut: ${state.active ? (state.capturing ? 'started' : 'answering') : 'no session'}`);
    });
}

/** Takes the capture key while a session is listening and gives it back to other apps afterwards. */
function setQuestionCaptureShortcut(active) {
    if (Boolean(active) === captureShortcutWanted) return;
    captureShortcutWanted = Boolean(active);
    if (captureShortcutWanted) {
        registerCaptureShortcut();
        return;
    }
    const accelerator = normalizeAcceleratorForPlatform(captureShortcutAccelerator);
    try {
        if (accelerator) globalShortcut.unregister(accelerator);
    } catch (error) {
        console.warn('[Shortcuts] Could not release the capture key:', error.message);
    }
}

function updateGlobalShortcuts(keybinds, mainWindow, sendToRenderer) {
    console.log('Updating global shortcuts with:', keybinds);

    // Unregister all existing shortcuts
    globalShortcut.unregisterAll();

    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;
    const moveIncrement = Math.floor(Math.min(width, height) * 0.1);

    // Register window movement shortcuts
    const movementActions = {
        moveUp: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX, currentY - moveIncrement);
        },
        moveDown: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX, currentY + moveIncrement);
        },
        moveLeft: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX - moveIncrement, currentY);
        },
        moveRight: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX + moveIncrement, currentY);
        },
    };

    // Register each movement shortcut
    Object.keys(movementActions).forEach(action => {
        const keybind = keybinds[action];
        if (keybind) {
            registerGlobalShortcut(action, keybind, movementActions[action]);
        }
    });

    // Register toggle visibility shortcut
    if (keybinds.toggleVisibility) {
        registerGlobalShortcut('toggleVisibility', keybinds.toggleVisibility, () => {
            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.showInactive();
            }
        });
    }

    // Register toggle click-through shortcut
    if (keybinds.toggleClickThrough) {
        registerGlobalShortcut('toggleClickThrough', keybinds.toggleClickThrough, () => {
            if (currentView !== 'assistant') {
                if (mouseEventsIgnored) {
                    mouseEventsIgnored = false;
                    mainWindow.setIgnoreMouseEvents(false);
                    mainWindow.webContents.send('click-through-toggled', false);
                }
                return;
            }

            mouseEventsIgnored = !mouseEventsIgnored;
            if (mouseEventsIgnored) {
                mainWindow.setIgnoreMouseEvents(true, { forward: true });
                console.log('Mouse events ignored');
            } else {
                mainWindow.setIgnoreMouseEvents(false);
                console.log('Mouse events enabled');
            }
            mainWindow.webContents.send('click-through-toggled', mouseEventsIgnored);
        });
    }

    // Register next step shortcut (either starts session or takes screenshot based on view)
    if (keybinds.nextStep) {
        registerGlobalShortcut('nextStep', keybinds.nextStep, async () => {
            console.log('Next step shortcut triggered');
            const isMac = process.platform === 'darwin';
            const shortcutKey = isMac ? 'cmd+enter' : 'ctrl+enter';
            dispatchRendererShortcut(mainWindow, shortcutKey);
        });
    }

    // Register previous response shortcut
    if (keybinds.dualScreenshot) {
        registerGlobalShortcut('dualScreenshot', keybinds.dualScreenshot, async () => {
            console.log('Dual screenshot shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'dual-screenshot');
        });
    }

    if (keybinds.dualScreenshotFinish) {
        registerGlobalShortcut('dualScreenshotFinish', keybinds.dualScreenshotFinish, async () => {
            console.log('Dual screenshot finish shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'dual-screenshot-finish');
        });
    }

    if (keybinds.debugScreenshot) {
        registerGlobalShortcut('debugScreenshot', keybinds.debugScreenshot, async () => {
            console.log('Debug screenshot shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'debug-screenshot');
        });
    }

    // Register previous response shortcut
    if (keybinds.previousResponse) {
        registerGlobalShortcut('previousResponse', keybinds.previousResponse, () => {
            console.log('Previous response shortcut triggered');
            sendToRenderer('navigate-previous-response');
        });
    }

    // Register next response shortcut
    if (keybinds.nextResponse) {
        registerGlobalShortcut('nextResponse', keybinds.nextResponse, () => {
            console.log('Next response shortcut triggered');
            sendToRenderer('navigate-next-response');
        });
    }

    // Register scroll up shortcut
    if (keybinds.scrollUp) {
        registerGlobalShortcut('scrollUp', keybinds.scrollUp, () => {
            console.log('Scroll up shortcut triggered');
            sendToRenderer('scroll-response-up');
        });
    }

    // Register scroll down shortcut
    if (keybinds.scrollDown) {
        registerGlobalShortcut('scrollDown', keybinds.scrollDown, () => {
            console.log('Scroll down shortcut triggered');
            sendToRenderer('scroll-response-down');
        });
    }

    // Register emergency erase shortcut
    // Register focus text input shortcut
    if (keybinds.focusTextInput) {
        registerGlobalShortcut('focusTextInput', keybinds.focusTextInput, () => {
            console.log('Focus text input shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'focus-text-input');
        });
    }

    // Register submit text input shortcut
    if (keybinds.submitTextInput) {
        registerGlobalShortcut('submitTextInput', keybinds.submitTextInput, () => {
            console.log('Submit text input shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'submit-text-input');
        });
    }

    // Capture key: press when a question starts and again when it ends. It is usually a single
    // key (F9), which a global shortcut takes away from every other app, so it is registered only
    // while a session is listening (see setQuestionCaptureShortcut).
    captureShortcutAccelerator = keybinds.captureQuestion || '';
    if (captureShortcutWanted) registerCaptureShortcut();

    // Register dock-left shortcut (switch to coding + dock left)
    if (keybinds.dockLeft) {
        registerGlobalShortcut('dockLeft', keybinds.dockLeft, async () => {
            console.log('Dock-left shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'dock-left');
        });
    }

    // Register dock-right shortcut
    if (keybinds.dockRight) {
        registerGlobalShortcut('dockRight', keybinds.dockRight, async () => {
            console.log('Dock-right shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'dock-right');
        });
    }

    // Register dock-default shortcut
    if (keybinds.dockDefault) {
        registerGlobalShortcut('dockDefault', keybinds.dockDefault, async () => {
            console.log('Dock-default shortcut triggered');
            dispatchRendererShortcut(mainWindow, 'dock-default');
        });
    }
}

function setupWindowIpcHandlers(mainWindow, sendToRenderer) {
    let manualResizeState = null;

    ipcMain.on('view-changed', (event, view) => {
        if (mainWindow.isDestroyed()) return;
        currentView = view;
        if (view !== 'assistant') {
            manualResizeState = null;
            mouseEventsIgnored = false;
            mainWindow.setIgnoreMouseEvents(false);
            mainWindow.webContents.send('click-through-toggled', false);
        }
    });

    ipcMain.handle('window-minimize', () => {
        if (!mainWindow.isDestroyed()) {
            mainWindow.minimize();
        }
    });

    ipcMain.on('update-keybinds', () => {
        if (!mainWindow.isDestroyed()) {
            updateGlobalShortcuts({ ...getDefaultKeybinds(), ...storage.getKeybinds() }, mainWindow, sendToRenderer);
        }
    });

    ipcMain.handle('toggle-window-visibility', async event => {
        try {
            if (mainWindow.isDestroyed()) {
                return { success: false, error: 'Window has been destroyed' };
            }

            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.showInactive();
            }
            return { success: true };
        } catch (error) {
            console.error('Error toggling window visibility:', error);
            return { success: false, error: error.message };
        }
    });

    // Developer mode: unlocked by tapping "Toggle Visibility" seven times in a shortcut list.
    const developerModeOn = () => storage.getPreferences().developerMode === true;

    ipcMain.handle('developer:get-state', () => {
        const { app } = require('electron');
        return {
            success: true,
            captureVisible,
            version: app.getVersion(),
            electron: process.versions.electron,
            chrome: process.versions.chrome,
            node: process.versions.node,
            platform: `${process.platform} ${process.arch} ${os.release()}`,
            installFolder: path.dirname(process.execPath),
            dataFolder: storage.getConfigDir(),
        };
    });

    ipcMain.handle('developer:set-capture-visible', (event, visible) => {
        if (mainWindow.isDestroyed()) return { success: false, error: 'Window has been destroyed' };
        if (visible === true && !developerModeOn()) return { success: false, error: 'Turn on developer mode first.' };
        captureVisible = visible === true;
        mainWindow.setContentProtection(!captureVisible);
        mainWindow.webContents.send('developer:capture-visible', captureVisible);
        return { success: true, captureVisible };
    });

    ipcMain.handle('developer:open-data-folder', async () => {
        if (!developerModeOn()) return { success: false, error: 'Turn on developer mode first.' };
        const error = await shell.openPath(storage.getConfigDir());
        return error ? { success: false, error } : { success: true };
    });

    ipcMain.handle('update-sizes', async event => {
        // With the sidebar layout, the window size is user-controlled.
        // This handler is kept for compatibility but is a no-op now.
        return { success: true };
    });

    // Explicit docking shortcuts move the overlay on its current display.
    ipcMain.handle('reposition-window', async (event, destination) => {
        if (mainWindow.isDestroyed() || !['left', 'right', 'default'].includes(destination)) return { success: false };

        const bounds = mainWindow.getBounds();
        const workArea = screen.getDisplayMatching(bounds).workArea;
        const horizontalSpace = Math.max(0, workArea.width - bounds.width);
        const offset = destination === 'left' ? 0 : destination === 'right' ? horizontalSpace : Math.floor(horizontalSpace / 2);

        mainWindow.setPosition(workArea.x + offset, workArea.y);
        return { success: true };
    });

    ipcMain.on('window-manual-resize-start', (event, payload = {}) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const { edge, startX, startY } = payload ?? {};
        if (!['t', 'b', 'l', 'r', 'tl', 'tr', 'bl', 'br'].includes(edge) || !Number.isFinite(startX) || !Number.isFinite(startY)) return;
        manualResizeState = {
            edge,
            startBounds: mainWindow.getBounds(),
            startX,
            startY,
        };
    });

    ipcMain.on('window-manual-resize-step', (event, payload = {}) => {
        if (!mainWindow || mainWindow.isDestroyed() || !manualResizeState) return;

        const edge = manualResizeState.edge;
        const { dx: currentX, dy: currentY } = payload ?? {};
        if (!Number.isFinite(currentX) || !Number.isFinite(currentY)) return;
        const deltaX = currentX - manualResizeState.startX;
        const deltaY = currentY - manualResizeState.startY;

        const start = manualResizeState.startBounds;
        let newX = start.x;
        let newY = start.y;
        let newWidth = start.width;
        let newHeight = start.height;

        if (edge.includes('r')) {
            newWidth = start.width + deltaX;
        }
        if (edge.includes('l')) {
            newWidth = start.width - deltaX;
            newX = start.x + deltaX;
        }
        if (edge.includes('b')) {
            newHeight = start.height + deltaY;
        }
        if (edge.includes('t')) {
            newHeight = start.height - deltaY;
            newY = start.y + deltaY;
        }

        const [minWidth, minHeight] = mainWindow.getMinimumSize();
        if (newWidth < minWidth) {
            if (edge.includes('l')) {
                newX -= minWidth - newWidth;
            }
            newWidth = minWidth;
        }
        if (newHeight < minHeight) {
            if (edge.includes('t')) {
                newY -= minHeight - newHeight;
            }
            newHeight = minHeight;
        }

        mainWindow.setBounds({
            x: Math.round(newX),
            y: Math.round(newY),
            width: Math.round(newWidth),
            height: Math.round(newHeight),
        });
    });

    ipcMain.on('window-manual-resize-end', () => {
        manualResizeState = null;
    });
}

module.exports = {
    createWindow,
    getDefaultKeybinds,
    setQuestionCaptureShortcut,
};

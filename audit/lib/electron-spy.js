// Test-only hooks for the audit's app stage, loaded into a development run of the app's main
// process with -r before the app path (Playwright drops NODE_OPTIONS). It:
// - points userData at a throwaway folder, so the run never touches a real install's data or lock;
// - records each global shortcut's handler, so the stage can press any shortcut exactly as the
//   operating system would deliver it, without typing into whatever window has focus;
// - records main-process errors that would otherwise only reach a console nobody reads;
// - records the window's always-on-top changes (Windows can refuse or drop them).
if (!process.type || process.type === 'browser') {
    const { app, globalShortcut } = require('electron');
    if (process.env.HINTIO_AUDIT_USER_DATA) app.setPath('userData', process.env.HINTIO_AUDIT_USER_DATA);
    const shortcuts = new Map();
    const errors = [];
    const register = globalShortcut.register.bind(globalShortcut);
    const unregister = globalShortcut.unregister.bind(globalShortcut);
    const unregisterAll = globalShortcut.unregisterAll.bind(globalShortcut);
    globalShortcut.register = (accelerator, handler) => {
        const ok = register(accelerator, handler);
        shortcuts.set(accelerator, { handler, ok });
        return ok;
    };
    globalShortcut.unregister = accelerator => {
        shortcuts.delete(accelerator);
        return unregister(accelerator);
    };
    globalShortcut.unregisterAll = () => {
        shortcuts.clear();
        return unregisterAll();
    };
    const onTop = [];
    app.on('browser-window-created', (_e, win) => win.on('always-on-top-changed', (_ev, value) => onTop.push({ at: Date.now(), value })));
    process.on('uncaughtException', error => errors.push('uncaught exception: ' + (error?.stack || error)));
    process.on('unhandledRejection', error => errors.push('unhandled rejection: ' + (error?.stack || error)));
    global.__hintioAudit = { shortcuts, errors, onTop };
}

// Tapping "Toggle Visibility" in a shortcut list seven times in a row turns on developer mode.
// A pause longer than TAP_GAP_MS starts the count again.
export const DEVELOPER_TAPS = 7;
export const TAP_GAP_MS = 1500;

export function createTapCounter({ taps = DEVELOPER_TAPS, gapMs = TAP_GAP_MS, now = () => Date.now() } = {}) {
    let count = 0;
    let last = -Infinity;
    return function tap() {
        const at = now();
        count = at - last > gapMs ? 1 : count + 1;
        last = at;
        if (count >= taps) {
            count = 0;
            last = -Infinity;
            return { unlocked: true, remaining: 0 };
        }
        return { unlocked: false, remaining: taps - count };
    };
}

// What to tell the user after a tap. The count stays silent for the first few taps.
export function tapMessage(result, alreadyOn) {
    if (alreadyOn) return result.unlocked || result.remaining <= 4 ? 'Developer mode is already on. Find it at the bottom of Settings.' : '';
    if (result.unlocked) return 'Developer mode is on. Find it at the bottom of Settings.';
    if (result.remaining <= 4) return `${result.remaining} ${result.remaining === 1 ? 'tap' : 'taps'} away from developer mode.`;
    return '';
}

// Shared by the Help and Settings shortcut lists: counts the tap and turns developer mode on at the seventh.
export async function handleDeveloperTap(counter, alreadyOn) {
    const result = counter();
    if (result.unlocked && !alreadyOn) {
        const saved = await hintio.storage.updatePreference('developerMode', true);
        if (!saved?.success) return { enabled: false, message: 'Could not turn on developer mode.' };
        return { enabled: true, message: tapMessage(result, false) };
    }
    return { enabled: alreadyOn, message: tapMessage(result, alreadyOn) };
}

import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, Keyboard, Monitor, Play, Search, X } from 'lucide-react';
import { platformKeys, shortcuts, type ShortcutGroup } from './shortcutData';
import { Button, Keycaps } from './ui';

const keyNames: Record<string, string> = { Control: 'Ctrl', Shift: 'Shift', Alt: 'Alt', Meta: 'Cmd', ' ': 'Space', '{': '[', '}': ']', '|': '\\' };

// Keycaps on the page go down with the keys on the visitor's own keyboard. Nothing is recorded or blocked.
function useHeldKeys(platform: 'windows' | 'mac') {
    const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
    useEffect(() => {
        const label = (event: KeyboardEvent) => {
            if (event.key.startsWith('Arrow')) return event.ctrlKey && event.shiftKey ? '↑ / ↓' : '↑ / ↓ / ← / →';
            const name = keyNames[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key);
            return platform === 'mac' && name === 'Alt' ? 'Option' : name;
        };
        const down = (event: KeyboardEvent) => {
            if (event.repeat || (event.target instanceof HTMLInputElement && event.key.length === 1 && !event.ctrlKey)) return;
            setHeld(keys => new Set(keys).add(label(event)));
        };
        const clear = () => setHeld(new Set());
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', clear);
        window.addEventListener('blur', clear);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', clear);
            window.removeEventListener('blur', clear);
        };
    }, [platform]);
    return held;
}

export default function ShortcutsPage() {
    const [query, setQuery] = useState('');
    const [group, setGroup] = useState<ShortcutGroup | 'All'>('All');
    const [platform, setPlatform] = useState<'windows' | 'mac'>('windows');
    const held = useHeldKeys(platform);
    const filtered = shortcuts.filter(
        item =>
            (group === 'All' || item.group === group) &&
            `${item.action} ${item.detail} ${item.keys.join(' ')}`.toLowerCase().includes(query.toLowerCase())
    );
    return (
        <>
            <section className="wrap shortcuts-hero page-hero">
                <div>
                    <span className="eyebrow">{platform === 'windows' ? 'Windows' : 'Mac'} defaults</span>
                    <h1>
                        Capture, ask,
                        <br />
                        <mark>and navigate.</mark>
                    </h1>
                    <p>Capture screenshots, submit questions, move the overlay and browse responses from your keyboard.</p>
                    <div className="giant-keys" aria-hidden="true">
                        <kbd data-held={held.has(platform === 'windows' ? 'Ctrl' : 'Cmd') || undefined}>{platform === 'windows' ? 'Ctrl' : 'Cmd'}</kbd>
                        <kbd data-held={held.has('Enter') || undefined}>Enter ↵</kbd>
                    </div>
                </div>
                <div className="shortcut-context">
                    <div>
                        <Monitor />
                        <p>
                            On the home screen <ArrowRight size={16} />
                            <strong>Start session</strong>
                        </p>
                    </div>
                    <div>
                        <Play />
                        <p>
                            In a live session <ArrowRight size={16} />
                            <strong>Analyze current screen</strong>
                        </p>
                    </div>
                    <small>Try it: hold a key on your keyboard and find it on this page. Your saved shortcuts override these defaults.</small>
                    <div className="platform-toggle" role="group" aria-label="Shortcut platform">
                        {(['windows', 'mac'] as const).map(os => (
                            <button type="button" key={os} aria-pressed={platform === os} onClick={() => setPlatform(os)}>
                                {os === 'windows' ? 'Windows' : 'Mac'}
                            </button>
                        ))}
                    </div>
                </div>
            </section>
            <section className="shortcut-toolbar wrap">
                <label className="shortcut-search">
                    <Search size={20} />
                    <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a shortcut…" aria-label="Find a shortcut" />
                    {query && (
                        <button type="button" aria-label="Clear search" onClick={() => setQuery('')}>
                            <X size={16} />
                        </button>
                    )}
                </label>
                <div className="filter-tabs" role="group" aria-label="Shortcut categories">
                    {(['All', 'Capture', 'Responses', 'Window', 'Text'] as const).map(tab => (
                        <button type="button" key={tab} aria-pressed={group === tab} onClick={() => setGroup(tab)}>
                            {tab}
                        </button>
                    ))}
                </div>
            </section>
            <div aria-live="polite" className="sr-only">
                {filtered.length} shortcuts found
            </div>
            {(['Capture', 'Responses', 'Window', 'Text'] as const).map(category => {
                const items = filtered.filter(item => item.group === category);
                if (!items.length) return null;
                return (
                    <section
                        key={category}
                        className={`shortcut-section ${category === 'Capture' || category === 'Text' ? 'dark-section' : category === 'Window' ? 'yellow-section' : ''}`}
                    >
                        <div className="wrap">
                            <h2>
                                {
                                    {
                                        Capture: 'See it. Ask about it.',
                                        Responses: 'Read at your own pace.',
                                        Window: 'Put Hintio where you need it.',
                                        Text: 'Keep the conversation going.',
                                    }[category]
                                }
                            </h2>
                            <div className="shortcut-list">
                                {items.map(item => (
                                    <div className="shortcut-row" key={item.action}>
                                        <Keycaps keys={platformKeys(item, platform)} held={held} />
                                        <div>
                                            <h3>{item.action}</h3>
                                            <p>{item.detail}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                            {category === 'Capture' && (
                                <div className="screen-queue" aria-hidden="true">
                                    {[1, 2, 3].map(n => (
                                        <span key={n}>
                                            <b>{n}</b>
                                            <Monitor />
                                        </span>
                                    ))}
                                    <p>
                                        Three screens.
                                        <br />
                                        One complete picture.
                                    </p>
                                </div>
                            )}
                        </div>
                    </section>
                );
            })}
            {!filtered.length && (
                <div className="wrap no-results">
                    <Search size={32} />
                    <h2>No matching shortcuts.</h2>
                    <p>Try a different word or category.</p>
                    <Button
                        tone="ink"
                        onClick={() => {
                            setQuery('');
                            setGroup('All');
                        }}
                    >
                        Show all shortcuts
                    </Button>
                </div>
            )}
            <section className="wrap shortcut-customize">
                <div>
                    <h2>
                        Change your
                        <br />
                        keyboard shortcuts.
                    </h2>
                    <p>Change bindings in Settings → Keyboard Shortcuts. If another app already uses a combination, choose a different one.</p>
                </div>
                <div className="bindings-preview">
                    <Keyboard />
                    <strong>Keyboard Shortcuts</strong>
                    {shortcuts.slice(0, 4).map(item => (
                        <div key={item.action}>
                            <span>{item.action}</span>
                            <code>{platformKeys(item, platform).join(' + ')}</code>
                        </div>
                    ))}
                </div>
            </section>
            <div className="wrap destructive-note">
                <AlertTriangle size={20} />
                <p>
                    <strong>Know before you press:</strong> {platform === 'windows' ? 'Ctrl' : 'Cmd'} + Shift + X clears local app data and quits
                    Hintio. This is destructive; save anything you need first.
                </p>
            </div>
        </>
    );
}

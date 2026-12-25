import { createContext, useContext, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Minus, Square, X } from 'lucide-react';
import type { Page } from './pages';

export const GoContext = createContext<(page: Page) => void>(() => {});
export const useGo = () => useContext(GoContext);

// A real link, so it can be opened in a new tab and followed by search engines, that changes page without a reload.
export function PageLink({ to, children, className, ...rest }: { to: Page; children: ReactNode; className?: string; 'aria-current'?: 'page' }) {
    const go = useGo();
    const follow = (event: MouseEvent<HTMLAnchorElement>) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        go(to);
    };
    return (
        <a href={to} className={className} onClick={follow} {...rest}>
            {children}
        </a>
    );
}

export function Button({
    children,
    onClick,
    to,
    tone = 'yellow',
    disabled = false,
}: {
    children: ReactNode;
    onClick?: () => void;
    to?: Page;
    tone?: 'yellow' | 'ink' | 'outline';
    disabled?: boolean;
}) {
    const className = `hi-btn hi-btn-${tone}`;
    if (to)
        return (
            <PageLink to={to} className={className}>
                {children}
            </PageLink>
        );
    return (
        <button type="button" className={className} onClick={onClick} disabled={disabled}>
            {children}
        </button>
    );
}

export function Keycaps({ keys, held }: { keys: string[]; held?: ReadonlySet<string> }) {
    return (
        <span className="key-combo">
            {keys.map((key, i) => (
                <span className="key-part" key={`${key}-${i}`}>
                    {i > 0 && (
                        <span className="key-plus" aria-hidden="true">
                            +
                        </span>
                    )}
                    <kbd data-held={held?.has(key) || undefined}>{key}</kbd>
                </span>
            ))}
        </span>
    );
}

export function Waveform({ quiet = false }: { quiet?: boolean }) {
    return (
        <span className={quiet ? 'waveform waveform-quiet' : 'waveform'} aria-hidden="true">
            {[8, 17, 12, 29, 38, 22, 15, 32, 46, 30, 18, 37, 24, 12, 28, 19, 8].map((height, i) => (
                <i key={i} style={{ height, '--i': i } as CSSProperties} />
            ))}
        </span>
    );
}

export function DesktopWindow({ children, label = 'live', className = '' }: { children: ReactNode; label?: string; className?: string }) {
    return (
        <div className={`desktop-window ${className}`}>
            <div className="desktop-title">
                <span>
                    <img src="/favicon.svg" width={24} height={24} alt="" />
                    Hintio <em>/ {label}</em>
                </span>
                <span className="window-controls" aria-hidden="true">
                    <Minus size={13} />
                    <Square size={10} />
                    <X size={14} />
                </span>
            </div>
            {children}
        </div>
    );
}

// Words arrive one after another, like a live transcript. The full text is always in the page.
export function Words({ text, start = 0, step = 0.08 }: { text: string; start?: number; step?: number }) {
    return (
        <>
            {text.split(' ').map((word, i) => (
                <span key={i}>
                    <span className="word-in" style={{ '--at': `${(start + i * step).toFixed(2)}s` } as CSSProperties}>
                        {word}
                    </span>{' '}
                </span>
            ))}
        </>
    );
}

export function Answer({ question, points, start = 0.1 }: { question: string; points: string[]; start?: number }) {
    return (
        <>
            <h3>
                <Words text={question} start={start} step={0.05} />
            </h3>
            <ul>
                {points.map((point, i) => (
                    <li key={point} style={{ '--at': `${(start + 0.45 + i * 0.4).toFixed(2)}s` } as CSSProperties}>
                        <span>{point}</span>
                    </li>
                ))}
            </ul>
        </>
    );
}

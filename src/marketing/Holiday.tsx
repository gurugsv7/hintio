import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUpRight, Gift, Snowflake } from 'lucide-react';
import { holidayActive } from '../lib/holiday';
import { prices, useCurrency } from '../lib/currency';
import './holiday.css';

const never = () => () => {};

// Each page's HTML is written at build time and marked with whether the offer was on then. The first render must match it.
export function useHoliday() {
    return useSyncExternalStore(
        never,
        () => holidayActive(),
        () => (typeof document === 'undefined' ? holidayActive() : document.documentElement.dataset.holiday === 'on')
    );
}

// Drawn here so the hat stays sharp at any size and needs no image download.
export function SantaHat() {
    return (
        <svg className="santa-hat" viewBox="0 0 48 40" aria-hidden="true" focusable="false">
            <path d="M7 30C9 15 18 4 29 5c8 1 11 8 13 17-4-4-7-5-10-4 3 4 4 8 4 12Z" fill="#d7263d" />
            <path d="M29 5c8 1 11 8 13 17-4-4-7-5-10-4-1-4-2-9-3-13Z" fill="#a8172c" />
            <rect x="3" y="28" width="37" height="9" rx="4.5" fill="#fff" stroke="#d8e2f0" />
            <circle cx="42" cy="24" r="5" fill="#fff" stroke="#d8e2f0" />
        </svg>
    );
}

export function Lights() {
    if (!useHoliday()) return null;
    return (
        <div className="holiday-lights" aria-hidden="true">
            {Array.from({ length: 40 }, (_, i) => (
                <i key={i} />
            ))}
        </div>
    );
}

export function HolidayBanner({ onOpen }: { onOpen: () => void }) {
    const currency = useCurrency();
    if (!useHoliday()) return null;
    return (
        <button type="button" className="holiday-banner" onClick={onOpen}>
            <Gift size={16} aria-hidden="true" />
            <span>
                <strong>Holiday offer:</strong> 2 months for {prices.holiday[currency]}. Ends 5 January.
            </span>
            <ArrowUpRight size={15} aria-hidden="true" />
        </button>
    );
}

export function HolidayOffer({ busy, onBuy, onRecover }: { busy: boolean; onBuy: () => void; onRecover: () => void }) {
    const currency = useCurrency();
    // Passes outlast the offer, so their owners still need this link. Later passes stack, so it has no end date.
    if (!useHoliday())
        return (
            <button type="button" className="plan-recover holiday-recover" onClick={onRecover}>
                Bought the holiday offer? Retrieve holiday key <ArrowUpRight size={13} />
            </button>
        );
    const usd = currency === 'USD';
    return (
        <section className="holiday-offer" aria-labelledby="holiday-offer-title">
            <div>
                <span className="holiday-offer-kicker">
                    <Gift size={15} aria-hidden="true" /> Holiday offer · ends 5 January 2027
                </span>
                <h2 id="holiday-offer-title">Buy 1 month, get 1 free</h2>
                <p>
                    60 days of Hintio for {usd ? 'about $22 (₹2,049, charged in rupees)' : '₹2,049'}. One payment, no automatic renewal.
                </p>
            </div>
            <div className="holiday-offer-actions">
                <div className="holiday-offer-price">
                    <s>{prices.holidayWas[currency]}</s>
                    <strong>{prices.holiday[currency]}</strong>
                </div>
                <button type="button" className="plan-action plan-action-lime" disabled={busy} onClick={onBuy}>
                    {busy ? 'Opening checkout…' : 'Get 2 months'} <ArrowUpRight size={18} />
                </button>
                <button type="button" className="plan-recover" onClick={onRecover}>
                    Already paid? Retrieve holiday key <ArrowUpRight size={13} />
                </button>
            </div>
        </section>
    );
}

const choiceKey = 'hintio-snow';

// One canvas, a few dozen flakes. It never takes clicks, stops in hidden tabs, respects reduced motion and can be paused.
export function Snow() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [available, setAvailable] = useState(false);
    const [on, setOn] = useState(true);

    useEffect(() => {
        if (!holidayActive()) return;
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
        const sync = () => setAvailable(!reduced.matches);
        sync();
        try {
            setOn(localStorage.getItem(choiceKey) !== 'off');
        } catch {
            // Without storage the snow simply starts on.
        }
        reduced.addEventListener('change', sync);
        return () => reduced.removeEventListener('change', sync);
    }, []);

    useEffect(() => {
        const canvas = canvasRef.current;
        const context = canvas?.getContext('2d');
        if (!available || !on || !canvas || !context) return;
        let width = 0;
        let height = 0;
        let frame = 0;
        let previous = performance.now();
        const resize = () => {
            const ratio = Math.min(window.devicePixelRatio || 1, 2);
            width = window.innerWidth;
            height = window.innerHeight;
            canvas.width = width * ratio;
            canvas.height = height * ratio;
            context.setTransform(ratio, 0, 0, ratio, 0, 0);
        };
        resize();
        const flakes = Array.from({ length: width < 700 ? 30 : 70 }, () => ({
            x: Math.random() * width,
            y: Math.random() * height,
            r: 1 + Math.random() * 2.4,
            speed: 18 + Math.random() * 34,
            phase: Math.random() * Math.PI * 2,
        }));
        const draw = (now: number) => {
            const seconds = Math.min((now - previous) / 1000, 0.05);
            previous = now;
            context.clearRect(0, 0, width, height);
            context.fillStyle = 'rgba(139, 171, 214, 0.75)';
            context.beginPath();
            for (const flake of flakes) {
                flake.y += flake.speed * seconds;
                flake.phase += seconds;
                flake.x += Math.sin(flake.phase) * 12 * seconds;
                if (flake.y > height + 4) {
                    flake.y = -4;
                    flake.x = Math.random() * width;
                }
                context.moveTo(flake.x + flake.r, flake.y);
                context.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
            }
            context.fill();
            frame = requestAnimationFrame(draw);
        };
        // Browsers already pause animation frames in hidden tabs.
        frame = requestAnimationFrame(draw);
        window.addEventListener('resize', resize);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener('resize', resize);
            context.clearRect(0, 0, width, height);
        };
    }, [available, on]);

    if (!available) return null;
    const toggle = () => {
        setOn(!on);
        try {
            localStorage.setItem(choiceKey, on ? 'off' : 'on');
        } catch {
            // The choice lasts for this visit only.
        }
    };
    return (
        <>
            <canvas ref={canvasRef} className="holiday-snow" aria-hidden="true" />
            <button type="button" className="holiday-snow-toggle" onClick={toggle} aria-pressed={!on}>
                <Snowflake size={15} aria-hidden="true" /> {on ? 'Pause snow' : 'Let it snow'}
            </button>
        </>
    );
}

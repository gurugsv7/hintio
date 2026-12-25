import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

const never = () => () => {};

// False while the prerendered HTML is being matched, true straight after. Use it for anything only a browser knows.
export function useHydrated() {
    return useSyncExternalStore(never, () => true, () => false);
}

function watchReducedMotion(changed: () => void) {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
}

export function useReducedMotion() {
    return useSyncExternalStore(watchReducedMotion, () => window.matchMedia('(prefers-reduced-motion: reduce)').matches, () => false);
}

// True while at least part of the element is on screen.
export function useOnScreen<T extends HTMLElement>(threshold = 0.35) {
    const ref = useRef<T>(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const element = ref.current;
        if (!element || !('IntersectionObserver' in window)) return;
        const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold });
        observer.observe(element);
        return () => observer.disconnect();
    }, [threshold]);
    return [ref, visible] as const;
}

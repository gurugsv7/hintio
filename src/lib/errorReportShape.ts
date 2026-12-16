// The shape of a website error report (no browser globals, so it can be tested directly).
export type WebErrorSeverity = 'critical' | 'error' | 'warning';
export type ErrorReportOptions = { error?: unknown; message?: string; severity?: WebErrorSeverity; status?: number | null; where?: string };

export function browserFamily(userAgent: string) {
    const browser = /Edg\//.test(userAgent)
        ? 'Edge'
        : /OPR\//.test(userAgent)
          ? 'Opera'
          : /Firefox\//.test(userAgent)
            ? 'Firefox'
            : /Chrome\//.test(userAgent)
              ? 'Chrome'
              : /Safari\//.test(userAgent)
                ? 'Safari'
                : 'Other';
    const system = /Android/.test(userAgent)
        ? 'Android'
        : /iPhone|iPad/.test(userAgent)
          ? 'iOS'
          : /Windows/.test(userAgent)
            ? 'Windows'
            : /Mac OS X/.test(userAgent)
              ? 'Mac'
              : /Linux/.test(userAgent)
                ? 'Linux'
                : 'Other';
    return `${browser} on ${system}`;
}

// A short, stable code segment from a message shown on the page.
export function messageCode(text: string) {
    return (
        text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40)
            .replace(/-+$/, '') || 'unknown'
    );
}

export function buildWebErrorReport(code: string, title: string, options: ErrorReportOptions, page: string, userAgent: string) {
    const error = options.error instanceof Error ? options.error : null;
    const message = options.message ?? (error ? `${error.name}: ${error.message}` : options.error == null ? '' : String(options.error));
    return {
        source: 'web',
        code: code.toLowerCase().replace(/[^a-z0-9_.:-]/g, '-').slice(0, 64),
        title: title.slice(0, 160),
        severity: options.severity ?? 'error',
        message: message.slice(0, 500),
        stack: error?.stack?.split('\n').slice(1, 6).join('\n').slice(0, 1200),
        where: options.where,
        status: options.status ?? undefined,
        page: page.slice(0, 120),
        browser: browserFamily(userAgent),
    };
}

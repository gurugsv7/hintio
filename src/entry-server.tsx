// Used only by scripts/prerender.mjs, which writes each public page as finished HTML during the build.
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import { holidayActive } from './lib/holiday';
import { missingSupabaseEnvVars } from './lib/supabase';
import { canonicalUrl, pageForPath, pages, siteUrl, type Page } from './marketing/pages';
import { structuredData } from './marketing/structuredData';

export { canonicalUrl, holidayActive, missingSupabaseEnvVars, pages, siteUrl, structuredData };

export function renderPage(path: string) {
    const page: Page = pageForPath(path);
    return {
        page,
        html: renderToString(
            <StrictMode>
                <App path={path} />
            </StrictMode>
        ),
    };
}

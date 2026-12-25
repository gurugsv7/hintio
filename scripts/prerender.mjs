// Runs after the two Vite builds. Turns dist/index.html into one finished HTML file per page,
// plus 404.html, sitemap.xml and llms.txt. Cloudflare serves dist/pricing.html at /pricing.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const serverBuild = path.join(root, 'node_modules', '.hintio-prerender');
const site = await import(pathToFileURL(path.join(serverBuild, 'entry-server.js')).href);

const escape = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const json = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const template = await readFile(path.join(dist, 'index.html'), 'utf8');
const block = /<!--page-->[\s\S]*?<!--\/page-->/;
if (!block.test(template) || !template.includes('<div id="root"></div>')) throw new Error('index.html no longer has the page markers.');

function head(page) {
    const { title, description, hidden } = site.pages[page];
    const url = site.canonicalUrl(page);
    const data = site.structuredData(page);
    return [
        `<title>${escape(title)}</title>`,
        `<meta name="description" content="${escape(description)}" />`,
        `<meta name="robots" content="${hidden ? 'noindex, follow' : 'index, follow, max-image-preview:large'}" />`,
        ...(hidden ? [] : [`<link rel="canonical" href="${url}" />`, `<meta property="og:url" content="${url}" />`]),
        `<meta property="og:title" content="${escape(title)}" />`,
        `<meta property="og:description" content="${escape(description)}" />`,
        `<meta name="twitter:title" content="${escape(title)}" />`,
        `<meta name="twitter:description" content="${escape(description)}" />`,
        ...(data ? [`<script type="application/ld+json">${json(data)}</script>`] : []),
    ].join('\n        ');
}

async function save(file, html) {
    await mkdir(path.dirname(path.join(dist, file)), { recursive: true });
    await writeFile(path.join(dist, file), html);
}

const fill = (page, html) =>
    template
        .replace(block, () => head(page))
        .replace('<html lang="en">', `<html lang="en" data-holiday="${site.holidayActive() ? 'on' : 'off'}">`)
        .replace('<div id="root"></div>', () => `<div id="root">${html}</div>`);

const routes = Object.keys(site.pages);
for (const route of [...routes, '/help']) {
    const { page, html } = site.renderPage(route);
    if (html.length < 2000) throw new Error(`${route} rendered almost nothing.`);
    await save(route === '/' ? 'index.html' : `${route.slice(1)}.html`, fill(page, html));
}

// The owner's dashboard is drawn in the browser and stays out of search results.
await save('admin/analytics.html', template.replace(block, '<title>Hintio analytics</title>\n        <meta name="robots" content="noindex, nofollow" />'));

let changed = '';
try {
    changed = execFileSync('git', ['log', '-1', '--format=%cs', '--', 'src/marketing'], { cwd: root, encoding: 'utf8' }).trim();
} catch {
    // Without Git history the sitemap goes out without dates.
}
const listed = routes.filter(route => !site.pages[route].hidden && !site.pages[route].canonical);
await save(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed
        .map(route => `    <url><loc>${site.canonicalUrl(route)}</loc>${changed ? `<lastmod>${changed}</lastmod>` : ''}</url>`)
        .join('\n')}\n</urlset>\n`
);
await save(
    'llms.txt',
    `# Hintio\n\n> ${site.pages['/'].description}\n\n## Pages\n\n${listed
        .map(route => `- [${site.pages[route].name}](${site.canonicalUrl(route)}): ${site.pages[route].description}`)
        .join('\n')}\n`
);
await rm(serverBuild, { recursive: true, force: true });
console.log(`Prerendered ${routes.length + 1} pages, sitemap.xml and llms.txt.`);
if (site.missingSupabaseEnvVars.length)
    console.warn(
        `\n*** DO NOT DEPLOY THIS BUILD: ${site.missingSupabaseEnvVars.join(', ')} is not set, so sign-in and checkout will not work. Copy it from .env.example into .env. ***\n`
    );
// The Supabase client keeps timers running.
process.exit(0);

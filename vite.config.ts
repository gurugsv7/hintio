import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

// lucide-react's index re-exports every icon, so each build read about 1,600 files to use a few dozen.
// This points each icon import at its own file. Types and the dev server still use the index.
function directIconImports(): Plugin {
    const files = new Map<string, string>();
    return {
        name: 'direct-icon-imports',
        apply: 'build',
        enforce: 'post',
        buildStart() {
            const index = readFileSync(path.resolve(__dirname, 'node_modules/lucide-react/dist/esm/lucide-react.js'), 'utf8');
            for (const [, names, file] of index.matchAll(/export \{([^}]*)\} from '\.\/icons\/([\w-]+)\.js'/g))
                for (const [, name] of names.matchAll(/default as (\w+)/g)) files.set(name, file);
        },
        transform(code, id) {
            if (id.includes('node_modules') || !code.includes('lucide-react')) return;
            const direct = code.replace(/import \{([^}]*)\} from ["']lucide-react["'];?/g, (_, names: string) =>
                names
                    .split(',')
                    .map(name => name.trim())
                    .filter(Boolean)
                    .map(name => {
                        const [icon, local = icon] = name.split(/\s+as\s+/);
                        if (!files.has(icon)) this.error(`lucide-react has no icon file for ${icon}`);
                        return `import ${local} from 'lucide-react/dist/esm/icons/${files.get(icon)}.js';`;
                    })
                    .join(' ')
            );
            return { code: direct, map: null };
        },
    };
}

export default defineConfig(({ isSsrBuild }) => {
    return {
        plugins: [react(), tailwindcss(), directIconImports()],
        resolve: {
            alias: {
                '@': path.resolve(__dirname, '.'),
            },
        },
        build: {
            rollupOptions: {
                output: isSsrBuild
                    ? {}
                    : {
                          manualChunks: {
                              react: ['react', 'react-dom'],
                              motion: ['motion/react'],
                              supabase: ['@supabase/supabase-js'],
                          },
                      },
            },
        },
        // The page writer bundles these so Node does not have to guess their module format.
        ssr: { noExternal: ['lucide-react', 'motion'] },
        server: {
            hmr: process.env.DISABLE_HMR !== 'true',
        },
    };
});

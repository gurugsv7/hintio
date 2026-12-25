import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(({ isSsrBuild }) => {
    return {
        plugins: [react(), tailwindcss()],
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

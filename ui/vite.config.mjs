import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const lib = path.resolve(__dirname, 'src/lib');

/* the MK3 launcher's modules keep their own import paths: #lib/mods/* are
 * the copies in src/lib/mk3, #lib/* the rest of src/lib */
export default defineConfig({
    root: __dirname,
    base: './',
    plugins: [svelte()],
    resolve: {
        alias: [
            { find: /^#lib\/mods\/(.*)$/, replacement: lib + '/mk3/$1' },
            { find: /^#lib\/(.*)$/, replacement: lib + '/$1' },
        ],
    },
    build: { outDir: path.resolve(__dirname, '../renderer'), emptyOutDir: true, chunkSizeWarningLimit: 4000, target: 'chrome128' },
});

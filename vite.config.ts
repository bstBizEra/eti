import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Icons on the traveller's first screens travel in one file; one file per icon made that page
// wait for a dozen small requests. A missing name here only costs a request.
const homeIcons =
  /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](bell|calendar-days|chevron-right|circle-user-round|clipboard-plus|file-check-corner|hospital|house|list-checks|log-out|luggage|plus|refresh-cw|siren|wifi-off|x)\.mjs$/;
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/web',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'home-icons', test: homeIcons, includeDependenciesRecursively: false }],
        },
      },
    },
  },
  server: { proxy: { '/api': `http://127.0.0.1:${process.env.PORT ?? 4180}` } },
});

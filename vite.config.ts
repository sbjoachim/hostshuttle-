import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vitest/config';

/**
 * `npm run dev`        plain HTTP, reachable from a phone on the same Wi-Fi.
 * `npm run dev:https`  same, with a self-signed certificate. Needed to test
 *                      "Use my location": the Geolocation API refuses to run
 *                      on plain HTTP anywhere but localhost. The certificate
 *                      is self-signed, so the phone warns once before letting
 *                      you through.
 */
export default defineConfig(({ mode }) => ({
  // Relative asset paths so the site works from any subdirectory on the VPS.
  base: './',
  plugins: mode === 'https' ? [basicSsl()] : [],
  server: {
    // Bind every interface so a phone on the same Wi-Fi can reach it.
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    reportCompressedSize: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
}));

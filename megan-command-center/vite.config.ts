import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/command-center/',
  build: { outDir: '../public/command-center', emptyOutDir: true },
  plugins: [react(), tailwindcss()],
});

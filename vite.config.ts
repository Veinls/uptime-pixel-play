import { defineConfig } from 'vite';

const API_TARGET = process.env.API_TARGET ?? 'http://localhost:3001';
const proxy = {
  '/api': { target: API_TARGET, changeOrigin: true },
};

export default defineConfig({
  base: './',
  server: { proxy },
  preview: { proxy },
  build: {

    chunkSizeWarningLimit: 2000,
  },
});

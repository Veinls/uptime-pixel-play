

import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'server/vendor',
    emptyOutDir: false,
    minify: false,
    lib: {
      entry: 'src/sim/Simulation.ts',
      formats: ['es'],
      fileName: () => 'sim.js',
    },
  },
});

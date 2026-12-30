import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'

const r = (p: string) => resolve(import.meta.dirname, p)

export default defineConfig({
  main: { build: { rollupOptions: { input: { index: r('src/main/index.ts') } } } },
  // Sandboxed preloads must be CommonJS.
  preload: {
    build: {
      rollupOptions: {
        input: { main: r('src/preload/main.ts'), settings: r('src/preload/settings.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    root: r('src/renderer'),
    publicDir: r('src/renderer/public'),
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    server: { fs: { allow: [r('.')] } },
    build: {
      assetsInlineLimit: 0,
      rollupOptions: { input: { main: r('src/renderer/main/index.html'), settings: r('src/renderer/settings/index.html') } }
    }
  }
})

import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { buildSiteLayout } from './build/site-layout.js'

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        repeaters: resolve(import.meta.dirname, 'repeaters.html'),
      },
      output: {
        assetFileNames: asset => asset.name === 'zhejiang.geojson'
          ? 'assets/zhejiang.geojson'
          : 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    vue(),
    tailwindcss(),
    {
      name: 'public-site-layout',
      apply: 'build',
      async generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'site-layout.json',
          source: JSON.stringify(await buildSiteLayout()),
        })
      },
    },
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
      '/audio': { target: 'ws://localhost:3000', ws: true },
      '/status': { target: 'ws://localhost:3000', ws: true },
      '^/repeaters/?(?:\\?.*)?$': 'http://localhost:3000',
      '^/assets/[^/?]+-[\\w-]+\\.(?:js|css)(?:\\?.*)?$': 'http://localhost:3000',
    },
  },
})

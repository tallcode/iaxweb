import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { buildSiteLayout } from './build/site-layout.js'

let repeaterData = ''

export default defineConfig({
  // Lazy chunks, styles and imported assets follow the entry module's origin at runtime.
  base: './',
  build: {
    rollupOptions: {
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
      name: 'public-repeater-data',
      apply: 'serve',
      async configureServer(server) {
        const { tsImport } = await import('tsx/esm/api')
        const { loadDevRepeaterData }: typeof import('./build/repeater-data.js') = await tsImport('./build/repeater-data.ts', import.meta.url)
        repeaterData = loadDevRepeaterData(message => server.config.logger.warn(message), server.config.mode)
      },
      transformIndexHtml(html) {
        return html.replace('</head>', () => `  ${repeaterData}\n  </head>`)
      },
    },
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
      '/assets/coverage/': 'http://localhost:3000',
      '/audio': { target: 'ws://localhost:3000', ws: true },
      '/status': { target: 'ws://localhost:3000', ws: true },
    },
  },
})

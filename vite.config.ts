import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import { pages } from './src/router/pages'

export default defineConfig({
  base: './',
  plugins: [
    vue(),
    {
      // Static hosts need a real HTML entry for a direct visit or a reload.
      name: 'static-route-entries',
      apply: 'build',
      enforce: 'post',
      generateBundle(_options, bundle) {
        const entry = bundle['index.html']
        if (entry?.type !== 'asset' || typeof entry.source !== 'string') {
          this.error('Missing index.html')
        }
        for (const { slug, title } of pages) {
          const html = entry.source.replace('<title>Утилиты</title>', `<title>${title}</title>`)
          this.emitFile({ type: 'asset', fileName: slug + '.html', source: html })
          this.emitFile({
            type: 'asset',
            fileName: slug + '/index.html',
            source: html.replaceAll('"./assets/', '"../assets/'),
          })
        }
        delete bundle['index.html']
      },
    },
  ],
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3011',
        ws: true,
      },
      '/help-sobes-api': {
        target: 'http://127.0.0.1:3011',
        ws: true,
        rewrite: (path) => path.replace(/^\/help-sobes-api/, ''),
      },
    },
  },
})

import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig, type Connect } from 'vite'

const project = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(project, 'apps')
const pages = readdirSync(root, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() &&
      existsSync(resolve(root, entry.name, 'index.html')),
  )
  .map((entry) => entry.name)

function pageRoutes(dev: boolean): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = new URL(req.url || '/', 'http://localhost')
    const slug = url.pathname.slice(1).replace(/\/$/, '')
    if (pages.includes(slug)) {
      if (!dev && url.pathname.endsWith('/')) {
        res.writeHead(302, { Location: '../' + slug + url.search })
        res.end()
        return
      }
      req.url =
        (dev ? '/' + slug + '/index.html' : '/' + slug + '.html') + url.search
    }
    next()
  }
}

export default defineConfig({
  root,
  base: './',
  experimental: {
    renderBuiltUrl(filename, { hostType }) {
      // The utility-pages plugin publishes every HTML file at the same depth.
      if (hostType === 'html') return './' + filename
    },
  },
  appType: 'mpa',
  envDir: project,
  server: {
    proxy: {
      '/help-sobes-api': {
        target: 'http://127.0.0.1:3011',
        ws: true,
        rewrite: (path) => path.replace(/^\/help-sobes-api/, ''),
      },
    },
  },
  plugins: [
    vue(),
    {
      name: 'utility-pages',
      configureServer(server) {
        server.middlewares.use(pageRoutes(true))
      },
      configurePreviewServer(server) {
        server.middlewares.use(pageRoutes(false))
      },
      enforce: 'post',
      generateBundle(_options, bundle) {
        for (const page of pages) {
          const key = page + '/index.html'
          const html = bundle[key]
          if (html?.type !== 'asset') this.error('Missing page: ' + key)
          html.fileName = page + '.html'
          bundle[html.fileName] = html
          delete bundle[key]
        }
      },
    },
  ],
  build: {
    outDir: resolve(project, 'dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: [
        resolve(root, 'index.html'),
        ...pages.map((page) => resolve(root, page, 'index.html')),
      ],
    },
  },
})

import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'

// '@product' resolves to the built-in default (empty). An alternate build
// can set COW_PRODUCT_DIR to point at another module instead.
const productDir =
  process.env.COW_PRODUCT_DIR || path.resolve(__dirname, 'src/renderer/src/product/default')

// When '@product' points outside this project, its files can't resolve shared
// deps from their own tree. Alias the shared runtime deps to this project's
// node_modules so an out-of-tree product module imports the same instances.
const nodeModules = path.resolve(__dirname, 'node_modules')
const sharedDepAliases = process.env.COW_PRODUCT_DIR
  ? {
      react: path.join(nodeModules, 'react'),
      'react-dom': path.join(nodeModules, 'react-dom'),
      'react/jsx-runtime': path.join(nodeModules, 'react/jsx-runtime'),
      'react-router-dom': path.join(nodeModules, 'react-router-dom'),
      'lucide-react': path.join(nodeModules, 'lucide-react'),
    }
  : {}

// Excalidraw loads its font files at runtime by a base URL, not through Vite's
// asset graph. Serve the package's fonts from that URL in dev and copy them
// next to the built renderer, so annotation text works with no network.
function excalidrawFonts(): Plugin {
  const source = path.resolve(__dirname, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts')
  return {
    name: 'cow-excalidraw-fonts',
    configureServer(server) {
      server.middlewares.use('/excalidraw', (req, res, next) => {
        const rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '')
        const file = path.resolve(source, rel)
        if (!rel.startsWith('fonts/') || (file !== source && !file.startsWith(source + path.sep))) {
          next()
          return
        }
        fs.stat(file, (err, stat) => {
          if (err || !stat.isFile()) {
            next()
            return
          }
          res.setHeader('Content-Type', 'font/woff2')
          res.setHeader('Cache-Control', 'no-cache')
          fs.createReadStream(file).pipe(res)
        })
      })
    },
    closeBundle() {
      const target = path.resolve(__dirname, 'dist/renderer/excalidraw/fonts')
      fs.cpSync(source, target, { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [react(), excalidrawFonts()],
  root: path.resolve(__dirname, 'src/renderer'),
  base: './',
  publicDir: path.resolve(__dirname, '../channel/web/static'),
  build: {
    outDir: path.resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
  },
  server: {
    // Keep in sync with VITE_DEV_PORTS in src/main/index.ts. strictPort makes a
    // clash fail loudly instead of drifting to the next free port, which the
    // main process would not be looking at.
    port: 5173,
    strictPort: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer/src'),
      '@product': productDir,
      ...sharedDepAliases,
    },
  },
})

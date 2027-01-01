import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// One canonical origin for every SEO surface (canonical tags, Open Graph,
// robots.txt, structured data). Set SITE_URL (or VITE_SITE_URL) at build time
// when the site moves to a custom domain; nothing else hardcodes the host.
const SITE_URL = (process.env.VITE_SITE_URL || process.env.SITE_URL || 'https://soosai-hardwares.vercel.app').replace(/\/$/, '')

const seoPlugin = () => {
  let outDir = 'dist'
  let root = process.cwd()
  return {
    name: 'soosai-seo',
    configResolved(config) {
      outDir = config.build.outDir
      root = config.root
    },
    transformIndexHtml(html) {
      return html.replaceAll('%SITE_URL%', SITE_URL)
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *
Allow: /
Disallow: /admin

Sitemap: ${SITE_URL}/sitemap.xml
`,
      })
    },
    // Vercel serves a static dist/index.html for "/" before any rewrite runs,
    // which would bypass the serverless homepage renderer. The SPA shell is
    // therefore shipped as app.html; vercel.json routes /admin/* to it and the
    // api/*.js functions read it to build their HTML.
    closeBundle() {
      const from = path.resolve(root, outDir, 'index.html')
      const to = path.resolve(root, outDir, 'app.html')
      if (fs.existsSync(from)) fs.renameSync(from, to)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  // Vite derives isProduction from process.env.NODE_ENV, so a stray
  // NODE_ENV=development in the build environment (Vercel's project settings,
  // for one) silently resolves React's development export condition and ships
  // a ~304KB dev build with jsxDEV instead of the ~178KB production one.
  // Pin it for builds only; `vite dev` is left alone.
  if (command === 'build') {
    process.env.NODE_ENV = 'production';
  }

  return {
    plugins: [react(), ...(command === 'build' ? [seoPlugin()] : [])],
    define: {
      'import.meta.env.VITE_SITE_URL': JSON.stringify(SITE_URL),
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:5000',
          changeOrigin: true,
        },
      },
    },
    build: {
      target: 'esnext',
      minify: 'terser',
      terserOptions: {
        compress: {
          drop_console: true,
          drop_debugger: true,
        },
      },
      rollupOptions: {
        output: {
          // Order matters: these are substring tests, so the most specific
          // package names must be checked first. Testing 'node_modules/react'
          // before 'node_modules/react-router-dom' would swallow the router
          // (and react-dom) into vendor-react and the router chunk would never
          // be emitted at all.
          manualChunks: (id) => {
            if (id.includes('node_modules/react-router')) {
              return 'vendor-router';
            }
            if (id.includes('node_modules/framer-motion')) {
              return 'vendor-motion';
            }
            if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) {
              return 'vendor-charts';
            }
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
              return 'vendor-react';
            }
          },
        },
      },
      cssCodeSplit: true,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 500,
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-router-dom', 'framer-motion'],
    },
  };
})

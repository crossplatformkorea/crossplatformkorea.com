import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { sitemapPlugin } from './vite-plugin-sitemap.ts';
import { rssPlugin } from './vite-plugin-rss.ts';

// Vendor code in its own files, so returning visitors only download application
// code again after a deploy.
const vendorGroups = Object.entries({
  'react-vendor': ['react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler'],
  'convex-vendor': ['convex', '@convex-dev/auth'],
  'ui-vendor': [
    '@radix-ui',
    'clsx',
    'tailwind-merge',
    'framer-motion',
    'motion-dom',
    'motion-utils',
  ],
  'icons-vendor': ['lucide-react', '@icons-pack/react-simple-icons'],
  'i18n-vendor': ['i18next', 'react-i18next', 'date-fns'],
  'markdown-vendor': ['react-markdown', 'rehype-raw', 'remark-breaks'],
  'utils-vendor': ['zustand', 'sonner'],
}).map(([name, packages]) => ({
  name,
  // Windows separates paths with a backslash.
  test: new RegExp(`/node_modules/(?:${packages.join('|')})/`.replaceAll('/', '[\\\\/]')),
}));

// https://vite.dev/config/
export default defineConfig({
  envDir: '../..',
  plugins: [
    react(),
    tailwindcss(),
    sitemapPlugin({
      hostname: 'https://crossplatformkorea.com',
    }),
    rssPlugin({
      hostname: 'https://crossplatformkorea.com',
      title: 'Cross-Platform Korea',
      description:
        '한국 크로스플랫폼 개발자 커뮤니티 — React Native, Flutter, Kotlin Multiplatform, Tauri, Electron 등 최신 소식과 심층 해설.',
    }),
  ],
  publicDir: 'public',
  resolve: {
    // The docs app is in the same workspace, and two copies of React break hooks.
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@convex': path.resolve(import.meta.dirname, '../../convex'),
    },
  },
  build: {
    sourcemap: false, // Disable source maps for production
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: vendorGroups,
        },
      },
    },
    // 청크 크기 경고 한계를 조정
    chunkSizeWarningLimit: 500,
  },
});

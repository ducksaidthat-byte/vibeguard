import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');

async function buildExtension() {
  // Pass 1: Side Panel React HTML app -> dist/ (clears dist/)
  console.log('[1/4] Building Side Panel UI -> dist/sidepanel.html');
  await build({
    root: rootDir,
    configFile: false,
    base: './',
    publicDir: false,
    plugins: [react()],
    build: {
      outDir: distDir,
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: {
        input: path.join(rootDir, 'sidepanel.html'),
      },
    },
  });

  // Pass 2: Background Service Worker -> single-file ESM dist/background.js
  console.log('[2/4] Building Background Service Worker -> dist/background.js');
  await build({
    root: rootDir,
    configFile: false,
    publicDir: false,
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      target: 'es2022',
      lib: {
        entry: path.join(rootDir, 'src', 'background', 'index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // Pass 3: Isolated Content Script -> single-file IIFE dist/content.js
  console.log('[3/4] Building Content Script -> dist/content.js');
  await build({
    root: rootDir,
    configFile: false,
    publicDir: false,
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      target: 'es2022',
      lib: {
        entry: path.join(rootDir, 'src', 'content', 'index.ts'),
        name: 'VibeGuardContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // Pass 4: MAIN World Page Hook -> single-file IIFE dist/page-hook.js
  console.log('[4/4] Building MAIN-World Page Hook -> dist/page-hook.js');
  await build({
    root: rootDir,
    configFile: false,
    publicDir: false,
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      target: 'es2022',
      lib: {
        entry: path.join(rootDir, 'src', 'page-hook', 'index.ts'),
        name: 'VibeGuardPageHook',
        formats: ['iife'],
        fileName: () => 'page-hook.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // Copy public/ (manifest.json + icons/) into dist/
  console.log('Copying public/ assets -> dist/');
  fs.cpSync(publicDir, distDir, { recursive: true, force: true });

  // Verify every required manifest & runtime asset exists and is non-empty
  const requiredFiles = [
    'manifest.json',
    'sidepanel.html',
    'background.js',
    'content.js',
    'page-hook.js',
    'icons/icon-16.png',
    'icons/icon-48.png',
    'icons/icon-128.png',
  ];

  const missing = [];
  for (const relPath of requiredFiles) {
    const fullPath = path.join(distDir, relPath);
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).size === 0) {
      missing.push(relPath);
    }
  }

  if (missing.length > 0) {
    throw new Error(`Extension build verification failed; missing or empty files in dist/: ${missing.join(', ')}`);
  }

  // Validate dist/manifest.json syntax
  JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));

  console.log('VibeGuard extension build verified successfully in dist/.');
}

buildExtension().catch((err) => {
  console.error(err);
  process.exit(1);
});

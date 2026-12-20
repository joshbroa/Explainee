import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const host = process.env.TAURI_DEV_HOST;

const ORT_WASM_FILES = [
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
];

/**
 * Serves ONNX Runtime Web WASM binaries locally from `/ort/` in dev and copies
 * them into `dist/ort/` on production build so Kokoro-82M never relies on external CDNs.
 */
function serveLocalOrtWasm(): Plugin {
  const ortSourceDir = path.resolve(
    __dirname,
    'node_modules/@huggingface/transformers/dist',
  );

  return {
    name: 'explainee-local-ort-wasm',
    configureServer(server) {
      server.middlewares.use('/ort', (req, res, next) => {
        const cleanName = (req.url ?? '').split('?')[0].replace(/^\/+/, '');
        if (!ORT_WASM_FILES.includes(cleanName)) {
          next();
          return;
        }
        const filePath = path.join(ortSourceDir, cleanName);
        if (!fs.existsSync(filePath)) {
          next();
          return;
        }
        res.setHeader(
          'Content-Type',
          cleanName.endsWith('.wasm') ? 'application/wasm' : 'application/javascript',
        );
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      const outDir = path.resolve(__dirname, 'dist/ort');
      fs.mkdirSync(outDir, { recursive: true });
      for (const fileName of ORT_WASM_FILES) {
        const src = path.join(ortSourceDir, fileName);
        const dest = path.join(outDir, fileName);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dest);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serveLocalOrtWasm()],
  worker: {
    format: 'es',
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**', '**/design/**'],
    },
  },
});

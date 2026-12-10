import path from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { GET as handleHlsProxyGet } from './api/hls-proxy';

function attachHlsProxyMiddleware(
  middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  },
) {
  middlewares.use((req, res, next) => {
    const reqUrl = req.url ?? '';
    if (!reqUrl.startsWith('/hls-proxy?')) {
      next();
      return;
    }
    const host = req.headers.host || 'localhost:5173';
    const headers = new Headers();
    if (typeof req.headers.range === 'string') {
      headers.set('range', req.headers.range);
    }
    const abortCtrl = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortCtrl.abort();
    });

    const webReq = new Request(`http://${host}${reqUrl}`, {
      method: 'GET',
      headers,
      signal: abortCtrl.signal,
    });
    void handleHlsProxyGet(webReq)
      .then((webRes) => {
        if (res.destroyed || res.writableEnded) return;
        res.statusCode = webRes.status;
        webRes.headers.forEach((value, key) => {
          res.setHeader(key, value);
        });
        if (!webRes.body) {
          res.end();
          return;
        }
        const nodeStream = Readable.fromWeb(
          webRes.body as unknown as Parameters<typeof Readable.fromWeb>[0],
        );
        // Wajib pasang error handler agar timeout/abort upstream tidak menjatuhkan proses Vite dev server
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.destroy();
        });
        res.on('close', () => {
          if (!nodeStream.destroyed) nodeStream.destroy();
        });
        nodeStream.pipe(res);
      })
      .catch(() => {
        if (!res.headersSent && !res.destroyed) {
          res.statusCode = 502;
          res.end('HLS proxy error');
        } else if (!res.writableEnded) {
          res.destroy();
        }
      });
  });
}

function hlsProxyPlugin(): Plugin {
  return {
    name: 'patra-hls-proxy',
    configureServer(server) {
      attachHlsProxyMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachHlsProxyMiddleware(server.middlewares);
    },
  };
}

const hlsProxyEntries: Record<string, ProxyOptions> = {
  '/hls-proxy/magelang-restreamer': {
    target: 'https://restreamer.magelangkota.go.id',
    changeOrigin: true,
    rewrite: (p) => p.replace(/^\/hls-proxy\/magelang-restreamer/, ''),
  },
};

export default defineConfig({
  plugins: [react(), hlsProxyPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      ...hlsProxyEntries,
    },
  },
  preview: {
    proxy: {
      ...hlsProxyEntries,
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('onnxruntime-web')) return 'vendor-onnx';
          if (id.includes('hls.js')) return 'vendor-hls';
          if (
            id.includes('recharts') ||
            id.includes('d3-') ||
            id.includes('victory-vendor')
          ) {
            return 'vendor-charts';
          }
          if (id.includes('leaflet')) return 'vendor-leaflet';
          if (id.includes('@tanstack/react-query')) return 'vendor-query';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (
            id.includes('react-dom') ||
            id.includes('react-router') ||
            /[\\/]node_modules[\\/]react[\\/]/.test(id)
          ) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
  // Wajib kecualikan onnxruntime-web agar Vite tidak menulis ulang loader .mjs/.wasm runtime-nya.
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
});

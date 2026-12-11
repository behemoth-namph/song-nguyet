import { defineConfig } from 'vite';
import { gameServerPlugin, buildVersionPlugin } from './server/vite-plugin';

// Mã bản build: mọi máy trong cùng một trận phải chạy đúng một bản thì mô phỏng mới trùng nhau
const build = Date.now().toString(36);

export default defineConfig({
  // host: true để máy khác trong cùng mạng mở được game và vào chung trận
  server: { port: 5183, strictPort: false, host: true },
  preview: { port: 5183, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  define: { __BUILD__: JSON.stringify(build) },
  plugins: [gameServerPlugin(), buildVersionPlugin(build)],
});

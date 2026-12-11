// Cho `npm run dev` và `npm run preview` chạy luôn máy chủ phòng chơi trên cùng cổng với trang web.

import type { Plugin } from 'vite';
import type { Server as HttpServer } from 'node:http';
import { attachGameServer } from './attach';

export function gameServerPlugin(): Plugin {
  const attach = (http: unknown) => {
    if (http) attachGameServer(http as HttpServer, { log: (m) => console.log(`[phòng chơi] ${m}`) });
  };
  return {
    name: 'song-nguyet-game-server',
    configureServer(server) {
      attach(server.httpServer);
    },
    configurePreviewServer(server) {
      attach(server.httpServer);
    },
  };
}

/** Ghi mã bản build vào dist/version.json để máy chủ độc lập biết mình đang phục vụ bản nào. */
export function buildVersionPlugin(build: string): Plugin {
  return {
    name: 'song-nguyet-build-version',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) });
    },
  };
}

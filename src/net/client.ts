// Kết nối WebSocket tới máy chủ phòng chơi.

import { ClientMsg, ServerMsg, WS_PATH } from './protocol';

/** Mã bản build của trang này (gắn lúc build). Mọi máy trong một trận phải cùng bản build. */
export const BUILD: string = typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev';
const RELOADED_KEY = 'songnguyet.reloadedFor';

function serverUrl(): string {
  const custom = import.meta.env.VITE_WS_URL as string | undefined;
  if (custom) return custom;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${WS_PATH}`;
}

export class NetClient {
  /** Địa chỉ mạng nội bộ của máy chủ (chỉ có khi mở game ngay trên máy chủ). */
  lan: string[] = [];
  /** Trang đang tự tải lại để lấy bản game mới. */
  reloading = false;
  /** Độ trễ khứ hồi gần nhất, mili giây. */
  ping: number | null = null;
  onMessage: (m: ServerMsg) => void = () => {};
  /** Kết nối đang dùng bị đóng ngoài ý muốn. */
  onClose: () => void = () => {};

  private ws: WebSocket | null = null;
  private pingTimer = 0;

  get connected(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  /** Mở kết nối (nếu chưa có). Hoàn tất khi máy chủ chào lại; báo lỗi nếu không tới được máy chủ. */
  open(timeoutMs = 6000): Promise<void> {
    if (this.connected) return Promise.resolve();
    this.close();
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(serverUrl());
      } catch {
        reject(new Error('Không mở được kết nối.'));
        return;
      }
      this.ws = ws;
      const fail = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.ws === ws) this.ws = null;
        ws.close();
        reject(new Error('Không kết nối được tới máy chủ trận đấu.'));
      };
      const timer = setTimeout(fail, timeoutMs);
      ws.onmessage = (e) => {
        let m: ServerMsg;
        try {
          m = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (m.t === 'hello') {
          if (m.v && m.v !== BUILD) {
            // Máy chủ đã lên bản mới còn trang này là bản cũ (tab mở từ trước): tải lại một lần để lấy bản mới
            let already = false;
            try {
              already = sessionStorage.getItem(RELOADED_KEY) === m.v;
              sessionStorage.setItem(RELOADED_KEY, m.v);
            } catch {
              already = true;
            }
            if (!already) {
              this.reloading = true;
              location.reload();
              return;
            }
          }
          this.lan = m.lan;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this.startPing();
            resolve();
          }
        } else if (m.t === 'pong') {
          this.ping = Math.max(0, Math.round(performance.now() - m.ts));
        } else if (this.ws === ws) this.onMessage(m);
      };
      ws.onerror = fail;
      ws.onclose = () => {
        if (!settled) return fail();
        if (this.ws !== ws) return;
        this.ws = null;
        this.stopPing();
        this.onClose();
      };
    });
  }

  send(m: ClientMsg) {
    if (this.connected) this.ws!.send(JSON.stringify(m));
  }

  /** Chủ động đóng kết nối (không gọi onClose). */
  close() {
    this.stopPing();
    const ws = this.ws;
    this.ws = null;
    this.ping = null;
    if (ws) ws.close();
  }

  private startPing() {
    this.stopPing();
    const beat = () => this.send({ t: 'ping', ts: performance.now() });
    beat();
    this.pingTimer = window.setInterval(beat, 2000);
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = 0;
  }
}

// Petit client WebSocket pour le duel.
export class Net {
  constructor() { this.ws = null; this.handlers = new Map(); }

  on(type, fn) { this.handlers.set(type, fn); return this; }
  emit(type, msg) { const fn = this.handlers.get(type); if (fn) fn(msg); }
  get connected() { return !!this.ws && this.ws.readyState === 1; }

  connect() {
    if (this.connected) return Promise.resolve();
    if (location.protocol === 'file:') return Promise.reject(new Error('file'));
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      } catch (e) { reject(e); return; }
      const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('timeout')); }, 6000);
      ws.onopen = () => { clearTimeout(timer); this.ws = ws; resolve(); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('ws')); };
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m && m.t) this.emit(m.t, m);
      };
      ws.onclose = () => { if (this.ws === ws) this.ws = null; this.emit('close', {}); };
    });
  }

  send(obj) { if (this.connected) this.ws.send(JSON.stringify(obj)); }
  close() { if (this.ws) { try { this.ws.close(); } catch {} this.ws = null; } }
}

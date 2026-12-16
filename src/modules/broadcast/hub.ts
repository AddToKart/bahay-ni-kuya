// WebSocket fan-out with snapshot diffing and debounce.

export interface WsLike {
  send(data: string): void;
}

export class WsHub {
  private clients = new Set<WsLike>();
  private lastSignature = "";
  private pending: ReturnType<typeof setTimeout> | null = null;

  constructor(private buildSnapshot: () => unknown) {}

  add(ws: WsLike): void {
    this.clients.add(ws);
  }

  remove(ws: WsLike): void {
    this.clients.delete(ws);
  }

  sendRaw(payload: string): void {
    for (const ws of this.clients) {
      try {
        ws.send(payload);
      } catch {
        this.clients.delete(ws);
      }
    }
  }

  broadcast(force = false): void {
    const snapshot = this.buildSnapshot() as Record<string, unknown>;
    // Compare everything but the timestamp, so house and challenge changes are pushed too
    const signature = JSON.stringify({ ...snapshot, ts: 0 });
    if (!force && signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.sendRaw(JSON.stringify(snapshot));
  }

  schedule(): void {
    if (this.pending) return;
    this.pending = setTimeout(() => {
      this.pending = null;
      this.broadcast(false);
    }, 60);
  }
}

import type { WsEvent } from "../types";

type Listener = (event: WsEvent) => void;
type StateListener = (connected: boolean) => void;

export class ChatSocket {
  private socket?: WebSocket;
  private retryTimer?: number;
  private attempts = 0;
  private closedByUser = false;
  private connected = false;
  private listeners = new Set<Listener>();
  private stateListeners = new Set<StateListener>();

  connect() {
    if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING)
      return;
    this.closedByUser = false;
    const configured = import.meta.env.VITE_WS_URL as string | undefined;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = configured ?? `${protocol}//${window.location.host}/ws`;
    this.socket = new WebSocket(url);
    this.socket.addEventListener("open", () => {
      this.attempts = 0;
      this.connected = true;
      this.notifyState(true);
    });
    this.socket.addEventListener("message", (message) => {
      try {
        const raw = JSON.parse(String(message.data)) as WsEvent & { data?: unknown };
        const event = { ...raw, payload: raw.payload ?? raw.data } as WsEvent;
        this.listeners.forEach((listener) => listener(event));
      } catch {
        // Ignore malformed server events while keeping the connection alive.
      }
    });
    this.socket.addEventListener("close", () => {
      this.connected = false;
      this.notifyState(false);
      if (!this.closedByUser) this.scheduleRetry();
    });
    this.socket.addEventListener("error", () => this.socket?.close());
  }

  close() {
    this.closedByUser = true;
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    this.connected = false;
    this.notifyState(false);
    this.socket?.close();
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeState(listener: StateListener) {
    this.stateListeners.add(listener);
    listener(this.connected);
    return () => this.stateListeners.delete(listener);
  }

  private notifyState(connected: boolean) {
    this.stateListeners.forEach((listener) => listener(connected));
  }

  private scheduleRetry() {
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    const delay = Math.min(30_000, 1_000 * 2 ** this.attempts) + Math.random() * 500;
    this.attempts += 1;
    this.retryTimer = window.setTimeout(() => this.connect(), delay);
  }
}

export const chatSocket = new ChatSocket();

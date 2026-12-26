// The parts of Cloudflare's runtime the Worker uses (src-worker.ts, access-store.ts, auth0-worker.ts), written by hand: the
// full @cloudflare/workers-types replaces the browser's own types, which app/engine shares. Types only.

interface WorkerSqlStorage { exec(query: string, ...values: unknown[]): { toArray(): any[] } }
interface WorkerStorageOps {
  get<T = any>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  put(entries: Record<string, unknown>): Promise<void>;
  delete(key: string): Promise<boolean>;
  delete(keys: string[]): Promise<number>;
}
interface WorkerStorage extends WorkerStorageOps {
  sql: WorkerSqlStorage;
  deleteAll(): Promise<void>;
  setAlarm(time: number): Promise<void>;
  deleteAlarm(): Promise<void>;
  transaction<T>(run: (txn: WorkerStorageOps) => Promise<T>): Promise<T>;
  transactionSync<T>(run: () => T): T;
}
/** A server-side socket: its attachment outlives the Durable Object's sleep. */
interface WorkerSocket extends WebSocket { serializeAttachment(value: unknown): void; deserializeAttachment(): any }
interface WorkerObjectState { storage: WorkerStorage; acceptWebSocket(socket: WorkerSocket): void; getWebSockets(): WorkerSocket[] }
interface WorkerObjectStub { fetch(request: Request | string, init?: RequestInit): Promise<Response> }
interface WorkerObjectNamespace { idFromName(name: string): unknown; get(id: any): WorkerObjectStub }
/** The bindings and settings of wrangler.jsonc, and the secrets. */
interface WorkerEnv {
  TOURNAMENTS?: WorkerObjectNamespace;
  ASSETS?: { fetch(request: Request | string): Promise<Response> };
  AUTH0_DOMAIN?: string; AUTH0_AUDIENCE?: string; AUTH0_CLIENT_ID?: string;
  ADMIN_EMAILS?: string; KSM_RESET_KEY?: string;
}
declare const WebSocketPair: { new(): { 0: WebSocket; 1: WorkerSocket } };
interface ResponseInit { webSocket?: WebSocket }

/** vite.config.ts puts the version in the printed pages. */
declare const __PRINT_VERSION__: string;
declare module '*.css';

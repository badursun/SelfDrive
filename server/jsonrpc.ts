import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { agentEnv } from './env.ts';
import { signalChild } from './childSignal.ts';

export interface RpcRequest {
  id: number | string;
  method: string;
  params?: any;
}

/**
 * Newline-delimited JSON-RPC over a child process's stdio.
 * Used for Codex app-server and for any ACP agent: both speak this framing.
 * Emits 'notification' (method, params), 'request' (RpcRequest), 'stderr' (text), 'exit' (code).
 */
export class JsonRpcProcess extends EventEmitter {
  readonly child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number | string, { resolve: (v: any) => void; reject: (e: Error) => void; method: string }>();
  private buf = '';
  /** Codex app-server omits "jsonrpc":"2.0"; ACP requires it. */
  private readonly strict: boolean;

  constructor(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv; strict: boolean }) {
    super();
    this.strict = opts.strict;
    this.child = spawn(cmd, args, { cwd: opts.cwd, env: agentEnv(opts.env as Record<string, string> | undefined), stdio: 'pipe' });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (d: string) => this.onData(d));
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (d: string) => this.emit('stderr', d));
    this.child.stdin.on('error', (err) => this.failAll(err));
    this.child.on('error', (err) => {
      this.failAll(err);
      this.emit('exit', -1, err.message);
    });
    this.child.on('exit', (code) => {
      this.failAll(new Error(`process exited (${code})`));
      this.emit('exit', code ?? 0);
    });
  }

  private failAll(err: Error) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        this.emit('stderr', line + '\n');
        continue;
      }
      if (msg.method && msg.id !== undefined && msg.id !== null) this.emit('request', msg as RpcRequest);
      else if (msg.method) this.emit('notification', msg.method, msg.params);
      else if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) continue;
        this.pending.delete(msg.id);
        if (msg.error) {
          // Codex reports the provider failure code (usageLimitExceeded, unauthorized, modelNotFound…) next to
          // the message; keep it (and the raw error) so the delivery path can classify by code, not only by text.
          const err = new Error(`${p.method}: ${msg.error.message ?? JSON.stringify(msg.error)}`) as Error & {
            codexErrorInfo?: unknown;
            rpcError?: unknown;
            data?: unknown;
          };
          err.codexErrorInfo = msg.error.codexErrorInfo ?? msg.error.data?.codexErrorInfo;
          err.rpcError = msg.error;
          err.data = msg.error.data;
          p.reject(err);
        }
        else p.resolve(msg.result);
      }
    }
  }

  private write(obj: Record<string, unknown>): boolean {
    if (this.child.stdin.destroyed) return false;
    this.child.stdin.write(JSON.stringify(this.strict ? { jsonrpc: '2.0', ...obj } : obj) + '\n');
    return true;
  }

  request<T = any>(method: string, params?: unknown, timeoutMs = 0): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      const clear = () => {
        if (timer) clearTimeout(timer);
        timer = undefined;
      };
      this.pending.set(id, {
        resolve: (v) => {
          clear();
          resolve(v);
        },
        reject: (e) => {
          clear();
          reject(e);
        },
        method,
      });
      const sent = this.write(params === undefined ? { id, method } : { id, method, params });
      if (!sent) {
        const pending = this.pending.get(id);
        this.pending.delete(id);
        pending?.reject(new Error(`${method}: stdin closed`));
        return;
      }
      if (timeoutMs > 0)
        timer = setTimeout(() => {
          if (this.pending.delete(id)) {
            clear();
            reject(new Error(`${method}: timed out`));
          }
        }, timeoutMs);
    });
  }

  notify(method: string, params?: unknown) {
    this.write(params === undefined ? { method } : { method, params });
  }

  respond(id: number | string, result: unknown) {
    this.write({ id, result });
  }

  respondError(id: number | string, message: string, code = -32601) {
    this.write({ id, error: { code, message } });
  }

  kill() {
    if (!this.child.killed) signalChild(this.child, 'SIGTERM');
    setTimeout(() => {
      signalChild(this.child, 'SIGKILL');
    }, 3000).unref();
  }
}

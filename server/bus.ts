import { EventEmitter } from 'node:events';
import type { ServerMessage } from './types.ts';

/** Fan-out of everything the browser needs to see. The WebSocket layer subscribes. */
class Bus extends EventEmitter {
  send(msg: ServerMessage) {
    this.emit('message', msg);
  }
}

export const bus = new Bus();
bus.setMaxListeners(100);

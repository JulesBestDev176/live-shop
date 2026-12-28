import { Inject, Logger, type OnApplicationShutdown } from '@nestjs/common';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import type { WebSocket } from 'ws';
import { SESSION_COOKIE } from '../auth/auth.guard.js';
import { AuthService } from '../auth/auth.service.js';
import { ENV, type Env } from '../config/config.module.js';
import { CryptoService } from '../infra/crypto.service.js';
import { ShopsService } from '../shops/shops.service.js';
import { DatabaseChanges } from './database-changes.js';

const OPEN = 1;
/** A rush becomes at most one message per room in this time. */
const PACE_MS = 500;
const HEARTBEAT_MS = 20_000;
/** A phone that no longer reads its messages is dropped. It reconnects when it can. */
const MAX_BUFFERED_BYTES = 1024 * 1024;
const REFUSED = 4403;

type Message =
  | { type: 'ready' | 'changed' | 'alive' }
  | { type: 'catalog'; catalog: Awaited<ReturnType<ShopsService['freshCatalog']>> };

interface Room {
  topic: string;
  /** Set for the public pages of a shop. */
  slug?: string;
  sockets: Set<WebSocket>;
  dirty: boolean;
  sending: boolean;
}

/**
 * Tells open pages that something changed. One socket follows one thing, named in its address:
 *   /api/ws?slug=…    a shop, for customers. The new catalogue comes with the message.
 *   /api/ws?order=…   an order, for whoever holds its signed link.
 *   /api/ws?seller    the shop of the signed-in seller or helper.
 * For the last two the page reads the API again, which checks its rights each time.
 */
@WebSocketGateway({ path: '/api/ws', maxPayload: 1024 })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnApplicationShutdown
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly rooms = new Map<string, Room>();
  private readonly roomOf = new Map<WebSocket, Room>();
  private readonly silent = new WeakSet<WebSocket>();
  private heartbeat?: NodeJS.Timeout;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly auth: AuthService,
    private readonly shops: ShopsService,
    private readonly crypto: CryptoService,
    private readonly changes: DatabaseChanges,
  ) {}

  async afterInit(): Promise<void> {
    this.heartbeat = setInterval(() => this.checkSockets(), HEARTBEAT_MS);
    await this.changes.listen(
      (topic) => this.touch(this.rooms.get(topic)),
      () => this.rooms.forEach((room) => this.touch(room)),
    );
  }

  async handleConnection(socket: WebSocket, request: IncomingMessage): Promise<void> {
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => this.silent.delete(socket));
    // Browsers send the session cookie from any site: only our own pages may use it.
    const { origin } = request.headers;
    if (origin !== undefined && origin !== this.env.webUrl) return socket.close(REFUSED);
    try {
      const target = await this.target(request);
      if (!target) return socket.close(REFUSED);
      if (socket.readyState !== OPEN) return;
      this.join(socket, target);
      // The page reads its data after this, so nothing falls between reading and following.
      this.send(socket, { type: 'ready' });
    } catch (error) {
      this.logger.error(error);
      socket.close(1011);
    }
  }

  handleDisconnect(socket: WebSocket): void {
    const room = this.roomOf.get(socket);
    if (!room) return;
    this.roomOf.delete(socket);
    room.sockets.delete(socket);
    if (!room.sockets.size) this.rooms.delete(room.topic);
  }

  async onApplicationShutdown(): Promise<void> {
    clearInterval(this.heartbeat);
    await this.changes.stop();
    for (const socket of this.roomOf.keys()) socket.terminate();
  }

  private async target(request: IncomingMessage): Promise<{ topic: string; slug?: string } | null> {
    const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
    const slug = query.get('slug');
    if (slug) {
      const id = await this.shops.idOf(slug);
      return id ? { topic: `catalog:${id}`, slug } : null;
    }
    const link = query.get('order');
    if (link) {
      const id = this.crypto.readLink('order', link);
      return id ? { topic: `order:${id}` } : null;
    }
    if (!query.has('seller')) return null;
    const token = new RegExp(`(?:^|; )${SESSION_COOKIE}=([^;]+)`).exec(
      request.headers.cookie ?? '',
    );
    const user = token && (await this.auth.userFromToken(token[1]!));
    const shopId = user && (user.helper?.shopId ?? (await this.shops.idOwnedBy(user.id)));
    return shopId ? { topic: `shop:${shopId}` } : null;
  }

  private join(socket: WebSocket, target: { topic: string; slug?: string }): void {
    let room = this.rooms.get(target.topic);
    if (!room) {
      room = { ...target, sockets: new Set(), dirty: false, sending: false };
      this.rooms.set(target.topic, room);
    }
    room.sockets.add(socket);
    this.roomOf.set(socket, room);
  }

  private touch(room: Room | undefined): void {
    if (!room) return;
    room.dirty = true;
    if (!room.sending) void this.flush(room);
  }

  /** One at a time per room, so an older state never arrives after a newer one. */
  private async flush(room: Room): Promise<void> {
    room.sending = true;
    while (room.dirty && room.sockets.size) {
      room.dirty = false;
      const message = await this.news(room);
      for (const socket of room.sockets) this.send(socket, message);
      await wait(PACE_MS, undefined, { ref: false });
    }
    room.sending = false;
  }

  private async news(room: Room): Promise<Message> {
    if (!room.slug) return { type: 'changed' };
    try {
      return { type: 'catalog', catalog: await this.shops.freshCatalog(room.slug) };
    } catch {
      // Suspended for example: the page asks the API, which gives the reason.
      return { type: 'changed' };
    }
  }

  private send(socket: WebSocket, message: Message): void {
    if (socket.readyState !== OPEN) return;
    if (socket.bufferedAmount > MAX_BUFFERED_BYTES) return socket.terminate();
    socket.send(JSON.stringify(message));
  }

  /** Phones often leave without a goodbye. `alive` lets the page notice the same thing. */
  private checkSockets(): void {
    for (const socket of this.roomOf.keys()) {
      if (this.silent.has(socket)) {
        socket.terminate();
        continue;
      }
      this.silent.add(socket);
      socket.ping();
      this.send(socket, { type: 'alive' });
    }
  }
}

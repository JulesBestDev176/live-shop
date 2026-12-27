import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { WaveSession } from '../payments/wave.client.js';

interface FakeSession extends WaveSession {
  success_url: string;
  error_url: string;
  refunded: boolean;
}

/** Keys starting with this are accepted. Anything else gets the 401 a revoked key would. */
export const FAKE_WAVE_KEY_PREFIX = 'wave_sn_test_';

/**
 * Stand-in for Wave Business, for development and tests only. It follows
 * https://docs.wave.com/checkout closely enough to exercise our side; no money moves.
 */
export class FakeWave {
  readonly sessions = new Map<string, FakeSession>();
  /** Makes every API call fail, to test an outage. */
  down = false;
  private readonly server: Server;

  constructor() {
    this.server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        response.writeHead(500).end(String(error));
      });
    });
  }

  async start(port: number): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(port, resolve));
    const address = this.server.address();
    return typeof address === 'object' && address ? address.port : port;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  pay(id: string): void {
    const session = this.sessions.get(id);
    if (session?.checkout_status !== 'open') throw new Error(`Session ${id} is not open`);
    session.checkout_status = 'complete';
    session.payment_status = 'succeeded';
    session.transaction_id = `T_${randomUUID().slice(0, 8).toUpperCase()}`;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
    const page = /^\/pay\/([^/]+)(\/confirm)?$/.exec(url.pathname);
    if (page) return this.page(page[1]!, !!page[2], request, response);

    const send = (status: number, body?: object) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(body ? JSON.stringify(body) : '');
    };
    if (this.down) return send(503, { code: 'service-unavailable' });
    if (!request.headers.authorization?.startsWith(`Bearer ${FAKE_WAVE_KEY_PREFIX}`)) {
      return send(401, { code: 'no-matching-api-key' });
    }

    if (request.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
      const input = JSON.parse(await read(request)) as Record<string, string>;
      const id = `cos-${randomUUID().slice(0, 18)}`;
      const session: FakeSession = {
        id,
        amount: input.amount!,
        currency: input.currency!,
        client_reference: input.client_reference ?? null,
        checkout_status: 'open',
        payment_status: 'processing',
        transaction_id: null,
        wave_launch_url: `http://${request.headers.host}/pay/${id}`,
        success_url: input.success_url!,
        error_url: input.error_url!,
        refunded: false,
      };
      this.sessions.set(id, session);
      return send(200, session);
    }
    if (url.pathname === '/v1/checkout/sessions/search') return send(200, { result: [] });

    const match = /^\/v1\/checkout\/sessions\/([^/]+)(?:\/(expire|refund))?$/.exec(url.pathname);
    const session = match && this.sessions.get(match[1]!);
    if (!session) return send(404, { code: 'checkout-session-not-found' });
    if (match[2] === 'expire') {
      if (session.checkout_status !== 'open') return send(409);
      session.checkout_status = 'expired';
      session.payment_status = 'cancelled';
      return send(200);
    }
    if (match[2] === 'refund') {
      if (session.payment_status !== 'succeeded')
        return send(400, { code: 'checkout-refund-failed' });
      session.refunded = true;
      return send(200);
    }
    return send(200, session);
  }

  private page(id: string, confirm: boolean, request: IncomingMessage, response: ServerResponse) {
    const session = this.sessions.get(id);
    if (!session) {
      response.writeHead(404).end('Session inconnue');
      return;
    }
    if (confirm && request.method === 'POST') {
      if (session.checkout_status === 'open') this.pay(id);
      const paid = session.payment_status === 'succeeded';
      response.writeHead(303, { Location: paid ? session.success_url : session.error_url }).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html>
<html lang="fr"><meta name="viewport" content="width=device-width"><title>Faux Wave</title>
<body style="font:18px system-ui;max-width:360px;margin:60px auto;padding:0 20px">
<h1>Faux Wave (test)</h1><p>Montant : <strong>${Number(session.amount)} F</strong></p>
<p>État : ${session.checkout_status}</p>
<form method="post" action="/pay/${encodeURIComponent(id)}/confirm">
<button style="font:inherit;padding:14px 24px">Payer sans argent réel</button></form></body></html>`);
  }
}

async function read(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

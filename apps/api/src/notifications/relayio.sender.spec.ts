import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadEnv } from '../config/env.js';
import { RelayioMessageSender } from './relayio.sender.js';

const BASE = {
  WEB_URL: 'https://shop.example',
  DATABASE_URL: 'postgres://x',
  REDIS_URL: 'redis://x',
  APP_SECRET: 'a-long-secret-for-this-test-only-1234',
  S3_ENDPOINT: 'http://x',
  S3_BUCKET: 'x',
  S3_ACCESS_KEY: 'x',
  S3_SECRET_KEY: 'x',
  WAVE_API_URL: 'https://api.wave.com',
};
const RELAYIO = {
  MESSAGE_DRIVER: 'relayio',
  RELAYIO_URL: 'https://relayio.example',
  RELAYIO_API_KEY: 'key',
  RELAYIO_INSTANCE_ID: 'ses_1',
};

describe('Relayio', () => {
  let server: Server;
  let status = 202;
  let request: { url?: string; headers: IncomingMessage['headers']; body: unknown };

  beforeAll(async () => {
    server = createServer((incoming, reply) => {
      let raw = '';
      incoming.on('data', (part) => (raw += part));
      incoming.on('end', () => {
        request = { url: incoming.url, headers: incoming.headers, body: JSON.parse(raw) };
        reply.writeHead(status).end('{}');
      });
    });
    await new Promise<void>((done) => server.listen(0, done));
  });
  afterAll(() => server.close());

  const sender = () => {
    const url = `http://localhost:${(server.address() as AddressInfo).port}/`;
    return new RelayioMessageSender(loadEnv({ ...BASE, ...RELAYIO, RELAYIO_URL: url }));
  };

  it('sends the text from the configured WhatsApp number', async () => {
    status = 202;
    await sender().send('+221770000000', 'Votre code');
    expect(request).toMatchObject({
      url: '/v1/messages/text',
      headers: { 'x-api-key': 'key', 'x-instance-id': 'ses_1' },
      body: { to: '+221770000000', text: 'Votre code', linkPreview: false },
    });
    expect(request.headers['idempotency-key']).toBeTruthy();
  });

  it('says so when the message is refused', async () => {
    status = 401;
    await expect(sender().send('+221770000000', 'x')).rejects.toMatchObject({ status: 503 });
  });

  it('is required in production, with its key', () => {
    const production = { ...BASE, NODE_ENV: 'production' };
    expect(() => loadEnv(production)).toThrow('MESSAGE_DRIVER=log');
    expect(() => loadEnv({ ...production, ...RELAYIO, RELAYIO_API_KEY: '' })).toThrow(
      'RELAYIO_API_KEY',
    );
    expect(loadEnv({ ...production, ...RELAYIO }).production).toBe(true);
  });
});

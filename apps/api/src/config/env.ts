/** Configuration read once at startup. A missing or unsafe value stops the app. */
export interface Env {
  production: boolean;
  port: number;
  webUrl: string;
  databaseUrl: string;
  redisUrl: string;
  appSecret: string;
  adminPhones: string[];
  trustProxy: number;
  s3: { endpoint: string; region: string; bucket: string; accessKey: string; secretKey: string };
  waveApiUrl: string;
  messageDriver: 'log' | 'relayio';
  /** Empty with the `log` driver. */
  relayio: { url: string; apiKey: string; instanceId: string };
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const missing: string[] = [];
  const read = (name: string): string => {
    const value = source[name];
    if (!value) missing.push(name);
    return value ?? '';
  };

  const messageDriver = source.MESSAGE_DRIVER || 'log';
  if (messageDriver !== 'log' && messageDriver !== 'relayio') {
    throw new Error(`Unknown MESSAGE_DRIVER: ${messageDriver}`);
  }
  const forRelayio = (name: string) => (messageDriver === 'relayio' ? read(name) : '');

  const env: Env = {
    production: source.NODE_ENV === 'production',
    port: Number(source.PORT ?? 3000),
    webUrl: read('WEB_URL').replace(/\/$/, ''),
    databaseUrl: read('DATABASE_URL'),
    redisUrl: read('REDIS_URL'),
    appSecret: read('APP_SECRET'),
    adminPhones: (source.ADMIN_PHONES ?? '')
      .split(',')
      .map((phone) => phone.trim())
      .filter(Boolean),
    trustProxy: Number(source.TRUST_PROXY ?? 0),
    s3: {
      endpoint: read('S3_ENDPOINT'),
      region: source.S3_REGION ?? 'us-east-1',
      bucket: read('S3_BUCKET'),
      accessKey: read('S3_ACCESS_KEY'),
      secretKey: read('S3_SECRET_KEY'),
    },
    waveApiUrl: read('WAVE_API_URL').replace(/\/$/, ''),
    messageDriver,
    relayio: {
      url: forRelayio('RELAYIO_URL').replace(/\/$/, ''),
      apiKey: forRelayio('RELAYIO_API_KEY'),
      instanceId: forRelayio('RELAYIO_INSTANCE_ID'),
    },
  };

  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  if (env.appSecret.length < 32) throw new Error('APP_SECRET must be at least 32 characters');
  if (env.production) {
    if (!env.webUrl.startsWith('https://')) throw new Error('WEB_URL must use https in production');
    if (!env.waveApiUrl.startsWith('https://')) throw new Error('WAVE_API_URL must use https');
    if (env.appSecret.startsWith('changez-moi')) throw new Error('APP_SECRET is the example value');
    // Login codes would only be written to the logs, so nobody could sign in safely.
    if (env.messageDriver === 'log') {
      throw new Error('MESSAGE_DRIVER=log is not allowed in production: use relayio');
    }
    if (!env.relayio.url.startsWith('https://')) throw new Error('RELAYIO_URL must use https');
  }
  return env;
}

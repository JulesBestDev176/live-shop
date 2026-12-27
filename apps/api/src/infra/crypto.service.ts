import { Inject, Injectable } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { ENV, type Env } from '../config/config.module.js';

export type LinkKind = 'order' | 'tour';

export function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

@Injectable()
export class CryptoService {
  private readonly encryptionKey: Buffer;
  private readonly linkKey: Buffer;

  constructor(@Inject(ENV) env: Env) {
    const derive = (purpose: string) =>
      Buffer.from(hkdfSync('sha256', env.appSecret, 'boutique-live', purpose, 32));
    this.encryptionKey = derive('encryption');
    this.linkKey = derive('links');
  }

  /** AES-256-GCM. `context` ties the value to its row: copied elsewhere, it no longer decrypts. */
  encrypt(plain: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    cipher.setAAD(Buffer.from(context));
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
  }

  decrypt(encrypted: string, context: string): string {
    const bytes = Buffer.from(encrypted, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
  }

  /** Private link for people without an account. Signed, so it needs no storage. */
  signLink(kind: LinkKind, id: string): string {
    const raw = Buffer.from(id.replaceAll('-', ''), 'hex');
    return Buffer.concat([raw, this.linkSignature(kind, raw)]).toString('base64url');
  }

  /** Returns the id, or null when the link was not issued by us. */
  readLink(kind: LinkKind, token: string): string | null {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.length !== 32) return null;
    const raw = bytes.subarray(0, 16);
    if (!timingSafeEqual(bytes.subarray(16), this.linkSignature(kind, raw))) return null;
    return raw.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  }

  hash(value: string): string {
    return createHmac('sha256', this.linkKey).update(value).digest('hex');
  }

  private linkSignature(kind: LinkKind, raw: Buffer): Buffer {
    return createHmac('sha256', this.linkKey).update(kind).update(raw).digest().subarray(0, 16);
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../config/config.module.js';

// https://docs.wave.com/checkout

export interface WaveSession {
  id: string;
  amount: string;
  currency: string;
  client_reference: string | null;
  checkout_status: 'open' | 'complete' | 'expired';
  payment_status: 'processing' | 'cancelled' | 'succeeded';
  transaction_id: string | null;
  wave_launch_url: string;
}

/** Wave refused the shop's key: revoked, wrong, or without the needed permission. */
export class WaveKeyRejectedError extends Error {}
/** Wave answered something unexpected, or did not answer. The outcome is unknown. */
export class WaveUnavailableError extends Error {}

const TIMEOUT_MS = 8000;

@Injectable()
export class WaveClient {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async createSession(
    apiKey: string,
    input: { amount: number; reference: string; successUrl: string; errorUrl: string },
  ): Promise<WaveSession> {
    const { body } = await this.request(apiKey, 'POST', '/v1/checkout/sessions', {
      amount: String(input.amount),
      currency: 'XOF',
      client_reference: input.reference,
      success_url: input.successUrl,
      error_url: input.errorUrl,
    });
    return body as WaveSession;
  }

  async getSession(apiKey: string, id: string): Promise<WaveSession> {
    const { body } = await this.request(apiKey, 'GET', `/v1/checkout/sessions/${id}`);
    return body as WaveSession;
  }

  /** 'finished' means it was already paid or expired: read the session to know which. */
  async expireSession(apiKey: string, id: string): Promise<'expired' | 'finished'> {
    const path = `/v1/checkout/sessions/${id}/expire`;
    const { status } = await this.request(apiKey, 'POST', path, undefined, [409]);
    return status === 409 ? 'finished' : 'expired';
  }

  /** Safe to repeat: Wave does not refund twice. */
  async refund(apiKey: string, id: string): Promise<void> {
    await this.request(apiKey, 'POST', `/v1/checkout/sessions/${id}/refund`);
  }

  /** Makes a harmless read to find out whether the key works. */
  async checkKey(apiKey: string): Promise<void> {
    await this.request(
      apiKey,
      'GET',
      '/v1/checkout/sessions/search?client_reference=key-check',
      undefined,
      [404],
    );
  }

  private async request(
    apiKey: string,
    method: 'GET' | 'POST',
    path: string,
    payload?: object,
    accepted: number[] = [],
  ): Promise<{ status: number; body: unknown }> {
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.env.waveApiUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(payload && { 'Content-Type': 'application/json' }),
        },
        body: payload && JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      throw new WaveUnavailableError(`Wave ${method} ${path}: ${String(error)}`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new WaveKeyRejectedError(`Wave ${method} ${path}: ${response.status}`);
    }
    if (!response.ok && !accepted.includes(response.status)) {
      throw new WaveUnavailableError(
        `Wave ${method} ${path}: ${response.status} ${text.slice(0, 200)}`,
      );
    }
    try {
      return { status: response.status, body: text ? JSON.parse(text) : null };
    } catch {
      throw new WaveUnavailableError(`Wave ${method} ${path}: unreadable answer`);
    }
  }
}

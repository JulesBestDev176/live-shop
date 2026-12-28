import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ENV, type Env } from '../config/config.module.js';
import { MessageSender } from './message-sender.js';

const TIMEOUT_MS = 10_000;

/**
 * Sends WhatsApp messages through Relayio. It answers once the message is queued: a WhatsApp
 * number that got disconnected only shows in the Relayio console.
 */
@Injectable()
export class RelayioMessageSender extends MessageSender {
  private readonly logger = new Logger(RelayioMessageSender.name);

  constructor(@Inject(ENV) private readonly env: Env) {
    super();
  }

  /** The number and the text never go to the logs: the text can be a sign-in code. */
  async send(phone: string, text: string): Promise<void> {
    const { url, apiKey, instanceId } = this.env.relayio;
    let problem: string;
    try {
      const reply = await fetch(`${url}/v1/messages/text`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': apiKey,
          'X-Instance-Id': instanceId,
          'Idempotency-Key': randomUUID(),
        },
        body: JSON.stringify({ to: phone, text, linkPreview: false }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (reply.ok) return;
      problem = `HTTP ${reply.status}`;
    } catch (error) {
      problem = error instanceof Error ? error.name : 'unknown error';
    }
    this.logger.error(`Relayio did not take a message: ${problem}`);
    throw new ServiceUnavailableException({
      code: 'MESSAGE_NOT_SENT',
      message: 'WhatsApp ne répond pas pour le moment. Réessayez dans quelques minutes.',
    });
  }
}

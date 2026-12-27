import { Injectable, Logger } from '@nestjs/common';

/** Sends a text to a phone. Add an SMS or WhatsApp driver by extending this class. */
export abstract class MessageSender {
  abstract send(phone: string, text: string): Promise<void>;
}

/** Development only: `loadEnv` refuses it in production. */
@Injectable()
export class LogMessageSender extends MessageSender {
  private readonly logger = new Logger('Message');

  async send(phone: string, text: string): Promise<void> {
    this.logger.log(`${phone}: ${text}`);
  }
}

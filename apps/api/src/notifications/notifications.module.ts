import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/config.module.js';
import { LogMessageSender, MessageSender } from './message-sender.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { RelayioMessageSender } from './relayio.sender.js';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    {
      provide: MessageSender,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.messageDriver === 'relayio' ? new RelayioMessageSender(env) : new LogMessageSender(),
    },
  ],
  exports: [NotificationsService, MessageSender],
})
export class NotificationsModule {}

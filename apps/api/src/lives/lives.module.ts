import { Module } from '@nestjs/common';
import { LivesController } from './lives.controller.js';
import { LivesService } from './lives.service.js';

@Module({ controllers: [LivesController], providers: [LivesService] })
export class LivesModule {}

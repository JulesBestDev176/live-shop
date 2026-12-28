import { Module } from '@nestjs/common';
import { DatabaseChanges } from './database-changes.js';
import { RealtimeGateway } from './realtime.gateway.js';

@Module({ providers: [DatabaseChanges, RealtimeGateway] })
export class RealtimeModule {}

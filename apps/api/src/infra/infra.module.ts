import { Global, Module } from '@nestjs/common';
import { CryptoService } from './crypto.service.js';
import { RedisService } from './redis.service.js';
import { StorageService } from './storage.service.js';

@Global()
@Module({
  providers: [CryptoService, RedisService, StorageService],
  exports: [CryptoService, RedisService, StorageService],
})
export class InfraModule {}

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { ENV, type Env } from './config/config.module.js';
import { StorageService } from './infra/storage.service.js';
import { setupApp } from './setup-app.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
setupApp(app);
await app.get(StorageService).ensureBucket();
await app.listen(app.get<Env>(ENV).port);

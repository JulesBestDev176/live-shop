import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import type { ValidationError } from 'class-validator';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { ENV, type Env } from './config/config.module.js';

function firstMessage(errors: ValidationError[]): string {
  for (const error of errors) {
    const own = Object.values(error.constraints ?? {})[0];
    if (own) return own;
    const nested = firstMessage(error.children ?? []);
    if (nested) return nested;
  }
  return '';
}

/** Shared by the server and the tests, so tests run the same rules as production. */
export function setupApp(app: NestExpressApplication): void {
  const env = app.get<Env>(ENV);
  app.set('trust proxy', env.trustProxy);
  app.setGlobalPrefix('api');
  app.useWebSocketAdapter(new WsAdapter(app));
  app.use(helmet());
  app.use(cookieParser());
  // Together with the SameSite cookie, stops other sites from acting for a signed-in person.
  app.use((request: Request, response: Response, next: NextFunction) => {
    const { origin } = request.headers;
    const reads = request.method === 'GET' || request.method === 'HEAD';
    if (!reads && origin && origin !== env.webUrl) {
      response.status(403).json({ code: 'BAD_ORIGIN', message: 'Requête refusée.' });
      return;
    }
    next();
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new BadRequestException({
          code: 'INVALID',
          message: firstMessage(errors) || 'Vérifiez les informations saisies.',
        }),
    }),
  );
  app.enableShutdownHooks();
}

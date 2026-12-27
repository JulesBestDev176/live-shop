import { Controller, Get, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { notFound } from '../infra/errors.js';
import { StorageService } from '../infra/storage.service.js';
import { MEDIA_KEY } from './media.service.js';

@Controller('media')
export class MediaController {
  constructor(private readonly storage: StorageService) {}

  /** A key never changes content, so browsers and a CDN can keep it forever. */
  @Get(':shopId/:file')
  async read(
    @Param('shopId') shopId: string,
    @Param('file') file: string,
    @Res() response: Response,
  ): Promise<void> {
    const key = `${shopId}/${file}`;
    const stream = MEDIA_KEY.test(key) ? await this.storage.get(key) : null;
    if (!stream) throw notFound('Image introuvable.');
    response.setHeader('Content-Type', 'image/webp');
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // The browser leaving mid-download is not an error worth logging.
    await pipeline(stream, response).catch(() => response.destroy());
  }
}

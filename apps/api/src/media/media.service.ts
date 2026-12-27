import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { badRequest } from '../infra/errors.js';
import { StorageService } from '../infra/storage.service.js';

export const MEDIA_KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

@Injectable()
export class MediaService {
  constructor(private readonly storage: StorageService) {}

  /** Re-encodes the picture: smaller for 4G, and without the hidden data (GPS) phones add. */
  async saveImage(shopId: string, file: Buffer | undefined, size: number): Promise<string> {
    if (!file?.length) throw badRequest('NO_FILE', 'Choisissez une image.');
    let image: Buffer;
    try {
      image = await sharp(file, { limitInputPixels: 50_000_000 })
        .rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
    } catch {
      throw badRequest(
        'BAD_IMAGE',
        'Cette image ne peut pas être lue. Essayez une photo JPG ou PNG.',
      );
    }
    const key = `${shopId}/${randomUUID()}.webp`;
    await this.storage.put(key, image, 'image/webp');
    return key;
  }
}

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

// `code` is for the interface, `message` is shown to people and written in French.
type Details = Record<string, unknown>;

export const badRequest = (code: string, message: string, details: Details = {}) =>
  new BadRequestException({ code, message, ...details });
export const conflict = (code: string, message: string, details: Details = {}) =>
  new ConflictException({ code, message, ...details });
export const forbidden = (code: string, message: string) =>
  new ForbiddenException({ code, message });
export const notFound = (message: string) => new NotFoundException({ code: 'NOT_FOUND', message });

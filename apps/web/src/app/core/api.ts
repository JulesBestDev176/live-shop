import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** An error whose message can be shown as it is. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function toApiError(error: unknown): ApiError {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as { code?: string; message?: string } | null;
    if (body?.code && body.message) {
      return new ApiError(error.status, body.code, body.message, body as Record<string, unknown>);
    }
    if (error.status === 413) {
      return new ApiError(413, 'TOO_LARGE', 'Cette photo est trop lourde (10 Mo au plus).');
    }
    if (error.status === 0) {
      return new ApiError(0, 'OFFLINE', 'Pas de connexion. Vérifiez votre réseau et réessayez.');
    }
  }
  return new ApiError(500, 'UNKNOWN', 'Un problème est survenu. Réessayez dans un instant.');
}

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  get<T>(path: string): Promise<T> {
    return this.send<T>('GET', path);
  }
  post<T = void>(path: string, body: object = {}): Promise<T> {
    return this.send<T>('POST', path, body);
  }
  put<T = void>(path: string, body: object): Promise<T> {
    return this.send<T>('PUT', path, body);
  }
  patch<T>(path: string, body: object): Promise<T> {
    return this.send<T>('PATCH', path, body);
  }
  delete<T = void>(path: string): Promise<T> {
    return this.send<T>('DELETE', path);
  }
  upload<T>(path: string, file: File): Promise<T> {
    const form = new FormData();
    form.append('file', file);
    return this.send<T>('POST', path, form);
  }

  private async send<T>(method: string, path: string, body?: object): Promise<T> {
    try {
      return await firstValueFrom(this.http.request<T>(method, `/api${path}`, { body }));
    } catch (error) {
      throw toApiError(error);
    }
  }
}

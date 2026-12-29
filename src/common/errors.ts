import { HttpException } from '@nestjs/common';

/** An error in the documented shape: { error: { code, message, fields? } }. */
export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message, status);
  }
}

export const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found.');
export const unauthenticated = () =>
  new ApiError(401, 'UNAUTHENTICATED', 'Please sign in.');
export const forbidden = (message = 'You are not allowed to do that.') =>
  new ApiError(403, 'FORBIDDEN', message);
export const conflict = (code: string, message: string) =>
  new ApiError(409, code, message);
export const invalid = (fields: Record<string, string>) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Check the highlighted fields.', fields);

import { ERROR_CODES } from '@sms/shared';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static notFound(message = 'Resource not found') {
    return new ApiError(404, ERROR_CODES.NOT_FOUND, message);
  }
  static unavailable(message = 'Service unavailable') {
    return new ApiError(503, ERROR_CODES.SERVICE_UNAVAILABLE, message);
  }
}

// Errors that the application EXPECTS (operational errors): a wrong password, a missing document,
// a full rate limit. The service layer throws them with no knowledge of HTTP.
// The error handler changes them into an HTTP response.
//
// Any other error (TypeError, a Prisma error, a bug) is a PROGRAMMING error.
// The client gets only "An unexpected error occurred". The full stack goes to the log.

export type ErrorDetail = { field: string; message: string };

export class AppError extends Error {
  public readonly isOperational = true;

  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = new.target.name;
    Error.captureStackTrace?.(this, new.target);
  }
}

export class ValidationError extends AppError {
  constructor(message = "Request validation failed", details?: ErrorDetail[]) {
    super(message, 400, "VALIDATION_ERROR", details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required", code = "UNAUTHORIZED") {
    super(message, 401, code);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Access denied") {
    super(message, 403, "FORBIDDEN");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(message, 404, "NOT_FOUND");
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code = "CONFLICT") {
    super(message, 409, code);
  }
}

/** 422: correct JSON, but it breaks a business rule (for example, a document that does not exist). */
export class UnprocessableError extends AppError {
  constructor(message: string, details?: ErrorDetail[]) {
    super(message, 422, "UNPROCESSABLE_ENTITY", details);
  }
}

/** 429: the client sent too many requests. The middleware sets the Retry-After header. */
export class TooManyRequestsError extends AppError {
  constructor(
    message = "Too many requests",
    public readonly retryAfterSeconds?: number,
  ) {
    super(message, 429, "RATE_LIMITED");
  }
}

/** 503: a dependency (Redis, an external API) is not available now. The client can try again later. */
export class ServiceUnavailableError extends AppError {
  constructor(message = "Service temporarily unavailable", code = "SERVICE_UNAVAILABLE") {
    super(message, 503, code);
  }
}

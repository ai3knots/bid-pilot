export type ErrorCode =
  | "VALIDATION_FAILED"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "PRECONDITION_FAILED"
  | "PAYLOAD_TOO_LARGE"
  | "SERVICE_UNAVAILABLE"
  | "INTERNAL";

/**
 * An error the application expects and can describe to the caller. `details` must be safe to send to a client:
 * never put tokens, SQL, stack traces or upstream response bodies in it.
 */
export class AppError extends Error {
  readonly isOperational: boolean;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly httpStatus: number,
    readonly details?: unknown,
    options?: ErrorOptions & { isOperational?: boolean },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.isOperational = options?.isOperational ?? true;
  }
}

export class ValidationError extends AppError {
  constructor(details: unknown, message = "Request validation failed") {
    super("VALIDATION_FAILED", message, 400, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super("NOT_FOUND", message, 404);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Resource conflict", details?: unknown) {
    super("CONFLICT", message, 409, details);
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = "Authentication required") {
    super("UNAUTHENTICATED", message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Not allowed") {
    super("FORBIDDEN", message, 403);
  }
}

export class RateLimitedError extends AppError {
  constructor(message = "Too many requests", readonly retryAfterSeconds?: number) {
    super("RATE_LIMITED", message, 429);
  }
}

export class PreconditionFailedError extends AppError {
  constructor(message: string, details?: unknown) {
    super("PRECONDITION_FAILED", message, 412, details);
  }
}

export class UpstreamError extends AppError {
  constructor(message = "Upstream service error", details?: unknown, options?: ErrorOptions) {
    super("UPSTREAM_ERROR", message, 502, details, options);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "Service unavailable") {
    super("SERVICE_UNAVAILABLE", message, 503);
  }
}

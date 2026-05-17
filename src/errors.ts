export class SubstackMcpError extends Error {
  public readonly code: string;
  public readonly status?: number;
  public readonly endpoint?: string;
  public readonly details?: unknown;

  constructor(message: string, options: { code: string; status?: number; endpoint?: string; details?: unknown }) {
    super(message);
    this.name = "SubstackMcpError";
    this.code = options.code;
    this.status = options.status;
    this.endpoint = options.endpoint;
    this.details = options.details;
  }
}

export class SessionExpiredError extends SubstackMcpError {
  constructor(endpoint: string, status: number, details?: unknown) {
    super(
      "La sesión de Substack parece haber expirado o no tiene permisos suficientes. Renueva la cookie substack.sid/connect.sid.",
      { code: "SESSION_EXPIRED_OR_FORBIDDEN", status, endpoint, details },
    );
    this.name = "SessionExpiredError";
  }
}

export function toSafeErrorPayload(error: unknown): Record<string, unknown> {
  if (error instanceof SubstackMcpError) {
    return {
      ok: false,
      error: {
        name: error.name,
        code: error.code,
        message: error.message,
        status: error.status,
        endpoint: error.endpoint,
        details: error.details,
      },
    };
  }

  if (error instanceof Error) {
    return {
      ok: false,
      error: {
        name: error.name,
        code: "UNEXPECTED_ERROR",
        message: error.message,
      },
    };
  }

  return {
    ok: false,
    error: {
      code: "UNKNOWN_THROWN_VALUE",
      message: String(error),
    },
  };
}

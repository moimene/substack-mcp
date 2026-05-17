import { buildCookieHeader, type SubstackConfig } from "./config.js";
import { SessionExpiredError, SubstackMcpError } from "./errors.js";
import { RateLimiter } from "./rateLimiter.js";

export interface RequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  referer?: string;
}

export class SubstackHttpClient {
  private readonly rateLimiter: RateLimiter;

  constructor(private readonly config: SubstackConfig) {
    this.rateLimiter = new RateLimiter(config.minRequestIntervalMs);
  }

  async getJson<T = unknown>(url: string | URL, options: Omit<RequestOptions, "method" | "body"> = {}): Promise<T> {
    return this.requestJson<T>(url, { ...options, method: "GET" });
  }

  async requestJson<T = unknown>(url: string | URL, options: RequestOptions = {}): Promise<T> {
    return this.rateLimiter.schedule(async () => {
      const endpoint = String(url);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);

      try {
        const response = await fetch(endpoint, {
          method: options.method ?? "GET",
          body: options.body,
          signal: controller.signal,
          headers: {
            Accept: "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.9,es;q=0.8",
            "Cache-Control": "no-cache",
            Cookie: buildCookieHeader(this.config),
            "User-Agent": this.config.userAgent,
            ...(options.referer ? { Referer: options.referer } : {}),
            ...options.headers,
          },
        });

        const contentType = response.headers.get("content-type") ?? "";
        const rawBody = await response.text();
        const parsedBody = this.parseBody(rawBody, contentType);

        if (response.status === 401 || response.status === 403) {
          throw new SessionExpiredError(endpoint, response.status, this.safeBodySnippet(parsedBody));
        }

        if (!response.ok) {
          throw new SubstackMcpError(`Substack respondió con HTTP ${response.status}.`, {
            code: "SUBSTACK_HTTP_ERROR",
            status: response.status,
            endpoint,
            details: this.safeBodySnippet(parsedBody),
          });
        }

        return parsedBody as T;
      } catch (error) {
        if (error instanceof SubstackMcpError) throw error;
        if (error instanceof DOMException && error.name === "AbortError") {
          throw new SubstackMcpError("La petición a Substack agotó el tiempo de espera.", {
            code: "SUBSTACK_TIMEOUT",
            endpoint,
          });
        }
        throw new SubstackMcpError("Error de red al contactar con Substack.", {
          code: "SUBSTACK_NETWORK_ERROR",
          endpoint,
          details: error instanceof Error ? error.message : String(error),
        });
      } finally {
        clearTimeout(timeout);
      }
    });
  }

  private parseBody(rawBody: string, contentType: string): unknown {
    if (!rawBody) return null;
    if (contentType.includes("application/json") || /^[\s\r\n]*[\[{]/.test(rawBody)) {
      try {
        return JSON.parse(rawBody);
      } catch {
        return rawBody;
      }
    }
    return rawBody;
  }

  private safeBodySnippet(body: unknown): unknown {
    if (typeof body === "string") return body.slice(0, 500);
    return body;
  }
}

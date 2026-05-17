import { SubstackMcpError } from "./errors.js";

export interface SubstackConfig {
  substackSid: string;
  connectSid: string;
  userAgent: string;
  minRequestIntervalMs: number;
  requestTimeoutMs: number;
}

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) SubstackMCP/0.1.0 Chrome/122 Safari/537.36";

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => typeof value === "string" && value.trim().length > 0)?.trim();
}

function parsePositiveInteger(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SubstackConfig {
  const sharedToken = firstNonEmpty(env.SUBSTACK_SESSION_TOKEN, env.SUBSTACK_COOKIE, env.SUBSTACK_SID);
  const substackSid = firstNonEmpty(env.SUBSTACK_SID, sharedToken);
  const connectSid = firstNonEmpty(env.CONNECT_SID, sharedToken, substackSid);

  if (!substackSid || !connectSid) {
    throw new SubstackMcpError(
      "Falta la cookie de sesión. Define SUBSTACK_SESSION_TOKEN o, alternativamente, SUBSTACK_SID y CONNECT_SID.",
      { code: "MISSING_SESSION_COOKIE" },
    );
  }

  return {
    substackSid,
    connectSid,
    userAgent: firstNonEmpty(env.SUBSTACK_USER_AGENT) ?? DEFAULT_USER_AGENT,
    minRequestIntervalMs: parsePositiveInteger(env.SUBSTACK_MIN_REQUEST_INTERVAL_MS, 500),
    requestTimeoutMs: parsePositiveInteger(env.SUBSTACK_REQUEST_TIMEOUT_MS, 30_000),
  };
}

export function buildCookieHeader(config: Pick<SubstackConfig, "substackSid" | "connectSid">): string {
  return [`connect.sid=${config.connectSid}`, `substack.sid=${config.substackSid}`].join("; ");
}

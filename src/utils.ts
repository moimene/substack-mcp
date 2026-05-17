import { SubstackMcpError } from "./errors.js";

export interface PublicationRef {
  origin: string;
  hostname: string;
  baseUrl: string;
}

export function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export function normalizePublicationUrl(publicationUrl: string): PublicationRef {
  const raw = publicationUrl.trim();
  if (!raw) {
    throw new SubstackMcpError("publication_url no puede estar vacío.", { code: "INVALID_PUBLICATION_URL" });
  }

  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    throw new SubstackMcpError(`URL de publicación inválida: ${publicationUrl}`, { code: "INVALID_PUBLICATION_URL" });
  }

  return {
    origin: url.origin,
    hostname: url.hostname,
    baseUrl: url.origin,
  };
}

export function extractSlugFromSlugOrUrl(slugOrUrl: string): { slug: string; publicationUrl?: string; postUrl?: string } {
  const raw = slugOrUrl.trim();
  if (!raw) {
    throw new SubstackMcpError("slug o URL de post no puede estar vacío.", { code: "INVALID_POST_REFERENCE" });
  }

  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    const pathParts = url.pathname.split("/").filter(Boolean);
    const slug = pathParts[pathParts.length - 1];
    if (!slug) {
      throw new SubstackMcpError(`No se pudo extraer el slug de ${raw}`, { code: "INVALID_POST_URL" });
    }
    return { slug, publicationUrl: url.origin, postUrl: url.toString() };
  }

  return { slug: raw.replace(/^\/+|\/+$/g, "") };
}

export function appendQueryParams(url: URL, params: Record<string, string | number | boolean | undefined>): URL {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    url.searchParams.set(key, String(value));
  }
  return url;
}

export function pickString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

export function stripHtml(html: string | undefined | null): string | undefined {
  if (!html) return undefined;
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

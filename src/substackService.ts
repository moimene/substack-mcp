import { type SubstackHttpClient } from "./httpClient.js";
import { SubstackMcpError } from "./errors.js";
import {
  appendQueryParams,
  clampInteger,
  extractSlugFromSlugOrUrl,
  normalizePublicationUrl,
  pickString,
  stripHtml,
} from "./utils.js";

export type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function getNestedObject(obj: JsonObject | undefined, key: string): JsonObject | undefined {
  return asObject(obj?.[key]);
}

function getString(obj: JsonObject | undefined, key: string): string | undefined {
  const value = obj?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function getNumber(obj: JsonObject | undefined, key: string): number | undefined {
  const value = obj?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function normalizePost(post: unknown): JsonObject {
  const p = asObject(post) ?? {};
  const publication = getNestedObject(p, "publication");
  const byline = asObject(asArray(p.publishedBylines)[0]);

  return {
    id: p.id,
    title: pickString(p.title, p.social_title) ?? "Untitled",
    subtitle: pickString(p.subtitle, p.description),
    slug: p.slug,
    url: pickString(p.canonical_url, p.url),
    date: pickString(p.post_date, p.audience_updated_at, p.created_at),
    author: pickString(byline?.name, getNestedObject(p, "publishedByline")?.name),
    audience: p.audience,
    type: p.type,
    wordcount: p.wordcount,
    reactions: p.reaction_count,
    comments: p.comment_count,
    publication: publication
      ? {
          id: publication.id,
          name: publication.name,
          subdomain: publication.subdomain,
          custom_domain: publication.custom_domain,
          base_url: pickString(publication.base_url, publication.hero_url),
        }
      : undefined,
    has_body_html: typeof p.body_html === "string" && p.body_html.length > 0,
    has_truncated_body_text: typeof p.truncated_body_text === "string" && p.truncated_body_text.length > 0,
    has_video: Boolean(p.videoUpload || p.video_upload_id || p.mux_asset_id || p.mux_playback_id),
  };
}

function extractPosts(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  const obj = asObject(data);
  return asArray(obj?.posts ?? obj?.items ?? obj?.results ?? obj?.data);
}

function classifyContentStatus(post: JsonObject): JsonObject {
  const bodyHtml = getString(post, "body_html");
  const bodyText = stripHtml(bodyHtml);
  const truncatedText = getString(post, "truncated_body_text");
  const audience = getString(post, "audience");
  const postPreviewLimit = post.post_preview_limit;
  const wordcount = getNumber(post, "wordcount");
  const bodyWordEstimate = bodyText ? bodyText.split(/\s+/).filter(Boolean).length : 0;

  const paywalledAudience = audience === "only_paid" || audience === "founding" || audience === "paid";
  const explicitPreview = Boolean(truncatedText) || postPreviewLimit !== undefined || /subscribe to keep reading|paid subscribers|upgrade to paid/i.test(bodyText ?? "");
  const suspiciouslyShort = typeof wordcount === "number" && wordcount > 0 && bodyWordEstimate > 0 && bodyWordEstimate < Math.max(80, wordcount * 0.35);

  const isTruncated = explicitPreview || suspiciouslyShort;
  let status: "likely_full" | "likely_truncated" | "no_body" | "unknown" = "unknown";
  if (!bodyHtml && !bodyText) status = "no_body";
  else if (isTruncated) status = "likely_truncated";
  else status = "likely_full";

  return {
    status,
    is_paywalled_audience: paywalledAudience,
    is_truncated: isTruncated,
    body_text_word_estimate: bodyWordEstimate,
    declared_wordcount: wordcount,
    has_body_html: Boolean(bodyHtml),
    has_truncated_body_text: Boolean(truncatedText),
    post_preview_limit: postPreviewLimit,
  };
}

function normalizeComment(comment: unknown): JsonObject {
  const c = asObject(comment) ?? {};
  const user = getNestedObject(c, "user") ?? getNestedObject(c, "author");
  return {
    id: c.id,
    parent_id: c.parent_id ?? c.parentCommentId,
    body: pickString(c.body, c.text, c.comment_body),
    body_text: stripHtml(pickString(c.body, c.text, c.comment_body)),
    created_at: pickString(c.created_at, c.date, c.published_at),
    user: user
      ? {
          id: user.id,
          name: pickString(user.name, user.display_name),
          handle: pickString(user.handle, user.username),
        }
      : undefined,
    reactions: c.reaction_count ?? c.reactions,
    replies: asArray(c.replies ?? c.children).map(normalizeComment),
  };
}

function findKeysDeep(value: unknown, keyPattern: RegExp, path = "$", out: JsonObject[] = []): JsonObject[] {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    value.forEach((item, index) => findKeysDeep(item, keyPattern, `${path}[${index}]`, out));
    return out;
  }

  for (const [key, child] of Object.entries(value as JsonObject)) {
    const childPath = `${path}.${key}`;
    if (keyPattern.test(key)) out.push({ path: childPath, key, value: child });
    findKeysDeep(child, keyPattern, childPath, out);
  }
  return out;
}

export class SubstackService {
  constructor(private readonly client: SubstackHttpClient) {}

  async listSubscriptions(limit = 100): Promise<JsonObject> {
    const requestedLimit = clampInteger(limit, 100, 1, 500);
    const candidates = [
      new URL("https://substack.com/api/v1/reader/subscriptions"),
      new URL("https://substack.com/api/v1/subscriptions"),
      new URL("https://substack.com/api/v1/user/subscriptions"),
    ];

    const errors: JsonObject[] = [];
    for (const url of candidates) {
      appendQueryParams(url, { limit: requestedLimit });
      try {
        const data = await this.client.getJson<unknown>(url);
        const rows = extractPosts(data).length > 0 ? extractPosts(data) : asArray(asObject(data)?.subscriptions ?? asObject(data)?.publications ?? data);
        if (Array.isArray(rows) && rows.length > 0) {
          return {
            ok: true,
            source: "subscriptions_endpoint",
            endpoint: url.toString(),
            count: rows.length,
            subscriptions: rows.slice(0, requestedLimit).map((row) => {
              const r = asObject(row) ?? {};
              const publication = getNestedObject(r, "publication") ?? r;
              return {
                id: publication.id ?? r.publication_id,
                name: pickString(publication.name, r.publication_name, r.name),
                subdomain: publication.subdomain,
                domain: pickString(publication.custom_domain, publication.domain, r.domain),
                url: pickString(publication.base_url, publication.url, publication.canonical_url, r.url) ??
                  (typeof publication.subdomain === "string" ? `https://${publication.subdomain}.substack.com` : undefined),
                raw: r,
              };
            }),
          };
        }
        return { ok: true, source: "subscriptions_endpoint", endpoint: url.toString(), count: 0, subscriptions: [], raw: data };
      } catch (error) {
        errors.push({ endpoint: url.toString(), error: error instanceof Error ? error.message : String(error) });
      }
    }

    const feed = await this.getReaderFeed(Math.min(requestedLimit, 100), 0);
    const seen = new Map<string, JsonObject>();
    for (const post of asArray(feed.posts)) {
      const p = asObject(post);
      const publication = asObject(p?.publication);
      const key = pickString(publication?.id, publication?.subdomain, publication?.name, p?.publication_subdomain, p?.publication) ?? JSON.stringify(publication ?? {});
      if (!seen.has(key)) {
        seen.set(key, {
          id: publication?.id,
          name: pickString(publication?.name, p?.publication as string | undefined),
          subdomain: pickString(publication?.subdomain, p?.publication_subdomain as string | undefined),
          url: pickString(publication?.base_url) ?? (typeof publication?.subdomain === "string" ? `https://${publication.subdomain}.substack.com` : undefined),
        });
      }
    }

    return {
      ok: true,
      source: "reader_feed_fallback",
      note: "No se encontró un endpoint de suscripciones estable; la lista se dedujo de publicaciones recientes del feed.",
      attempted_endpoints: errors,
      count: seen.size,
      subscriptions: Array.from(seen.values()),
    };
  }

  async getReaderFeed(limit = 10, offset = 0): Promise<JsonObject> {
    const safeLimit = clampInteger(limit, 10, 1, 50);
    const safeOffset = clampInteger(offset, 0, 0, 10_000);
    const url = appendQueryParams(new URL("https://substack.com/api/v1/reader/posts"), {
      limit: safeLimit,
      offset: safeOffset,
    });
    const data = await this.client.getJson<unknown>(url);
    const posts = extractPosts(data).map(normalizePost);
    return { ok: true, endpoint: url.toString(), limit: safeLimit, offset: safeOffset, count: posts.length, posts, raw_shape: Array.isArray(data) ? "array" : "object" };
  }

  async searchPublicationArchive(publicationUrl: string, query: string, limit = 10): Promise<JsonObject> {
    const publication = normalizePublicationUrl(publicationUrl);
    const safeLimit = clampInteger(limit, 10, 1, 50);
    const url = appendQueryParams(new URL("/api/v1/archive", publication.baseUrl), {
      sort: "new",
      search: query,
      limit: safeLimit,
    });
    const data = await this.client.getJson<unknown>(url, { referer: publication.baseUrl });
    const posts = extractPosts(data).map(normalizePost);
    return { ok: true, publication, endpoint: url.toString(), query, limit: safeLimit, count: posts.length, posts };
  }

  async getPost(input: { publicationUrl?: string; slugOrUrl: string }): Promise<JsonObject> {
    const ref = extractSlugFromSlugOrUrl(input.slugOrUrl);
    const publicationUrl = input.publicationUrl ?? ref.publicationUrl;
    if (!publicationUrl) {
      throw new SubstackMcpError("Para leer por slug debes proporcionar publication_url; con una URL completa no es necesario.", {
        code: "MISSING_PUBLICATION_URL",
      });
    }

    const publication = normalizePublicationUrl(publicationUrl);
    const url = new URL(`/api/v1/posts/${encodeURIComponent(ref.slug)}`, publication.baseUrl);
    const data = await this.client.getJson<JsonObject>(url, { referer: ref.postUrl ?? publication.baseUrl });
    const contentStatus = classifyContentStatus(data);
    return {
      ok: true,
      publication,
      endpoint: url.toString(),
      post: {
        ...normalizePost(data),
        body_html: getString(data, "body_html"),
        body_text: stripHtml(getString(data, "body_html")),
        truncated_body_text: getString(data, "truncated_body_text"),
        content_status: contentStatus,
        video_metadata_summary: this.extractVideoMetadataFromPost(data).summary,
        raw: data,
      },
    };
  }

  async getPostComments(publicationUrl: string, postId: number | string, limit = 50): Promise<JsonObject> {
    const publication = normalizePublicationUrl(publicationUrl);
    const safeLimit = clampInteger(typeof limit === "number" ? limit : Number(limit), 50, 1, 200);
    const url = new URL(`/api/v1/post/${encodeURIComponent(String(postId))}/comments`, publication.baseUrl);
    const data = await this.client.getJson<unknown>(url, { referer: publication.baseUrl });
    const obj = asObject(data);
    const comments = asArray(obj?.comments ?? data).slice(0, safeLimit).map(normalizeComment);
    return { ok: true, publication, endpoint: url.toString(), post_id: postId, limit: safeLimit, count: comments.length, comments, raw: data };
  }

  async getVideoMetadata(input: { publicationUrl?: string; slugOrUrl?: string; postId?: number | string }): Promise<JsonObject> {
    let post: JsonObject | undefined;
    let endpoint: string | undefined;
    let publication = input.publicationUrl ? normalizePublicationUrl(input.publicationUrl) : undefined;

    if (input.slugOrUrl) {
      const result = await this.getPost({ publicationUrl: input.publicationUrl, slugOrUrl: input.slugOrUrl });
      post = asObject(asObject(result.post)?.raw);
      endpoint = getString(result, "endpoint");
      publication = asObject(result.publication) as ReturnType<typeof normalizePublicationUrl> | undefined;
    } else if (input.postId && publication) {
      const url = new URL(`/api/v1/posts/${encodeURIComponent(String(input.postId))}`, publication.baseUrl);
      post = await this.client.getJson<JsonObject>(url, { referer: publication.baseUrl });
      endpoint = url.toString();
    } else {
      throw new SubstackMcpError("Debes proporcionar slug_or_url o post_id junto con publication_url.", {
        code: "MISSING_VIDEO_POST_REFERENCE",
      });
    }

    const video = this.extractVideoMetadataFromPost(post ?? {});
    return { ok: true, publication, endpoint, post_id: post?.id, slug: post?.slug, title: post?.title, ...video };
  }

  private extractVideoMetadataFromPost(post: JsonObject): JsonObject {
    const videoUpload = getNestedObject(post, "videoUpload") ?? getNestedObject(post, "video_upload") ?? undefined;
    const muxFields = findKeysDeep(post, /^mux_|mux/i);
    const transcriptFields = findKeysDeep(post, /transcript|caption|subtitle/i);
    const summary = {
      has_video: Boolean(videoUpload || post.video_upload_id || post.mux_asset_id || post.mux_playback_id || muxFields.length > 0),
      video_upload_id: post.video_upload_id ?? videoUpload?.id,
      mux_asset_id: post.mux_asset_id ?? videoUpload?.mux_asset_id,
      mux_playback_id: post.mux_playback_id ?? videoUpload?.mux_playback_id,
      duration: post.video_duration ?? videoUpload?.duration ?? videoUpload?.duration_seconds,
      width: videoUpload?.width,
      height: videoUpload?.height,
      status: videoUpload?.status ?? videoUpload?.state,
    };

    return {
      summary,
      videoUpload,
      mux_fields: muxFields,
      transcripts: transcriptFields,
    };
  }
}

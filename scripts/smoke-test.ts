import { loadConfigFromEnv } from "../src/config.js";
import { toSafeErrorPayload } from "../src/errors.js";
import { SubstackHttpClient } from "../src/httpClient.js";
import { SubstackService, type JsonObject } from "../src/substackService.js";

function objectValue(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : undefined;
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function originFromUrl(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

async function run(): Promise<void> {
  const config = loadConfigFromEnv();
  const service = new SubstackService(new SubstackHttpClient(config));
  const tests: Record<string, unknown> = {};
  const report: Record<string, unknown> = {
    started_at: new Date().toISOString(),
    tests,
  };

  let archivePost: JsonObject | undefined;

  try {
    const feed = await service.getReaderFeed(2, 0);
    const firstFeedPost = objectValue(arrayValue(feed.posts)[0]);
    tests.get_reader_feed = {
      ok: feed.ok,
      count: feed.count,
      endpoint: feed.endpoint,
      first_post_has_url: typeof firstFeedPost?.url === "string",
      first_post_has_id: firstFeedPost?.id !== undefined,
    };
  } catch (error) {
    tests.get_reader_feed = toSafeErrorPayload(error);
  }

  try {
    const subscriptions = await service.listSubscriptions(20);
    tests.list_subscriptions = {
      ok: subscriptions.ok,
      source: subscriptions.source,
      count: subscriptions.count,
    };
  } catch (error) {
    tests.list_subscriptions = toSafeErrorPayload(error);
  }

  try {
    const archive = await service.searchPublicationArchive("https://natesnewsletter.substack.com", "AI", 2);
    archivePost = objectValue(arrayValue(archive.posts)[0]);
    tests.search_publication_archive = {
      ok: archive.ok,
      count: archive.count,
      endpoint: archive.endpoint,
      first_post_has_url: typeof archivePost?.url === "string",
      first_post_has_id: archivePost?.id !== undefined,
    };
  } catch (error) {
    tests.search_publication_archive = toSafeErrorPayload(error);
  }

  const postUrl = typeof archivePost?.url === "string" ? archivePost.url : undefined;
  const publicationUrl = originFromUrl(postUrl) ?? "https://natesnewsletter.substack.com";
  const postId = archivePost?.id;

  if (postUrl) {
    try {
      const post = await service.getPost({ slugOrUrl: postUrl });
      const postPayload = objectValue(post.post);
      const contentStatus = objectValue(postPayload?.content_status);
      tests.get_post = {
        ok: post.ok,
        endpoint: post.endpoint,
        content_status: contentStatus?.status,
        is_truncated: contentStatus?.is_truncated,
        has_body_html: contentStatus?.has_body_html,
      };
    } catch (error) {
      tests.get_post = toSafeErrorPayload(error);
    }
  } else {
    tests.get_post = { skipped: true, reason: "El feed no devolvió una URL de post para probar." };
  }

  if (publicationUrl && postId !== undefined) {
    try {
      const comments = await service.getPostComments(publicationUrl, String(postId), 5);
      tests.get_post_comments = {
        ok: comments.ok,
        endpoint: comments.endpoint,
        count: comments.count,
      };
    } catch (error) {
      tests.get_post_comments = toSafeErrorPayload(error);
    }
  } else {
    tests.get_post_comments = { skipped: true, reason: "El feed no devolvió publication_url y post_id para probar." };
  }

  if (postUrl) {
    try {
      const video = await service.getVideoMetadata({ slugOrUrl: postUrl });
      const summary = objectValue(video.summary);
      tests.get_video_metadata = {
        ok: video.ok,
        endpoint: video.endpoint,
        has_video: summary?.has_video,
        mux_playback_id_present: typeof summary?.mux_playback_id === "string",
        transcript_fields_count: arrayValue(video.transcripts).length,
      };
    } catch (error) {
      tests.get_video_metadata = toSafeErrorPayload(error);
    }
  } else {
    tests.get_video_metadata = { skipped: true, reason: "El feed no devolvió una URL de post para probar." };
  }

  console.log(JSON.stringify(report, null, 2));
}

run().catch((error) => {
  console.error(JSON.stringify(toSafeErrorPayload(error), null, 2));
  process.exit(1);
});

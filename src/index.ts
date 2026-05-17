#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { loadConfigFromEnv } from "./config.js";
import { toSafeErrorPayload } from "./errors.js";
import { SubstackHttpClient } from "./httpClient.js";
import { SubstackService } from "./substackService.js";

function jsonContent(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function createServer(): McpServer {
  const server = new McpServer({
    name: "substack-mcp",
    version: "0.1.0",
  });

  const config = loadConfigFromEnv();
  const client = new SubstackHttpClient(config);
  const service = new SubstackService(client);

  server.registerTool(
    "list_subscriptions",
    {
      title: "Listar suscripciones de Substack",
      description:
        "Lista publicaciones suscritas por el usuario autenticado. Si un endpoint interno de suscripciones no está disponible, deduce publicaciones desde el feed reciente.",
      inputSchema: {
        limit: z.number().int().min(1).max(500).default(100).describe("Número máximo de publicaciones a devolver."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ limit }) => {
      try {
        return jsonContent(await service.listSubscriptions(limit));
      } catch (error) {
        return jsonContent(toSafeErrorPayload(error));
      }
    },
  );

  server.registerTool(
    "get_reader_feed",
    {
      title: "Obtener feed de lector",
      description: "Obtiene posts recientes del feed de suscripciones del usuario autenticado mediante /api/v1/reader/posts.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).default(10).describe("Número de posts a devolver."),
        offset: z.number().int().min(0).default(0).describe("Offset de paginación."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ limit, offset }) => {
      try {
        return jsonContent(await service.getReaderFeed(limit, offset));
      } catch (error) {
        return jsonContent(toSafeErrorPayload(error));
      }
    },
  );

  server.registerTool(
    "search_publication_archive",
    {
      title: "Buscar en archivo de publicación",
      description: "Busca posts en el archivo de una publicación usando /api/v1/archive con publication_url, query y limit.",
      inputSchema: {
        publication_url: z.string().min(1).describe("URL de la publicación, por ejemplo https://example.substack.com."),
        query: z.string().min(1).describe("Texto de búsqueda."),
        limit: z.number().int().min(1).max(50).default(10).describe("Número máximo de resultados."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ publication_url, query, limit }) => {
      try {
        return jsonContent(await service.searchPublicationArchive(publication_url, query, limit));
      } catch (error) {
        return jsonContent(toSafeErrorPayload(error));
      }
    },
  );

  server.registerTool(
    "get_post",
    {
      title: "Obtener post completo",
      description:
        "Obtiene un post por slug o URL, devuelve metadata, HTML/texto y una clasificación de contenido completo, truncado, paywalled o inaccesible.",
      inputSchema: {
        publication_url: z
          .string()
          .optional()
          .describe("URL de la publicación. Obligatoria si slug_or_url es solo un slug."),
        slug_or_url: z.string().min(1).describe("Slug del post o URL completa del post."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ publication_url, slug_or_url }) => {
      try {
        return jsonContent(await service.getPost({ publicationUrl: publication_url, slugOrUrl: slug_or_url }));
      } catch (error) {
        return jsonContent(toSafeErrorPayload(error));
      }
    },
  );

  server.registerTool(
    "get_post_comments",
    {
      title: "Obtener comentarios de un post",
      description: "Obtiene comentarios de un post mediante /api/v1/post/{postId}/comments y los normaliza para lectura.",
      inputSchema: {
        publication_url: z.string().min(1).describe("URL de la publicación."),
        post_id: z.union([z.number().int(), z.string().min(1)]).describe("ID numérico del post en Substack."),
        limit: z.number().int().min(1).max(200).default(50).describe("Número máximo de comentarios a devolver."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ publication_url, post_id, limit }) => {
      try {
        return jsonContent(await service.getPostComments(publication_url, post_id, limit));
      } catch (error) {
        return jsonContent(toSafeErrorPayload(error));
      }
    },
  );

  server.registerTool(
    "get_video_metadata",
    {
      title: "Obtener metadata de video",
      description:
        "Extrae metadata de video de un post, incluyendo IDs Mux, duración, estado y campos de transcripción/captions si aparecen en la respuesta de Substack.",
      inputSchema: {
        publication_url: z
          .string()
          .optional()
          .describe("URL de la publicación. Obligatoria cuando se usa post_id o un slug suelto."),
        slug_or_url: z.string().optional().describe("Slug o URL completa del post de video."),
        post_id: z.union([z.number().int(), z.string().min(1)]).optional().describe("ID del post, como alternativa a slug_or_url."),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ publication_url, slug_or_url, post_id }) => {
      try {
        return jsonContent(await service.getVideoMetadata({ publicationUrl: publication_url, slugOrUrl: slug_or_url, postId: post_id }));
      } catch (error) {
        return jsonContent(toSafeErrorPayload(error));
      }
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  const payload = toSafeErrorPayload(error);
  process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exit(1);
});

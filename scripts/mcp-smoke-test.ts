import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function parseFirstJsonText(result: unknown): unknown {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? [];
  const text = content.find((item) => item.type === "text" && typeof item.text === "string")?.text;
  return text ? JSON.parse(text) : undefined;
}

async function run(): Promise<void> {
  const client = new Client({ name: "substack-mcp-smoke-client", version: "0.1.0" });
  const transport = new StdioClientTransport({
    command: "node",
    args: ["dist/src/index.js"],
    env: {
      ...process.env,
      SUBSTACK_SESSION_TOKEN: process.env.SUBSTACK_SESSION_TOKEN ?? "",
    },
  });

  await client.connect(transport);
  try {
    const tools = await client.listTools();
    const toolNames = tools.tools.map((tool) => tool.name).sort();
    const expected = [
      "get_post",
      "get_post_comments",
      "get_reader_feed",
      "get_video_metadata",
      "list_subscriptions",
      "search_publication_archive",
    ];
    const missing = expected.filter((name) => !toolNames.includes(name));
    if (missing.length > 0) {
      throw new Error(`Faltan herramientas MCP: ${missing.join(", ")}`);
    }

    const feedResult = await client.callTool({ name: "get_reader_feed", arguments: { limit: 1, offset: 0 } });
    const feedPayload = parseFirstJsonText(feedResult) as { ok?: boolean; count?: number } | undefined;
    if (!feedPayload?.ok) throw new Error("La herramienta get_reader_feed no devolvió ok=true.");

    console.log(
      JSON.stringify(
        {
          ok: true,
          listed_tool_count: toolNames.length,
          listed_tools: toolNames,
          get_reader_feed: { ok: feedPayload.ok, count: feedPayload.count },
        },
        null,
        2,
      ),
    );
  } finally {
    await transport.close();
  }
}

run().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
  process.exit(1);
});

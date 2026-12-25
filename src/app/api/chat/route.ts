// Genie chat endpoint: streams the agent's reply (text + visible tool calls) to the browser.
import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { getUser, tokenFromRequest } from "@/lib/auth";
import { HttpError, handle } from "@/lib/http";
import { listOrders } from "@/services/orders";
import { LLM_PROVIDER, MAX_STEPS, connectTools, gateTools, genieModel, llmApiKey, systemPrompt } from "@/agent/genie";
import { factsFromTurns, turnsFromUIMessages } from "@/agent/facts";

export const maxDuration = 60;

export const POST = handle(async (req: Request) => {
  const user = await getUser(req);
  if (!user) throw new HttpError(401, "Not signed in");
  if (!llmApiKey()) throw new HttpError(500, `API key for LLM_PROVIDER=${LLM_PROVIDER} is not set`);

  const { messages } = (await req.json()) as { messages: UIMessage[] };
  const recent = messages.slice(-30); // keep the prompt bounded

  // Genie talks to our own MCP server, exactly like an external client would.
  const origin = process.env.APP_URL ?? new URL(req.url).origin;
  const { client, tools } = await connectTools(origin, tokenFromRequest(req)!);
  const facts = factsFromTurns(turnsFromUIMessages(recent));

  const result = streamText({
    model: genieModel(),
    instructions: systemPrompt(user, await listOrders(user, 5)),
    messages: await convertToModelMessages(recent, { ignoreIncompleteToolCalls: true }),
    tools: gateTools(tools, facts),
    stopWhen: stepCountIs(MAX_STEPS),
    temperature: 0.2,
    maxRetries: 5, // backs off and retries on Groq rate limits
    onFinish: async () => { await client.close(); },
    onError: async ({ error }) => { console.error("Genie error:", error); await client.close(); },
  });
  return result.toUIMessageStreamResponse({
    onError: (error) => (error instanceof Error ? error.message : String(error)),
  });
});

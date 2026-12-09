import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { IcpConfig } from "./config";
import { anthropic, VISITOR_NOTE_RULE, visitorNote } from "./reason";

export type BuyingSignal = "high" | "medium" | "low";

export type MessageReading = {
  useCase: string | null; // e.g. "defect detection on a production line"
  buyingSignal: BuyingSignal | null;
  source: "ai" | "none";
  inputTokens: number;
  outputTokens: number;
  ms: number;
};

const SYSTEM_PROMPT = [
  "You read the message a visitor typed into a \"Talk to sales\" form and pull out two facts for the sales team.",
  'Reply with JSON only, no other text: {"use_case": "...", "buying_signal": "high" | "medium" | "low"}',
  'use_case: what they want to do, as a plain phrase of 3 to 10 words, e.g. "defect detection on a production line". Use "unclear" if the message doesn\'t say.',
  "buying_signal:",
  '- high: the message names a specific use case or problem, e.g. "detect defects on our production line" or "count pallets from our warehouse cameras".',
  '- medium: they are exploring or at an early stage, e.g. "exploring vision for our robots, early stage".',
  '- low: no use case, or not a buyer, e.g. a student, a class project, or just curious.',
  VISITOR_NOTE_RULE,
].join("\n");

// The reply must be exactly this shape. The use case lands in Slack and the
// lead's row, so it must be a short single phrase with no links or markup.
const Reply = z
  .object({
    use_case: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((t) => t.split(/\s+/).length <= 12, "too many words")
      .refine((t) => !/[<>{}\n]|https?:|www\./i.test(t), "markup or link"),
    buying_signal: z.enum(["high", "medium", "low"]),
  })
  .strict();

function parseReply(text: string): z.infer<typeof Reply> | null {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return null;
  try {
    const parsed = Reply.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// Reads the visitor's message with Claude Haiku. Never throws and never routes:
// any error, timeout, or odd reply returns no reading, and the rules decide
// the path either way.
export async function readMessage(message: string | undefined, config: IcpConfig["message"]): Promise<MessageReading> {
  const started = Date.now();
  const none = (inputTokens = 0, outputTokens = 0): MessageReading => ({
    useCase: null, buyingSignal: null, source: "none", inputTokens, outputTokens, ms: Date.now() - started,
  });
  if (!message?.trim() || !config?.reader.use_ai || !process.env.ANTHROPIC_API_KEY) return none();

  try {
    const response = await anthropic().messages.create(
      {
        model: config.reader.model,
        max_tokens: config.reader.max_tokens,
        thinking: { type: "disabled" },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: visitorNote(message) }],
      },
      { timeout: config.reader.timeout_ms },
    );
    const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    const { input_tokens, output_tokens } = response.usage;
    const reply = response.stop_reason === "end_turn" ? parseReply(text) : null;
    if (!reply) {
      console.error("[doorman] message reading rejected:", response.stop_reason);
      return none(input_tokens, output_tokens);
    }
    return {
      useCase: reply.use_case.toLowerCase() === "unclear" ? null : reply.use_case,
      buyingSignal: reply.buying_signal,
      source: "ai",
      inputTokens: input_tokens,
      outputTokens: output_tokens,
      ms: Date.now() - started,
    };
  } catch (err) {
    const detail = err instanceof Anthropic.APIError ? `HTTP ${err.status} ${err.name}` : err instanceof Error ? err.name : "unknown";
    console.error("[doorman] message reading failed:", detail);
    return none();
  }
}

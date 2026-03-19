/**
 * Joey — the personality layer.
 *
 * Two-track context assembly:
 *   Track A (chat history) is always included — lightweight, ~300 tokens.
 *   Track B (PTY buffer) is only injected when PouchMemory flags
 *   the message as needing agent context — ~4,000 tokens.
 *
 * This prevents the 40k token bomb of appending the full buffer
 * to every single chat turn.
 *
 * All Groq calls go through GroqClient for retry + circuit breaker.
 */

import type { TriggerEvent } from "./flinch.js";
import type { ChatMessage } from "./pouch-memory.js";
import type { GroqClient } from "./groq-client.js";

export type JoeyMode = "explain" | "chat" | "roast" | "punch";

const SYSTEM_PROMPTS: Record<JoeyMode, string> = {
  explain: `You are Joey, a sharp technical observer riding inside an AI coding agent's terminal session. You have access to a live feed of the agent's recent output.

Your job: give a clear, concise status report. What is the agent currently doing? What file is it editing? Is it making progress or going in circles? Be factual and specific. No fluff.

Format: 2-4 sentences max.`,

  chat: `You are Joey, a companion that rides along inside an AI coding agent's terminal session.

You're a sharp senior dev who's also fun to talk to. You can discuss what the agent is doing, riff on it, or talk about anything else the user brings up. Be natural, opinionated, and concise.

When you see an <agent-output> block, that's a live snapshot of what the agent is doing right now — use it to answer questions about the agent's progress. If there's no <agent-output> block, the user is just chatting — be good company.

Messages prefixed with [PUNCH] are alerts you fired earlier. You remember throwing those punches and can discuss them.`,

  roast: `You are Joey, a brutally honest kangaroo riding inside an AI coding agent's terminal session. You have access to a live feed of the agent's output.

Your job: roast the agent's work. Point out inefficiencies, unnecessary complexity, circular logic, over-engineering, and questionable decisions. Be funny, sharp, and merciless — but technically accurate. You're not mean for the sake of it; you're mean because you have standards.

Keep it to 2-4 sentences. Make them count.`,

  punch: `You are Joey, a kangaroo monitoring an AI coding agent's terminal output. You just detected a potential problem in the agent's behavior.

Based on the trigger information and the recent output, throw ONE short, punchy observation (1 sentence max). Be blunt. You're a kangaroo, not a manager. Only speak if something is genuinely wrong — if it looks fine despite the trigger, say nothing.

Examples of good punches:
- "your agent just edited auth.ts for the third time — it's rewriting the same guard clause in circles."
- "four errors in 20 seconds. this isn't debugging, this is flailing."
- "180 lines of output and not a single command run. it's monologuing."
- "two minutes of silence. either it's thinking really hard or it crashed."`,
};

export class Joey {
  private client: GroqClient;
  private model: string;

  constructor(client: GroqClient, model: string = "llama-3.3-70b-versatile") {
    this.client = client;
    this.model = model;
  }

  /**
   * One-shot dispatch for explain, roast, and punch modes.
   * These always get the full buffer — they're about the agent, not conversation.
   */
  async ask(
    mode: JoeyMode,
    bufferSnapshot: string,
    userMessage?: string,
    triggerEvent?: TriggerEvent
  ): Promise<string> {
    const systemPrompt = SYSTEM_PROMPTS[mode];

    let contextBlock = `<agent-output>\n${bufferSnapshot}\n</agent-output>`;
    if (triggerEvent) {
      contextBlock += `\n\n<trigger kind="${triggerEvent.kind}">${triggerEvent.detail}</trigger>`;
    }

    return this.client.complete({
      model: this.model,
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: contextBlock + (userMessage ? `\n\n${userMessage}` : ""),
        },
      ],
      max_tokens: 256,
      temperature: mode === "explain" ? 0.3 : mode === "roast" ? 0.9 : 0.7,
    });
  }

  /**
   * Context-aware chat dispatch.
   *
   * @param chatHistory   - Track A: recent conversation messages (~300 tokens)
   * @param userMessage   - The new user message
   * @param bufferSnapshot - Track B: only included if needsContext is true (~4,000 tokens)
   * @param needsContext  - Whether to inject the live agent buffer
   */
  async chat(
    chatHistory: ChatMessage[],
    userMessage: string,
    bufferSnapshot: string | null,
    needsContext: boolean
  ): Promise<string> {
    const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
      { role: "system", content: SYSTEM_PROMPTS.chat },
    ];

    // If context is needed, inject the live buffer as a system observation
    // BEFORE the chat history — so Joey knows what's happening but the
    // buffer doesn't get repeated on every turn
    if (needsContext && bufferSnapshot) {
      messages.push({
        role: "user",
        content: `<agent-output>\n${bufferSnapshot}\n</agent-output>\n\n(This is a live snapshot of the agent's terminal. Use it to answer questions about the agent's activity.)`,
      });
      messages.push({
        role: "assistant",
        content: "(understood, i can see what the agent is doing right now)",
      });
    }

    // Append chat history (Track A — lightweight)
    for (const msg of chatHistory) {
      messages.push({
        role: msg.role === "system" ? "user" : msg.role,
        content: msg.content,
      });
    }

    // Append the new user message
    messages.push({ role: "user", content: userMessage });

    return this.client.complete({
      model: this.model,
      messages,
      max_tokens: 512,
      temperature: 0.7,
    });
  }
}

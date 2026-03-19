/**
 * PouchMemory — two-track context management.
 *
 * Track A: Chat history (lightweight, persisted to .joey_state.json)
 * Track B: Live PTY buffer (heavy, ephemeral, injected only when needed)
 *
 * The key insight: these two tracks are kept completely separate and
 * only merged at the exact millisecond of inference. This prevents
 * the 4,000-token buffer from being duplicated across every chat turn.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
}

export interface JoeyState {
  chatHistory: ChatMessage[];
  sessionStarted: number;
  punchCount: number;
}

// Keywords that signal the user is asking about the agent's live state
const AGENT_CONTEXT_PATTERNS = [
  /\b(what('?s| is) (it|the agent|claude|copilot) doing)\b/i,
  /\b(is it (done|stuck|working|finished|making progress))\b/i,
  /\b(how('?s| is) (it|the agent) going)\b/i,
  /\b(what file|which file|current file)\b/i,
  /\b(almost done|still (going|running|working))\b/i,
  /\b(stop it|kill it|should I stop)\b/i,
  /\b(what happened|what went wrong|any errors)\b/i,
  /\b(status|progress|update)\b/i,
  /\b(which packages?|what packages?|installing)\b/i,
  /\b(the agent|the loop|the error|the stall|that punch)\b/i,
];

export class PouchMemory {
  private state: JoeyState;
  private statePath: string;
  private maxHistoryMessages: number;

  constructor(maxHistoryMessages: number = 20) {
    this.maxHistoryMessages = maxHistoryMessages;
    this.statePath = path.join(os.tmpdir(), ".joey_state.json");
    this.state = this.loadState();
  }

  private loadState(): JoeyState {
    try {
      if (fs.existsSync(this.statePath)) {
        const raw = fs.readFileSync(this.statePath, "utf-8");
        return JSON.parse(raw);
      }
    } catch {
      // Corrupted state file — start fresh
    }
    return {
      chatHistory: [],
      sessionStarted: Date.now(),
      punchCount: 0,
    };
  }

  private persist(): void {
    try {
      fs.writeFileSync(
        this.statePath,
        JSON.stringify(this.state, null, 2),
        "utf-8"
      );
    } catch {
      // Best-effort persistence
    }
  }

  /** Add a user message to chat history. */
  addUserMessage(content: string): void {
    this.state.chatHistory.push({
      role: "user",
      content,
      timestamp: Date.now(),
    });
    this.trimHistory();
    this.persist();
  }

  /** Add Joey's response to chat history. */
  addAssistantMessage(content: string): void {
    this.state.chatHistory.push({
      role: "assistant",
      content,
      timestamp: Date.now(),
    });
    this.trimHistory();
    this.persist();
  }

  /** Record a punch in chat history so Joey remembers what he said. */
  addPunch(content: string): void {
    this.state.chatHistory.push({
      role: "assistant",
      content: `[PUNCH] ${content}`,
      timestamp: Date.now(),
    });
    this.state.punchCount++;
    this.trimHistory();
    this.persist();
  }

  /**
   * Determine if a user message needs the live agent buffer injected.
   *
   * This is the routing decision that prevents the 40k token bomb.
   * Standard chat: ~300 tokens. Contextual chat: ~4,300 tokens.
   */
  needsAgentContext(userMessage: string): boolean {
    // Always inject on first message (user likely asking about the agent)
    if (this.state.chatHistory.length <= 1) return true;

    // Check against context patterns
    for (const pattern of AGENT_CONTEXT_PATTERNS) {
      if (pattern.test(userMessage)) return true;
    }

    // If the last message in history was a punch, the user is probably
    // responding to it — inject context so Joey can follow up
    const lastMsg = this.state.chatHistory[this.state.chatHistory.length - 1];
    if (lastMsg?.content.startsWith("[PUNCH]")) return true;

    return false;
  }

  /**
   * Get the last N messages for the Groq payload.
   * Returns only the most recent messages to keep token cost low.
   */
  getRecentHistory(limit: number = 10): ChatMessage[] {
    return this.state.chatHistory.slice(-limit);
  }

  /** Trim history to max size. Keeps the most recent messages. */
  private trimHistory(): void {
    if (this.state.chatHistory.length > this.maxHistoryMessages) {
      this.state.chatHistory = this.state.chatHistory.slice(
        -this.maxHistoryMessages
      );
    }
  }

  /** Reset chat history (e.g., on new session). */
  reset(): void {
    this.state = {
      chatHistory: [],
      sessionStarted: Date.now(),
      punchCount: 0,
    };
    this.persist();
  }

  /** Clean up state file. */
  destroy(): void {
    try {
      if (fs.existsSync(this.statePath)) {
        fs.unlinkSync(this.statePath);
      }
    } catch {
      // Best-effort cleanup
    }
  }
}

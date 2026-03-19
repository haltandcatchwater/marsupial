/**
 * GroqClient — resilient wrapper around the Groq SDK.
 *
 * - Retry with exponential backoff on 429/5xx
 * - Immediate fail on 401/403 (bad key, no access)
 * - Circuit breaker: after consecutive failures, returns a canned
 *   message for a cooldown period instead of hammering the API
 */

import Groq from "groq-sdk";
import type {
  ChatCompletionMessageParam,
  ChatCompletionCreateParamsNonStreaming,
} from "groq-sdk/resources/chat/completions";

export interface GroqClientOptions {
  apiKey: string;
  maxRetries?: number;
  circuitBreakerThreshold?: number;
  circuitBreakerCooldownMs?: number;
}

export interface CompletionRequest {
  messages: ChatCompletionMessageParam[];
  model: string;
  max_tokens: number;
  temperature: number;
}

const CANNED_RESPONSE = "(joey is taking a breather — groq seems unhappy. try again in a minute.)";

export class GroqClient {
  private groq: Groq;
  private maxRetries: number;
  private circuitBreakerThreshold: number;
  private circuitBreakerCooldownMs: number;

  private consecutiveFailures: number = 0;
  private circuitOpenUntil: number = 0;

  constructor(options: GroqClientOptions) {
    this.groq = new Groq({ apiKey: options.apiKey });
    this.maxRetries = options.maxRetries ?? 3;
    this.circuitBreakerThreshold = options.circuitBreakerThreshold ?? 3;
    this.circuitBreakerCooldownMs = options.circuitBreakerCooldownMs ?? 60_000;
  }

  async complete(request: CompletionRequest): Promise<string> {
    // Circuit breaker: if open, return canned response
    if (Date.now() < this.circuitOpenUntil) {
      return CANNED_RESPONSE;
    }

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await this.groq.chat.completions.create(
          request as ChatCompletionCreateParamsNonStreaming
        );

        // Success — reset circuit breaker
        this.consecutiveFailures = 0;
        return response.choices[0]?.message?.content?.trim() ?? "(joey went quiet)";
      } catch (err: any) {
        lastError = err;
        const status = err?.status ?? err?.statusCode;

        // Fatal errors — don't retry
        if (status === 401 || status === 403) {
          throw new Error(
            `Groq auth failed (${status}). Check your GROQ_API_KEY.`
          );
        }

        // Retryable errors: 429 (rate limit), 5xx (server)
        const isRetryable =
          status === 429 || (status >= 500 && status < 600) || !status;

        if (!isRetryable) {
          throw err;
        }

        // Exponential backoff: 1s, 2s, 4s
        if (attempt < this.maxRetries) {
          const delayMs = Math.pow(2, attempt) * 1000;
          await this.sleep(delayMs);
        }
      }
    }

    // All retries exhausted — trip the circuit breaker
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.circuitBreakerThreshold) {
      this.circuitOpenUntil = Date.now() + this.circuitBreakerCooldownMs;
      this.consecutiveFailures = 0;
      return CANNED_RESPONSE;
    }

    throw lastError ?? new Error("Groq request failed after retries");
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

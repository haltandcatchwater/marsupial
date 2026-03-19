/**
 * Token-aware ring buffer.
 *
 * Stores the last ~maxChars characters of terminal output.
 * Uses a char-based budget (chars / 4 ≈ tokens) to avoid
 * expensive tokenizer calls on the hot path.
 */
export class RingBuffer {
  private buffer: string = "";
  private maxChars: number;

  constructor(maxTokens: number = 4000) {
    // ~4 chars per token approximation
    this.maxChars = maxTokens * 4;
  }

  /** Append new data from the PTY stream. */
  write(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > this.maxChars) {
      // Trim from the front — keep the most recent content.
      // Find the first newline after the trim point so we don't
      // slice mid-line.
      const trimPoint = this.buffer.length - this.maxChars;
      const nextNewline = this.buffer.indexOf("\n", trimPoint);
      this.buffer = nextNewline !== -1
        ? this.buffer.slice(nextNewline + 1)
        : this.buffer.slice(trimPoint);
    }
  }

  /** Snapshot the current buffer contents. */
  snapshot(): string {
    return this.buffer;
  }

  /** Approximate token count of current contents. */
  get approxTokens(): number {
    return Math.ceil(this.buffer.length / 4);
  }

  /** Number of characters currently stored. */
  get length(): number {
    return this.buffer.length;
  }

  clear(): void {
    this.buffer = "";
  }
}

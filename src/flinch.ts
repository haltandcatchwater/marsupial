/**
 * Flinch — local heuristic tripwires that decide when Joey wakes up.
 *
 * No LLM calls happen here. This is pure pattern matching on the
 * raw PTY stream. When a trigger fires, the pouch snaps the ring
 * buffer and dispatches to Groq.
 */

export type TriggerKind = "loop" | "panic" | "yapping" | "stall";

export interface TriggerEvent {
  kind: TriggerKind;
  detail: string;
  timestamp: number;
}

export type TriggerCallback = (event: TriggerEvent) => void;

export interface TriggerCounts {
  loop: number;
  panic: number;
  yapping: number;
  stall: number;
}

export interface FlinchOptions {
  loopThreshold?: number;
  loopWindowSeconds?: number;
  panicThreshold?: number;
  panicWindowSeconds?: number;
  yapLineThreshold?: number;
  stallSeconds?: number;
  cooldownSeconds?: number;
}

export class Flinch {
  private onTrigger: TriggerCallback;
  private triggerCounts: TriggerCounts = { loop: 0, panic: 0, yapping: 0, stall: 0 };

  // --- Loop detection ---
  private recentFilePaths: { path: string; time: number }[] = [];
  private readonly loopWindowMs: number;
  private readonly loopThreshold: number;

  // --- Panic detection ---
  private recentErrors: number[] = [];
  private readonly panicWindowMs: number;
  private readonly panicThreshold: number;

  // --- Yapping detection ---
  private burstLineCount = 0;
  private lastCommandTime = Date.now();
  private readonly yapLineThreshold: number;

  // --- Stall detection ---
  private lastOutputTime = Date.now();
  private stallTimer: ReturnType<typeof setInterval> | null = null;
  private readonly stallThresholdMs: number;

  // Cooldown — don't spam punches
  private lastTriggerTime = 0;
  private readonly cooldownMs: number;

  constructor(onTrigger: TriggerCallback, options?: FlinchOptions) {
    this.onTrigger = onTrigger;
    this.loopThreshold = options?.loopThreshold ?? 3;
    this.loopWindowMs = (options?.loopWindowSeconds ?? 120) * 1000;
    this.panicThreshold = options?.panicThreshold ?? 3;
    this.panicWindowMs = (options?.panicWindowSeconds ?? 30) * 1000;
    this.yapLineThreshold = options?.yapLineThreshold ?? 300;
    this.stallThresholdMs = (options?.stallSeconds ?? 120) * 1000;
    this.cooldownMs = (options?.cooldownSeconds ?? 60) * 1000;
    this.startStallWatch();
  }

  /** Feed raw PTY output into the heuristic tracker. */
  ingest(chunk: string): void {
    const now = Date.now();
    this.lastOutputTime = now;

    // Count lines in this chunk
    const lines = chunk.split("\n").length - 1;
    this.burstLineCount += lines;

    // --- Loop detection: look for repeated file paths ---
    const filePathPattern = /(?:[\w./\\-]+\/)?[\w.-]+\.\w{1,10}/g;
    let match: RegExpExecArray | null;
    while ((match = filePathPattern.exec(chunk)) !== null) {
      const filePath = match[0];
      this.recentFilePaths.push({ path: filePath, time: now });
    }

    // Prune old entries
    this.recentFilePaths = this.recentFilePaths.filter(
      (e) => now - e.time < this.loopWindowMs
    );

    // Check for any file appearing >= threshold times
    const pathCounts = new Map<string, number>();
    for (const entry of this.recentFilePaths) {
      const count = (pathCounts.get(entry.path) || 0) + 1;
      pathCounts.set(entry.path, count);
      if (count >= this.loopThreshold) {
        this.fire({
          kind: "loop",
          detail: `File "${entry.path}" targeted ${count} times in the last 2 minutes`,
          timestamp: now,
        });
        // Reset so we don't fire again immediately
        this.recentFilePaths = this.recentFilePaths.filter(
          (e) => e.path !== entry.path
        );
        break;
      }
    }

    // --- Panic detection: error keywords ---
    const errorPattern = /\b(Error|Failed|Traceback|FATAL|ENOENT|TypeError|ReferenceError|SyntaxError)\b/gi;
    const errorMatches = chunk.match(errorPattern);
    if (errorMatches) {
      for (const _ of errorMatches) {
        this.recentErrors.push(now);
      }
    }
    this.recentErrors = this.recentErrors.filter(
      (t) => now - t < this.panicWindowMs
    );
    if (this.recentErrors.length >= this.panicThreshold) {
      this.fire({
        kind: "panic",
        detail: `${this.recentErrors.length} errors detected in the last 30 seconds`,
        timestamp: now,
      });
      this.recentErrors = [];
    }

    // --- Yapping detection ---
    // Reset burst count if we see what looks like a command execution
    const commandPattern = /^\$\s|^>\s|^❯\s|Running|Executing/m;
    if (commandPattern.test(chunk)) {
      this.burstLineCount = 0;
      this.lastCommandTime = now;
    }
    if (this.burstLineCount > this.yapLineThreshold) {
      this.fire({
        kind: "yapping",
        detail: `${this.burstLineCount} lines of output without a command execution`,
        timestamp: now,
      });
      this.burstLineCount = 0;
    }
  }

  private startStallWatch(): void {
    this.stallTimer = setInterval(() => {
      const silence = Date.now() - this.lastOutputTime;
      if (silence >= this.stallThresholdMs) {
        this.fire({
          kind: "stall",
          detail: `No output for ${Math.round(silence / 1000)} seconds`,
          timestamp: Date.now(),
        });
        // Reset so we don't fire every tick
        this.lastOutputTime = Date.now();
      }
    }, 10_000); // Check every 10s
  }

  private fire(event: TriggerEvent): void {
    const now = Date.now();
    if (now - this.lastTriggerTime < this.cooldownMs) return;
    this.lastTriggerTime = now;
    this.triggerCounts[event.kind]++;
    this.onTrigger(event);
  }

  /** Get cumulative trigger counts for status reporting. */
  getCounts(): TriggerCounts {
    return { ...this.triggerCounts };
  }

  destroy(): void {
    if (this.stallTimer) {
      clearInterval(this.stallTimer);
      this.stallTimer = null;
    }
  }
}

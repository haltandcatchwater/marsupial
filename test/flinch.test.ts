import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Flinch } from "../src/flinch.js";
import type { TriggerEvent } from "../src/flinch.js";

describe("Flinch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("detects loop when same file appears 3+ times in window", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e));

    flinch.ingest("Editing src/auth.ts\n");
    flinch.ingest("Modified src/auth.ts\n");
    flinch.ingest("Writing src/auth.ts\n");

    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("loop");
    expect(events[0].detail).toContain("auth.ts");

    flinch.destroy();
  });

  it("does not trigger loop for different files", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e));

    flinch.ingest("Editing src/a.ts\n");
    flinch.ingest("Editing src/b.ts\n");
    flinch.ingest("Editing src/c.ts\n");

    expect(events).toHaveLength(0);

    flinch.destroy();
  });

  it("detects panic on rapid errors", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e));

    flinch.ingest("Error: something broke\n");
    flinch.ingest("TypeError: cannot read\n");
    flinch.ingest("Failed to compile\n");

    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("panic");

    flinch.destroy();
  });

  it("detects yapping when output exceeds threshold without commands", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e), { yapLineThreshold: 10 });

    // Output 15 lines without any command-like patterns
    const chunk = Array.from({ length: 15 }, (_, i) => `output line ${i}`).join("\n") + "\n";
    flinch.ingest(chunk);

    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("yapping");

    flinch.destroy();
  });

  it("resets yapping count when a command is detected", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e), { yapLineThreshold: 10 });

    const chunk = Array.from({ length: 8 }, (_, i) => `output ${i}`).join("\n") + "\n";
    flinch.ingest(chunk);
    flinch.ingest("$ npm test\n"); // command resets count
    flinch.ingest(chunk); // only 8 more lines, under threshold

    expect(events).toHaveLength(0);

    flinch.destroy();
  });

  it("detects stall after silence threshold", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e), { stallSeconds: 10 });

    flinch.ingest("some output\n");

    // Advance time past the stall threshold
    vi.advanceTimersByTime(15_000);

    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("stall");

    flinch.destroy();
  });

  it("respects cooldown between triggers", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e), { cooldownSeconds: 5 });

    // Trigger panic
    flinch.ingest("Error\nError\nError\n");
    expect(events).toHaveLength(1);

    // Try to trigger again immediately — should be cooled down
    flinch.ingest("Error\nError\nError\n");
    expect(events).toHaveLength(1);

    // Advance past cooldown
    vi.advanceTimersByTime(6_000);
    flinch.ingest("Error\nError\nError\n");
    expect(events).toHaveLength(2);

    flinch.destroy();
  });

  it("tracks trigger counts", () => {
    const flinch = new Flinch(() => {});

    flinch.ingest("Error\nFailed\nTraceback\n");

    const counts = flinch.getCounts();
    expect(counts.panic).toBe(1);
    expect(counts.loop).toBe(0);

    flinch.destroy();
  });

  it("accepts custom thresholds", () => {
    const events: TriggerEvent[] = [];
    const flinch = new Flinch((e) => events.push(e), {
      panicThreshold: 5, // Higher threshold
    });

    flinch.ingest("Error\nError\nError\n"); // Only 3 — under new threshold

    expect(events).toHaveLength(0);

    flinch.destroy();
  });
});

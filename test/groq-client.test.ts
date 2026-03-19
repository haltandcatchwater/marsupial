import { describe, it, expect, vi, beforeEach } from "vitest";
import { GroqClient } from "../src/groq-client.js";

// Mock the groq-sdk module
vi.mock("groq-sdk", () => {
  return {
    default: class MockGroq {
      chat = {
        completions: {
          create: vi.fn(),
        },
      };
    },
  };
});

describe("GroqClient", () => {
  const baseRequest = {
    model: "test-model",
    messages: [{ role: "user" as const, content: "test" }],
    max_tokens: 100,
    temperature: 0.5,
  };

  it("returns response content on success", async () => {
    const client = new GroqClient({ apiKey: "test-key" });
    // Access the mocked create function
    const mockCreate = (client as any).groq.chat.completions.create;
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: "hello from joey" } }],
    });

    const result = await client.complete(baseRequest);
    expect(result).toBe("hello from joey");
  });

  it("returns fallback when response is empty", async () => {
    const client = new GroqClient({ apiKey: "test-key" });
    const mockCreate = (client as any).groq.chat.completions.create;
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: null } }],
    });

    const result = await client.complete(baseRequest);
    expect(result).toBe("(joey went quiet)");
  });

  it("throws immediately on 401", async () => {
    const client = new GroqClient({ apiKey: "bad-key", maxRetries: 3 });
    const mockCreate = (client as any).groq.chat.completions.create;
    mockCreate.mockRejectedValue({ status: 401, message: "Unauthorized" });

    await expect(client.complete(baseRequest)).rejects.toThrow("Groq auth failed");
    // Should only call once — no retries on auth errors
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it("retries on 429 rate limit", async () => {
    vi.useFakeTimers();
    const client = new GroqClient({ apiKey: "test-key", maxRetries: 2 });
    const mockCreate = (client as any).groq.chat.completions.create;

    mockCreate
      .mockRejectedValueOnce({ status: 429 })
      .mockRejectedValueOnce({ status: 429 })
      .mockResolvedValueOnce({
        choices: [{ message: { content: "recovered" } }],
      });

    const promise = client.complete(baseRequest);

    // Advance through backoff delays
    await vi.advanceTimersByTimeAsync(1000); // 1st retry
    await vi.advanceTimersByTimeAsync(2000); // 2nd retry

    const result = await promise;
    expect(result).toBe("recovered");
    expect(mockCreate).toHaveBeenCalledTimes(3);

    vi.useRealTimers();
  });

  it("trips circuit breaker after consecutive failures", async () => {
    vi.useFakeTimers();
    const client = new GroqClient({
      apiKey: "test-key",
      maxRetries: 0, // no retries — fail fast
      circuitBreakerThreshold: 2,
      circuitBreakerCooldownMs: 5000,
    });
    const mockCreate = (client as any).groq.chat.completions.create;
    mockCreate.mockRejectedValue({ status: 500 });

    // First failure
    await expect(client.complete(baseRequest)).rejects.toBeDefined();
    // Second failure — trips breaker
    const result = await client.complete(baseRequest);
    expect(result).toContain("taking a breather");

    // While circuit is open, should return canned response without calling API
    mockCreate.mockClear();
    const result2 = await client.complete(baseRequest);
    expect(result2).toContain("taking a breather");
    expect(mockCreate).not.toHaveBeenCalled();

    // After cooldown, should try again
    vi.advanceTimersByTime(6000);
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: "back online" } }],
    });
    const result3 = await client.complete(baseRequest);
    expect(result3).toBe("back online");

    vi.useRealTimers();
  });

  it("resets consecutive failures on success", async () => {
    const client = new GroqClient({
      apiKey: "test-key",
      maxRetries: 0,
      circuitBreakerThreshold: 3,
    });
    const mockCreate = (client as any).groq.chat.completions.create;

    // Fail once
    mockCreate.mockRejectedValueOnce({ status: 500 });
    await expect(client.complete(baseRequest)).rejects.toBeDefined();

    // Succeed — should reset counter
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: "ok" } }],
    });
    await client.complete(baseRequest);

    // Fail once more — counter reset, so breaker should NOT trip
    mockCreate.mockRejectedValueOnce({ status: 500 });
    await expect(client.complete(baseRequest)).rejects.toBeDefined();

    // One more fail — still under threshold (only 2 consecutive now, but reset happened)
    // Actually counter is at 2 now. One more should not trip yet (threshold is 3)
    mockCreate.mockRejectedValueOnce({ status: 500 });
    await expect(client.complete(baseRequest)).rejects.toBeDefined();

    // Third consecutive — should trip
    mockCreate.mockRejectedValueOnce({ status: 500 });
    const result = await client.complete(baseRequest);
    expect(result).toContain("taking a breather");
  });
});

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { PouchMemory } from "../src/pouch-memory.js";

describe("PouchMemory", () => {
  const statePath = path.join(os.tmpdir(), ".joey_state.json");

  beforeEach(() => {
    // Clean up any existing state
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  });

  afterEach(() => {
    if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  });

  it("stores user and assistant messages", () => {
    const mem = new PouchMemory();
    mem.addUserMessage("hello");
    mem.addAssistantMessage("hey there");
    const history = mem.getRecentHistory();
    expect(history).toHaveLength(2);
    expect(history[0].role).toBe("user");
    expect(history[1].role).toBe("assistant");
  });

  it("stores punches with [PUNCH] prefix", () => {
    const mem = new PouchMemory();
    mem.addPunch("your agent is looping");
    const history = mem.getRecentHistory();
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe("[PUNCH] your agent is looping");
    expect(history[0].role).toBe("assistant");
  });

  it("trims history to max size", () => {
    const mem = new PouchMemory(5); // max 5 messages
    for (let i = 0; i < 10; i++) {
      mem.addUserMessage(`message ${i}`);
    }
    const history = mem.getRecentHistory();
    expect(history).toHaveLength(5);
    expect(history[0].content).toBe("message 5"); // oldest kept
  });

  it("returns limited recent history", () => {
    const mem = new PouchMemory();
    for (let i = 0; i < 10; i++) {
      mem.addUserMessage(`msg ${i}`);
    }
    const recent = mem.getRecentHistory(3);
    expect(recent).toHaveLength(3);
    expect(recent[0].content).toBe("msg 7");
  });

  describe("needsAgentContext", () => {
    it("returns true on first message", () => {
      const mem = new PouchMemory();
      expect(mem.needsAgentContext("hey")).toBe(true);
    });

    it("returns true for agent-related questions", () => {
      const mem = new PouchMemory();
      mem.addUserMessage("filler");
      mem.addAssistantMessage("filler");
      mem.addUserMessage("filler2");

      expect(mem.needsAgentContext("what's it doing?")).toBe(true);
      expect(mem.needsAgentContext("is it stuck?")).toBe(true);
      expect(mem.needsAgentContext("any errors?")).toBe(true);
      expect(mem.needsAgentContext("what file is it editing?")).toBe(true);
      expect(mem.needsAgentContext("is it almost done?")).toBe(true);
      expect(mem.needsAgentContext("what's the status?")).toBe(true);
    });

    it("returns false for casual chat", () => {
      const mem = new PouchMemory();
      mem.addUserMessage("filler");
      mem.addAssistantMessage("filler");
      mem.addUserMessage("filler2");

      expect(mem.needsAgentContext("tell me a joke")).toBe(false);
      expect(mem.needsAgentContext("what do you think about rust?")).toBe(false);
      expect(mem.needsAgentContext("nice weather today")).toBe(false);
    });

    it("returns true after a punch", () => {
      const mem = new PouchMemory();
      mem.addUserMessage("filler");
      mem.addAssistantMessage("filler");
      mem.addPunch("your agent is looping on auth.ts");

      expect(mem.needsAgentContext("which file?")).toBe(true);
    });
  });

  it("persists to disk and reloads", () => {
    const mem1 = new PouchMemory();
    mem1.addUserMessage("persisted message");

    // Create a new instance — should load from disk
    const mem2 = new PouchMemory();
    const history = mem2.getRecentHistory();
    expect(history).toHaveLength(1);
    expect(history[0].content).toBe("persisted message");
  });

  it("reset clears history", () => {
    const mem = new PouchMemory();
    mem.addUserMessage("message");
    mem.reset();
    expect(mem.getRecentHistory()).toHaveLength(0);
  });
});

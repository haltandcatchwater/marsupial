import { describe, it, expect } from "vitest";
import { RingBuffer } from "../src/ring-buffer.js";

describe("RingBuffer", () => {
  it("stores written data", () => {
    const buf = new RingBuffer(100);
    buf.write("hello world");
    expect(buf.snapshot()).toBe("hello world");
  });

  it("concatenates multiple writes", () => {
    const buf = new RingBuffer(100);
    buf.write("hello ");
    buf.write("world");
    expect(buf.snapshot()).toBe("hello world");
  });

  it("trims old content when exceeding capacity", () => {
    // 10 tokens = 40 chars
    const buf = new RingBuffer(10);
    buf.write("a".repeat(30) + "\n");
    buf.write("b".repeat(30));
    const snap = buf.snapshot();
    // Should only contain recent content, not the full 61 chars
    expect(snap.length).toBeLessThanOrEqual(40);
    expect(snap).toContain("b".repeat(30));
  });

  it("trims at newline boundaries", () => {
    const buf = new RingBuffer(10); // 40 chars
    buf.write("line one\nline two\nline three\nline four\nline five");
    const snap = buf.snapshot();
    // Should start at a line boundary (after a \n), not mid-line
    expect(snap.length).toBeLessThanOrEqual(40);
    // The first char should be the start of a complete line
    expect(snap).toMatch(/^line /);
  });

  it("reports approximate token count", () => {
    const buf = new RingBuffer(100);
    buf.write("a".repeat(100));
    expect(buf.approxTokens).toBe(25); // 100 chars / 4
  });

  it("reports length correctly", () => {
    const buf = new RingBuffer(100);
    buf.write("hello");
    expect(buf.length).toBe(5);
  });

  it("clears the buffer", () => {
    const buf = new RingBuffer(100);
    buf.write("data");
    buf.clear();
    expect(buf.snapshot()).toBe("");
    expect(buf.length).toBe(0);
  });
});

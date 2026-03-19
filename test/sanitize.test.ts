import { describe, it, expect } from "vitest";
import { stripAnsi, coalesceCarriageReturns, sanitize } from "../src/sanitize.js";

describe("stripAnsi", () => {
  it("removes SGR color codes", () => {
    expect(stripAnsi("\x1b[32mgreen\x1b[0m")).toBe("green");
  });

  it("removes bold/underline sequences", () => {
    expect(stripAnsi("\x1b[1mbold\x1b[22m")).toBe("bold");
  });

  it("removes CSI cursor movement", () => {
    expect(stripAnsi("\x1b[2Aup two lines")).toBe("up two lines");
  });

  it("removes OSC title-setting sequences (BEL terminated)", () => {
    expect(stripAnsi("\x1b]0;window title\x07actual text")).toBe("actual text");
  });

  it("removes OSC title-setting sequences (ST terminated)", () => {
    expect(stripAnsi("\x1b]0;window title\x1b\\actual text")).toBe("actual text");
  });

  it("removes backspace characters", () => {
    expect(stripAnsi("ab\x08c")).toBe("abc");
  });

  it("leaves plain text untouched", () => {
    expect(stripAnsi("hello world 123")).toBe("hello world 123");
  });

  it("handles mixed ANSI and plain text", () => {
    const input = "\x1b[31mError:\x1b[0m file \x1b[1mnot found\x1b[22m";
    expect(stripAnsi(input)).toBe("Error: file not found");
  });
});

describe("coalesceCarriageReturns", () => {
  it("keeps normal newlines intact", () => {
    expect(coalesceCarriageReturns("line1\nline2\nline3")).toBe("line1\nline2\nline3");
  });

  it("handles Windows CRLF as normal newlines", () => {
    expect(coalesceCarriageReturns("line1\r\nline2\r\n")).toBe("line1\nline2\n");
  });

  it("coalesces spinner overwrites (bare CR)", () => {
    // Spinner: "Loading.\rLoading..\rLoading...\rDone!"
    const input = "Loading.\rLoading..\rLoading...\rDone!";
    expect(coalesceCarriageReturns(input)).toBe("Done!");
  });

  it("coalesces progress bar overwrites", () => {
    const input = "[===     ] 30%\r[======  ] 60%\r[========] 100%";
    expect(coalesceCarriageReturns(input)).toBe("[========] 100%");
  });

  it("handles mixed CR and newlines", () => {
    const input = "Downloading...\rDownloading... done\nExtracting...\rExtracting... done";
    expect(coalesceCarriageReturns(input)).toBe("Downloading... done\nExtracting... done");
  });

  it("handles empty segments after CR", () => {
    const input = "text\r";
    expect(coalesceCarriageReturns(input)).toBe("");
  });
});

describe("sanitize (combined pipeline)", () => {
  it("strips ANSI and coalesces CRs together", () => {
    const input = "\x1b[32mLoading.\x1b[0m\r\x1b[32mLoading..\x1b[0m\r\x1b[32mDone!\x1b[0m";
    expect(sanitize(input)).toBe("Done!");
  });

  it("produces clean text for LLM consumption", () => {
    const input = "\x1b[1m$ npm install\x1b[22m\r\n\x1b[32madded 44 packages\x1b[0m\r\n";
    expect(sanitize(input)).toBe("$ npm install\nadded 44 packages\n");
  });
});

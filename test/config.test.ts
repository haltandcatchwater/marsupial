import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadConfig, generateDefaultConfig } from "../src/config.js";

describe("config", () => {
  const configPath = path.join(process.cwd(), ".marsupial.yaml");

  afterEach(() => {
    // Clean up test config
    if (fs.existsSync(configPath)) fs.unlinkSync(configPath);
  });

  it("returns defaults when no config file exists", () => {
    const config = loadConfig();
    expect(config.model).toBe("llama-3.3-70b-versatile");
    expect(config.bufferTokens).toBe(4000);
    expect(config.flinch.loopThreshold).toBe(3);
    expect(config.flinch.cooldownSeconds).toBe(60);
  });

  it("merges file config with defaults", () => {
    fs.writeFileSync(
      configPath,
      "model: llama-3.1-8b-instant\nbuffer_tokens: 2000\n",
      "utf-8"
    );

    const config = loadConfig();
    expect(config.model).toBe("llama-3.1-8b-instant");
    expect(config.bufferTokens).toBe(2000);
    // Defaults should still be present
    expect(config.flinch.loopThreshold).toBe(3);
  });

  it("merges nested flinch config", () => {
    fs.writeFileSync(
      configPath,
      "flinch:\n  loop_threshold: 5\n  cooldown_seconds: 180\n",
      "utf-8"
    );

    const config = loadConfig();
    expect(config.flinch.loopThreshold).toBe(5);
    expect(config.flinch.cooldownSeconds).toBe(180);
    // Other flinch defaults unchanged
    expect(config.flinch.panicThreshold).toBe(3);
  });

  it("CLI overrides take precedence over file config", () => {
    fs.writeFileSync(configPath, "model: file-model\n", "utf-8");

    const config = loadConfig({ model: "cli-model" });
    expect(config.model).toBe("cli-model");
  });

  it("ignores comments and empty lines in YAML", () => {
    fs.writeFileSync(
      configPath,
      "# This is a comment\n\nmodel: test-model\n# Another comment\n",
      "utf-8"
    );

    const config = loadConfig();
    expect(config.model).toBe("test-model");
  });

  it("handles malformed config gracefully", () => {
    fs.writeFileSync(configPath, "this is not valid yaml {{{{", "utf-8");

    // Should not throw — falls back to defaults
    const config = loadConfig();
    expect(config.model).toBe("llama-3.3-70b-versatile");
  });

  it("generates a valid default config", () => {
    const generated = generateDefaultConfig();
    expect(generated).toContain("model:");
    expect(generated).toContain("flinch:");
    expect(generated).toContain("loop_threshold:");
    expect(generated).toContain("cooldown_seconds:");
  });
});

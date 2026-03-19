/**
 * Config — layered configuration for marsupial.
 *
 * Priority (highest to lowest):
 *   1. CLI flags
 *   2. .marsupial.yaml in cwd
 *   3. ~/.marsupial.yaml in home dir
 *   4. Built-in defaults
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

export interface FlinchConfig {
  loopThreshold: number;
  loopWindowSeconds: number;
  panicThreshold: number;
  panicWindowSeconds: number;
  yapLineThreshold: number;
  stallSeconds: number;
  cooldownSeconds: number;
}

export interface MarsupialConfig {
  model: string;
  apiKeyEnv: string;
  bufferTokens: number;
  systemPromptAppend: string | null;
  flinch: FlinchConfig;
}

const DEFAULTS: MarsupialConfig = {
  model: "llama-3.3-70b-versatile",
  apiKeyEnv: "GROQ_API_KEY",
  bufferTokens: 4000,
  systemPromptAppend: null,
  flinch: {
    loopThreshold: 3,
    loopWindowSeconds: 120,
    panicThreshold: 3,
    panicWindowSeconds: 30,
    yapLineThreshold: 300,
    stallSeconds: 120,
    cooldownSeconds: 60,
  },
};

/**
 * Load config from YAML files, merged with defaults.
 * Uses a simple YAML subset parser to avoid a dependency.
 */
export function loadConfig(cliOverrides?: Partial<MarsupialConfig>): MarsupialConfig {
  let fileConfig: Partial<MarsupialConfig> = {};

  // Try cwd first, then home dir
  const candidates = [
    path.join(process.cwd(), ".marsupial.yaml"),
    path.join(os.homedir(), ".marsupial.yaml"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      try {
        fileConfig = parseSimpleYaml(fs.readFileSync(candidate, "utf-8"));
        break; // First found wins
      } catch {
        // Malformed config — skip
      }
    }
  }

  // Merge: defaults < file < CLI
  return deepMerge(DEFAULTS, deepMerge(fileConfig, cliOverrides ?? {}));
}

/**
 * Generate a commented default config file.
 */
export function generateDefaultConfig(): string {
  return `# marsupial configuration
# Place this file at .marsupial.yaml in your project or ~/.marsupial.yaml globally

# Groq model for Joey's brain
model: llama-3.3-70b-versatile

# Environment variable containing the Groq API key
api_key_env: GROQ_API_KEY

# Rolling buffer size (in tokens, ~4 chars per token)
buffer_tokens: 4000

# Append to Joey's system prompt (e.g. "Also, speak like a pirate.")
# system_prompt_append: null

# Flinch heuristic thresholds
flinch:
  # How many times the same file must appear before triggering
  loop_threshold: 3
  # Window (seconds) for loop detection
  loop_window_seconds: 120
  # How many errors before panic triggers
  panic_threshold: 3
  # Window (seconds) for panic detection
  panic_window_seconds: 30
  # Lines of output without a command before yapping triggers
  yap_line_threshold: 300
  # Seconds of silence before stall triggers
  stall_seconds: 120
  # Minimum seconds between punches
  cooldown_seconds: 60
`;
}

/**
 * Simple YAML parser for flat/one-level-nested config.
 * Handles strings, numbers, null, and one level of nesting.
 * No dependency required for this subset.
 */
function parseSimpleYaml(raw: string): Record<string, any> {
  const result: Record<string, any> = {};
  let currentSection: string | null = null;

  for (const rawLine of raw.split("\n")) {
    const line = rawLine.trimEnd();

    // Skip empty lines and comments
    if (!line || line.trim().startsWith("#")) continue;

    // Detect indentation
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    // Check for key: value
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    const rawValue = trimmed.slice(colonIdx + 1).trim();

    // Convert snake_case to camelCase
    const camelKey = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

    if (indent === 0) {
      if (rawValue === "" || rawValue === ":") {
        // Section header (e.g., "flinch:")
        currentSection = camelKey;
        result[camelKey] = result[camelKey] || {};
      } else {
        currentSection = null;
        result[camelKey] = parseValue(rawValue);
      }
    } else if (currentSection) {
      result[currentSection][camelKey] = parseValue(rawValue);
    }
  }

  return result;
}

function parseValue(raw: string): string | number | boolean | null {
  if (raw === "null" || raw === "~") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10);
  if (/^-?\d+\.\d+$/.test(raw)) return parseFloat(raw);
  // Strip quotes
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1);
  }
  return raw;
}

function deepMerge(base: any, override: any): any {
  const result = { ...base };
  for (const key of Object.keys(override)) {
    if (
      override[key] !== undefined &&
      typeof override[key] === "object" &&
      override[key] !== null &&
      !Array.isArray(override[key]) &&
      typeof base[key] === "object" &&
      base[key] !== null
    ) {
      result[key] = deepMerge(base[key], override[key]);
    } else if (override[key] !== undefined) {
      result[key] = override[key];
    }
  }
  return result;
}

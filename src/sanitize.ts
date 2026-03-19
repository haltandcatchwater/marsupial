/**
 * Sanitize — strip ANSI escape codes and coalesce carriage returns.
 *
 * Applied to PTY output before it enters the ring buffer and flinch.
 * Raw output is preserved for terminal passthrough and recording.
 */

/**
 * Strip ANSI escape sequences from terminal output.
 *
 * Covers SGR (color/style), CSI (cursor movement, erase),
 * OSC (title-setting), and other common sequences.
 */
const ANSI_PATTERN = new RegExp(
  [
    // CSI sequences: ESC [ ... <letter>
    "\\x1b\\[[0-9;?]*[A-Za-z]",
    // OSC sequences: ESC ] ... (BEL or ST)
    "\\x1b\\].*?(?:\\x07|\\x1b\\\\)",
    // Character set selection: ESC ( or ESC )
    "\\x1b[()][AB012]",
    // Other single-char escapes
    "\\x1b[>=<]",
    // Backspace (used by some TUI renderers)
    "\\x08",
  ].join("|"),
  "g"
);

export function stripAnsi(input: string): string {
  return input.replace(ANSI_PATTERN, "");
}

/**
 * Coalesce carriage returns so spinners/progress bars don't
 * flood the buffer with hundreds of identical lines.
 *
 * Rules:
 * - `\r\n` is a normal Windows newline → keep as `\n`
 * - Bare `\r` (not followed by `\n`) means "overwrite current line"
 *   → only keep the last overwrite for each line
 */
export function coalesceCarriageReturns(input: string): string {
  const lines: string[] = [];

  // Split on actual newlines first (handling both \r\n and \n)
  const rawLines = input.split(/\r?\n/);

  for (const rawLine of rawLines) {
    // If the line contains bare \r, it has spinner overwrites.
    // Split on \r and keep only the last non-empty segment.
    if (rawLine.includes("\r")) {
      const segments = rawLine.split("\r");
      // The last segment is what's actually visible on screen
      const lastSegment = segments[segments.length - 1];
      lines.push(lastSegment);
    } else {
      lines.push(rawLine);
    }
  }

  return lines.join("\n");
}

/**
 * Full sanitization pipeline for ring buffer ingestion.
 */
export function sanitize(input: string): string {
  return coalesceCarriageReturns(stripAnsi(input));
}

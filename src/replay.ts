/**
 * Replay — play back a JSONL recording at real speed or accelerated.
 *
 * Each line in the recording is: {"t": <ms_offset>, "d": <raw_output>}
 * Replay writes each chunk to stdout after waiting the appropriate
 * time delta from the previous chunk.
 */

import * as fs from "node:fs";
import * as readline from "node:readline";

export interface ReplayOptions {
  filePath: string;
  speed: number; // 1 = real time, 2 = 2x, etc.
}

export async function replay(options: ReplayOptions): Promise<void> {
  const { filePath, speed } = options;

  if (!fs.existsSync(filePath)) {
    throw new Error(`Recording not found: ${filePath}`);
  }

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, "utf-8"),
    crlfDelay: Infinity,
  });

  let lastTime = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;

    try {
      const entry = JSON.parse(line) as { t: number; d: string };
      const delta = entry.t - lastTime;
      lastTime = entry.t;

      // Wait the scaled time delta
      if (delta > 0) {
        await sleep(delta / speed);
      }

      process.stdout.write(entry.d);
    } catch {
      // Skip malformed lines
    }
  }

  process.stdout.write("\n");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

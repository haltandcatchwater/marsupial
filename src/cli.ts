#!/usr/bin/env node

/**
 * marsupial CLI
 *
 *   marsupial watch -- claude          Start watching an agent
 *   marsupial explain                  What's happening right now?
 *   marsupial chat                     Hang out with Joey
 *   marsupial roast                    Get judged
 *   marsupial roast -i                 Interactive roast session
 *   marsupial status                   Check if a pouch is running
 */

import { Command } from "commander";
import * as net from "node:net";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as readline from "node:readline";
import chalk from "chalk";
import { Pouch } from "./pouch.js";
import { loadConfig, generateDefaultConfig } from "./config.js";
import { replay } from "./replay.js";

const program = new Command();

program
  .name("marsupial")
  .description("Ride along with your agent. Joey watches from inside the pouch.")
  .version("0.1.0");

// --- marsupial watch -- <command> [args...] ---
program
  .command("watch")
  .description("Wrap an agent in the pouch")
  .option("--record <path>", "Record full output to a file")
  .option("--model <model>", "Groq model to use", "llama-3.3-70b-versatile")
  .option("--tokens <n>", "Ring buffer token budget", "4000")
  .argument("<command...>", "Command to run (use -- before it)")
  .action(async (commandParts: string[], opts) => {
    // Load layered config: defaults < yaml file < CLI flags
    const cliOverrides: Record<string, any> = {};
    if (opts.model) cliOverrides.model = opts.model;
    if (opts.tokens) cliOverrides.bufferTokens = parseInt(opts.tokens);
    const config = loadConfig(cliOverrides);

    const apiKey = process.env[config.apiKeyEnv];
    if (!apiKey) {
      console.error(chalk.red(`${config.apiKeyEnv} environment variable is required.`));
      console.error(chalk.dim("Get one at https://console.groq.com"));
      process.exit(1);
    }

    const [command, ...args] = commandParts;
    const pouch = new Pouch({
      command,
      args,
      groqApiKey: apiKey,
      config,
      record: opts.record,
    });

    // Graceful shutdown
    process.on("SIGINT", () => pouch.shutdown());
    process.on("SIGTERM", () => pouch.shutdown());

    await pouch.start();
  });

// --- Helper: connect to a running pouch ---
function connectToPouch(
  mode: string,
  message?: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const pidFile = path.join(os.tmpdir(), "marsupial.pid");
    if (!fs.existsSync(pidFile)) {
      reject(new Error("No marsupial pouch is running. Start one with: marsupial watch -- <command>"));
      return;
    }

    const { socketPath } = JSON.parse(fs.readFileSync(pidFile, "utf-8"));
    const client = net.createConnection(socketPath, () => {
      client.end(JSON.stringify({ mode, message }));
    });

    let data = "";
    client.on("data", (chunk) => {
      data += chunk.toString();
    });
    client.on("end", () => {
      try {
        const response = JSON.parse(data);
        resolve(response.response);
      } catch {
        resolve(data);
      }
    });
    client.on("error", (err) => {
      reject(new Error(`Can't reach the pouch: ${err.message}`));
    });
  });
}

/**
 * Shared interactive session for chat and roast -i modes.
 */
function interactiveSession(mode: string, greeting: string, color: typeof chalk.cyan): void {
  const pidFile = path.join(os.tmpdir(), "marsupial.pid");
  if (!fs.existsSync(pidFile)) {
    console.error(
      chalk.red("No marsupial pouch is running. Start one with: marsupial watch -- <command>")
    );
    process.exit(1);
  }

  console.log(chalk.green(`🦘 joey: ${greeting}`));
  console.log(chalk.dim("   type anything to chat. ctrl+c to bounce.\n"));

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: chalk.yellow("you: "),
  });

  rl.prompt();

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      rl.prompt();
      return;
    }

    try {
      const response = await connectToPouch(mode, trimmed);
      console.log(color(`🦘 joey: ${response}\n`));
    } catch (err: any) {
      console.error(chalk.red(`(connection lost: ${err.message})`));
    }
    rl.prompt();
  });

  rl.on("close", () => {
    console.log(chalk.yellow("\n🦘 joey: later. ✌️\n"));
    process.exit(0);
  });
}

// --- marsupial explain ---
program
  .command("explain")
  .description("Ask Joey what the agent is doing right now")
  .action(async () => {
    try {
      const response = await connectToPouch("explain");
      console.log(chalk.cyan(`\n🦘 joey: ${response}\n`));
    } catch (err: any) {
      console.error(chalk.red(err.message));
      process.exit(1);
    }
  });

// --- marsupial roast ---
program
  .command("roast")
  .description("Let Joey roast the agent's work")
  .option("-i, --interactive", "Start an interactive roast session")
  .action(async (opts) => {
    if (opts.interactive) {
      interactiveSession(
        "roast",
        "alright, let's talk about what this agent thinks it's doing.",
        chalk.magenta
      );
      return;
    }

    try {
      const response = await connectToPouch("roast");
      console.log(chalk.magenta(`\n🦘 joey: ${response}\n`));
    } catch (err: any) {
      console.error(chalk.red(err.message));
      process.exit(1);
    }
  });

// --- marsupial chat ---
program
  .command("chat")
  .description("Chat with Joey while the agent works")
  .action(() => {
    interactiveSession(
      "chat",
      "hey, i'm here. the agent's doing its thing in the other terminal.",
      chalk.cyan
    );
  });

// --- marsupial status ---
program
  .command("status")
  .description("Check if a pouch is running and see stats")
  .action(async () => {
    const pidFile = path.join(os.tmpdir(), "marsupial.pid");
    if (!fs.existsSync(pidFile)) {
      console.log(chalk.dim("No marsupial pouch is running."));
      process.exit(0);
    }

    // Check if the process is actually alive
    const pidData = JSON.parse(fs.readFileSync(pidFile, "utf-8"));
    try {
      process.kill(pidData.pid, 0); // Signal 0 = check if alive
    } catch {
      // Process is dead — clean up stale PID file
      fs.unlinkSync(pidFile);
      console.log(chalk.dim("No marsupial pouch is running. (cleaned up stale PID file)"));
      process.exit(0);
    }

    try {
      const raw = await connectToPouch("status");
      const status = JSON.parse(raw);

      const uptime = formatUptime(status.uptimeSeconds);
      const bufferPct = Math.round((status.bufferTokens / status.bufferCapacity) * 100);

      console.log(chalk.green("\n🦘 marsupial pouch is running\n"));
      console.log(`  ${chalk.bold("Command:")}    ${status.command} ${status.args.join(" ")}`);
      console.log(`  ${chalk.bold("PID:")}        ${status.pid}`);
      console.log(`  ${chalk.bold("Uptime:")}     ${uptime}`);
      console.log(`  ${chalk.bold("Buffer:")}     ${status.bufferTokens}/${status.bufferCapacity} tokens (${bufferPct}%)`);
      console.log();
      console.log(`  ${chalk.bold("Flinch triggers:")}`);
      console.log(`    Loop:     ${status.flinchTriggers.loop}`);
      console.log(`    Panic:    ${status.flinchTriggers.panic}`);
      console.log(`    Yapping:  ${status.flinchTriggers.yapping}`);
      console.log(`    Stall:    ${status.flinchTriggers.stall}`);
      console.log();
    } catch (err: any) {
      console.error(chalk.red(err.message));
      process.exit(1);
    }
  });

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  const remainMins = mins % 60;
  return `${hours}h ${remainMins}m`;
}

// --- marsupial replay ---
program
  .command("replay")
  .description("Replay a recorded session")
  .argument("<file>", "Path to the JSONL recording file")
  .option("--speed <n>", "Playback speed multiplier", "1")
  .action(async (file: string, opts) => {
    try {
      await replay({ filePath: file, speed: parseFloat(opts.speed) });
    } catch (err: any) {
      console.error(chalk.red(err.message));
      process.exit(1);
    }
  });

// --- marsupial init ---
program
  .command("init")
  .description("Generate a default .marsupial.yaml config file")
  .action(() => {
    const configPath = path.join(process.cwd(), ".marsupial.yaml");
    if (fs.existsSync(configPath)) {
      console.error(chalk.yellow(".marsupial.yaml already exists in this directory."));
      process.exit(1);
    }

    fs.writeFileSync(configPath, generateDefaultConfig(), "utf-8");
    console.log(chalk.green(`Created .marsupial.yaml in ${process.cwd()}`));
  });

program.parse();

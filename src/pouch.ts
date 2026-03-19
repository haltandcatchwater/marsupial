/**
 * Pouch — the PTY wrapper and orchestration layer.
 *
 * Spawns the target agent inside a pseudo-terminal, splits the
 * output stream into passthrough (user sees it) and the ring buffer
 * (Joey watches it), and runs the flinch heuristic tracker.
 *
 * Manages two-track memory: chat history (Track A) is persisted and
 * lightweight. The PTY ring buffer (Track B) is only injected into
 * Groq calls when PouchMemory determines it's needed.
 *
 * Exposes a Unix domain socket (or named pipe on Windows) for
 * the CLI commands (explain, chat, roast) to connect to.
 */

import * as pty from "node-pty";
import * as net from "node:net";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import chalk from "chalk";
import { RingBuffer } from "./ring-buffer.js";
import { Flinch } from "./flinch.js";
import { Joey } from "./joey.js";
import { GroqClient } from "./groq-client.js";
import { PouchMemory } from "./pouch-memory.js";
import { sanitize } from "./sanitize.js";
import type { MarsupialConfig } from "./config.js";
import type { TriggerEvent } from "./flinch.js";

export interface PouchOptions {
  command: string;
  args: string[];
  groqApiKey: string;
  config: MarsupialConfig;
  record?: string; // path to full recording file
}

export class Pouch {
  private ptyProcess: pty.IPty | null = null;
  private ringBuffer: RingBuffer;
  private flinch: Flinch;
  private joey: Joey;
  private memory: PouchMemory;
  private server: net.Server | null = null;
  private socketPath: string;
  private recordStream: fs.WriteStream | null = null;
  private startTime: number = Date.now();

  constructor(private options: PouchOptions) {
    const cfg = options.config;
    this.ringBuffer = new RingBuffer(cfg.bufferTokens);
    const groqClient = new GroqClient({ apiKey: options.groqApiKey });
    this.joey = new Joey(groqClient, cfg.model);
    this.memory = new PouchMemory();

    this.flinch = new Flinch((event: TriggerEvent) => {
      this.handlePunch(event);
    }, cfg.flinch);

    // Socket path for IPC
    this.socketPath =
      os.platform() === "win32"
        ? `\\\\.\\pipe\\marsupial-${process.pid}`
        : path.join(os.tmpdir(), `marsupial-${process.pid}.sock`);
  }

  async start(): Promise<void> {
    this.startTime = Date.now();

    // Fresh session — reset chat history
    this.memory.reset();

    // Optional full recording
    if (this.options.record) {
      this.recordStream = fs.createWriteStream(this.options.record, {
        flags: "a",
      });
    }

    // Spawn the agent in a PTY
    this.ptyProcess = pty.spawn(this.options.command, this.options.args, {
      name: "xterm-256color",
      cols: process.stdout.columns || 120,
      rows: process.stdout.rows || 30,
      cwd: process.cwd(),
      env: process.env as Record<string, string>,
    });

    // Handle terminal resize
    process.stdout.on("resize", () => {
      this.ptyProcess?.resize(
        process.stdout.columns || 120,
        process.stdout.rows || 30
      );
    });

    // Split stream: passthrough to terminal + ring buffer + flinch
    this.ptyProcess.onData((data: string) => {
      // 1. Passthrough — user sees raw output (colors, spinners, etc.)
      process.stdout.write(data);

      // 2. Sanitize for Joey: strip ANSI + coalesce carriage returns
      const clean = sanitize(data);

      // 3. Ring buffer — Joey's rolling context (clean text only)
      this.ringBuffer.write(clean);

      // 4. Flinch — local heuristic tripwires (clean text only)
      this.flinch.ingest(clean);

      // 5. Optional full recording — JSONL with relative timestamps
      if (this.recordStream) {
        const entry = JSON.stringify({
          t: Date.now() - this.startTime,
          d: data,
        });
        this.recordStream.write(entry + "\n");
      }
    });

    // Pipe user input to the PTY
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.on("data", (data: Buffer) => {
      this.ptyProcess?.write(data.toString());
    });

    // Handle agent exit
    this.ptyProcess.onExit(({ exitCode }) => {
      console.log(
        chalk.yellow(`\n🦘 joey: agent exited with code ${exitCode}`)
      );
      this.shutdown();
    });

    // Start IPC server for CLI commands
    this.startIPC();

    // Write PID file so CLI commands can find us
    const pidFile = path.join(os.tmpdir(), "marsupial.pid");
    fs.writeFileSync(
      pidFile,
      JSON.stringify({
        pid: process.pid,
        socketPath: this.socketPath,
      })
    );

    // Crash-safe socket cleanup — catch unhandled errors
    process.on("uncaughtException", (err) => {
      console.error(chalk.red(`\n🦘 joey: crashed hard — ${err.message}`));
      this.shutdown();
    });
    process.on("unhandledRejection", (reason) => {
      console.error(chalk.red(`\n🦘 joey: unhandled rejection — ${reason}`));
      this.shutdown();
    });

    console.log(
      chalk.green(
        "🦘 joey: riding along. i'll speak up if something smells off.\n"
      )
    );
  }

  private startIPC(): void {
    // Clean up stale socket
    if (os.platform() !== "win32" && fs.existsSync(this.socketPath)) {
      fs.unlinkSync(this.socketPath);
    }

    this.server = net.createServer((conn) => {
      let data = "";
      conn.on("data", (chunk) => {
        data += chunk.toString();
      });
      conn.on("end", async () => {
        try {
          const request = JSON.parse(data);
          const response = await this.handleRequest(request);
          conn.end(JSON.stringify({ ok: true, response }));
        } catch (err) {
          conn.end(
            JSON.stringify({
              ok: false,
              response: `(joey fumbled: ${err})`,
            })
          );
        }
      });
    });

    this.server.listen(this.socketPath);
  }

  /**
   * Route IPC requests with two-track context management.
   */
  private async handleRequest(request: {
    mode: string;
    message?: string;
  }): Promise<string> {
    const snapshot = this.ringBuffer.snapshot();

    switch (request.mode) {
      // Explain and roast are one-shot — always get the full buffer
      case "explain":
      case "roast":
        return this.joey.ask(request.mode, snapshot, request.message);

      // Status — no LLM call, just local state
      case "status":
        return JSON.stringify(this.getStatus());

      // Chat uses two-track memory
      case "chat": {
        const userMessage = request.message ?? "";

        // Track A: record the user message
        this.memory.addUserMessage(userMessage);

        // Routing decision: does this message need the live buffer?
        const needsContext = this.memory.needsAgentContext(userMessage);

        // Assemble and dispatch
        const history = this.memory.getRecentHistory(10);
        const response = await this.joey.chat(
          // Don't include the message we just added — it's passed separately
          history.slice(0, -1),
          userMessage,
          needsContext ? snapshot : null,
          needsContext
        );

        // Track A: record Joey's response
        this.memory.addAssistantMessage(response);

        return response;
      }

      default:
        return `(joey doesn't know what "${request.mode}" means)`;
    }
  }

  private getStatus() {
    return {
      running: true,
      pid: process.pid,
      command: this.options.command,
      args: this.options.args,
      uptimeSeconds: Math.round((Date.now() - this.startTime) / 1000),
      bufferTokens: this.ringBuffer.approxTokens,
      bufferCapacity: this.options.config.bufferTokens,
      flinchTriggers: this.flinch.getCounts(),
    };
  }

  /**
   * Handle a flinch trigger — dispatch to Groq and persist the punch.
   */
  private async handlePunch(event: TriggerEvent): Promise<void> {
    try {
      const snapshot = this.ringBuffer.snapshot();
      const punch = await this.joey.ask("punch", snapshot, undefined, event);
      if (punch && punch !== "(joey went quiet)") {
        // Print the punch to the user's terminal
        process.stdout.write(
          chalk.hex("#FF6B35")(`\n🥊 joey: ${punch}\n`)
        );

        // Persist to chat history so Joey remembers throwing it
        this.memory.addPunch(punch);
      }
    } catch {
      // Swallow errors — punches are best-effort
    }
  }

  shutdown(): void {
    this.flinch.destroy();
    this.recordStream?.end();
    this.server?.close();
    this.ptyProcess?.kill();

    // Clean up PID file
    const pidFile = path.join(os.tmpdir(), "marsupial.pid");
    if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile);

    // Clean up socket
    if (os.platform() !== "win32" && fs.existsSync(this.socketPath)) {
      fs.unlinkSync(this.socketPath);
    }

    process.exit(0);
  }
}

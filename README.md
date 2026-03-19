# marsupial

Ride along with your agent. Joey watches from inside the pouch.

Marsupial wraps your AI coding agent in a PTY and gives you **Joey** — a fast, opinionated companion that monitors the agent's work, throws punches when something goes wrong, and keeps you company while you wait.

Powered by [Groq](https://groq.com) for sub-second inference.

## Install

```bash
npm install -g marsupial
```

Requires Node.js >= 20 and a [Groq API key](https://console.groq.com).

```bash
export GROQ_API_KEY=your_key_here
```

## Quick Start

```bash
# Wrap any agent in the pouch
marsupial watch -- claude

# From another terminal:
marsupial explain          # What's the agent doing right now?
marsupial chat             # Hang out with Joey while you wait
marsupial roast            # Get Joey's unfiltered take
marsupial roast -i         # Interactive roast session
marsupial status           # Buffer utilization, uptime, trigger counts
```

## Modes

### `marsupial watch -- <command>`

Wraps the target command in a pseudo-terminal. Output passes through to your terminal normally — marsupial is invisible until Joey speaks up.

```bash
marsupial watch -- claude
marsupial watch --record session.jsonl -- claude
marsupial watch --model llama-3.1-8b-instant -- npm run dev
```

Options:
- `--record <path>` — Record the full session to a JSONL file
- `--model <model>` — Groq model for Joey (default: `llama-3.3-70b-versatile`)
- `--tokens <n>` — Ring buffer token budget (default: `4000`)

### `marsupial explain`

One-shot status report. Joey reads the last ~4,000 tokens of agent output and tells you exactly what's happening.

### `marsupial chat`

Interactive companion mode. Joey knows what the agent is doing in the background but can talk about anything. Context-aware — if you ask about the agent, Joey injects the live buffer. If you're just chatting, it stays lightweight (~300 tokens per call).

### `marsupial roast`

Joey roasts the agent's work. Add `-i` for an interactive session where you can ask follow-ups.

### `marsupial status`

Shows whether a pouch is running, uptime, buffer utilization, and how many times each flinch trigger has fired.

### `marsupial replay <file>`

Replays a recorded session at real speed or accelerated.

```bash
marsupial replay session.jsonl --speed 4
```

## Punches

Joey doesn't just wait to be asked. When local heuristics detect trouble, Joey throws a punch to your terminal unprompted:

```
🥊 joey: your agent just edited auth.ts for the third time — it's rewriting the same guard clause in circles.
```

Punches fire on four triggers:

| Trigger | What it detects |
|---------|----------------|
| **Loop** | Same file targeted 3+ times in 2 minutes |
| **Panic** | 3+ error keywords in 30 seconds |
| **Yapping** | 300+ lines of output without a command |
| **Stall** | 2 minutes of silence |

No LLM calls are made unless a trigger fires. Joey has a good ear for trouble, not an expensive stare.

## Configuration

Generate a default config:

```bash
marsupial init
```

This creates `.marsupial.yaml` in the current directory:

```yaml
model: llama-3.3-70b-versatile
api_key_env: GROQ_API_KEY
buffer_tokens: 4000

flinch:
  loop_threshold: 3
  loop_window_seconds: 120
  panic_threshold: 3
  panic_window_seconds: 30
  yap_line_threshold: 300
  stall_seconds: 120
  cooldown_seconds: 60
```

Config is loaded from (highest priority first):
1. CLI flags
2. `.marsupial.yaml` in the current directory
3. `~/.marsupial.yaml` in your home directory
4. Built-in defaults

## Architecture

```
┌─────────────────────────────────────────────────┐
│  marsupial watch -- claude                      │
│                                                 │
│  ┌──────────┐    ┌────────────┐    ┌─────────┐  │
│  │  node-pty │───▶│ sanitize   │───▶│  ring   │  │
│  │  (agent)  │    │ (ANSI +CR) │    │ buffer  │  │
│  └────┬─────┘    └────────────┘    └────┬────┘  │
│       │                                 │       │
│       ▼                                 ▼       │
│  ┌─────────┐    ┌──────────┐     ┌──────────┐  │
│  │ terminal │    │  flinch  │────▶│   joey   │  │
│  │ (user)   │    │ (local)  │     │  (groq)  │  │
│  └──────────┘    └──────────┘     └──────────┘  │
│                                        │        │
│                                   ┌────▼─────┐  │
│                                   │  IPC     │  │
│                                   │  socket  │  │
│                                   └────┬─────┘  │
└────────────────────────────────────────┼────────┘
                                         │
              marsupial explain/chat/roast/status
```

## License

MIT

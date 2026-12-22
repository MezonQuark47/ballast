// Thinks with Claude Code instead of the API, on the plan of whoever is signed in on this computer.
// That is meant for a treasury of your own. An agent that works for other people needs an API key.
// Claude Code gets the three tools of a visit and nothing else: no files, no commands, no keys, and none of its user's own instructions.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { createMcpHandler, fromJsonSchema, McpServer, type JsonSchemaType } from "@modelcontextprotocol/server";
import { AGENT_SYSTEM, AGENT_TOOLS, EFFORT, MODEL, task, toolbox, type Think } from "../src/lib/treasurer.ts";

const MINUTES = 5;

/** The program and the arguments that always come first. */
export type Program = [file: string, ...args: string[]];

/** On Windows npm puts only a script on the path, and a script needs a shell. The program itself lies next to it. */
function installed(): Program {
  if (process.platform !== "win32") return ["claude"];
  const files = ["claude.exe", "node_modules/@anthropic-ai/claude-code/bin/claude.exe"];
  const places = (process.env.PATH ?? "").split(delimiter).flatMap((dir) => files.map((file) => join(dir, file)));
  return [places.find((path) => existsSync(path)) ?? "claude.exe"];
}

/** Keys stay with the agent. Without an Anthropic key in sight, Claude Code uses its own sign-in. */
function environment(): NodeJS.ProcessEnv {
  const plain = Object.entries(process.env).filter(([name]) => !/KEY|SECRET|^ANTHROPIC/i.test(name));
  const quiet = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1" };
  return { ...Object.fromEntries(plain), ...quiet } as unknown as NodeJS.ProcessEnv;
}

/** Runs Claude Code and reads the JSON it prints. After a failure it usually still prints what went wrong. */
async function run<T>([file, ...first]: Program, args: string[], input = ""): Promise<T> {
  const running = promisify(execFile)(file, [...first, ...args], { cwd: tmpdir(), env: environment(), timeout: MINUTES * 60_000, maxBuffer: 1 << 24 });
  running.child.stdin?.on("error", () => {}).end(input); // it may be gone before it has read everything
  const { stdout } = await running.catch((e: { code?: unknown; killed?: boolean; stdout?: string }) => {
    if (e.code === "ENOENT") throw new Error("Claude Code is not installed on this computer.");
    if (e.killed) throw new Error(`Claude Code took longer than ${MINUTES} minutes.`);
    return { stdout: e.stdout ?? "" };
  });
  try {
    return JSON.parse(stdout) as T;
  } catch {
    throw new Error("Claude Code gave no answer.");
  }
}

/** The plan that pays for the thinking. Without one it would be billed by the token, so that is refused. Asking is free. */
export async function plan(program = installed()): Promise<string> {
  const s = await run<{ loggedIn?: boolean; subscriptionType?: string | null }>(program, ["auth", "status"]);
  if (!s.loggedIn) throw new Error("Claude Code is not signed in. Start claude, sign in with your plan and try again.");
  if (!s.subscriptionType) throw new Error("Claude Code is signed in without a Claude plan, so thinking would be billed by the token.");
  return s.subscriptionType;
}

/** Opens the tools to this computer only, at an address nobody can guess, for as long as one visit lasts. */
async function open(box: ReturnType<typeof toolbox>) {
  const mcp = createMcpHandler(() => {
    const server = new McpServer({ name: "treasury", version: "1.0.0" });
    for (const t of AGENT_TOOLS) {
      server.registerTool(t.name, { description: t.description, inputSchema: fromJsonSchema(t.input_schema as JsonSchemaType) }, async (input) => {
        const { text, failed } = await box.use(t.name, input);
        return { content: [{ type: "text", text }], isError: failed };
      });
    }
    return server;
  });
  const path = `/${randomUUID()}`;
  const http = createServer(async (req, res) => {
    if (req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const body = parts.length ? Buffer.concat(parts) : undefined;
    const answer = await mcp.fetch(new Request(`http://127.0.0.1${path}`, { method: req.method, headers: req.headers as Record<string, string>, body }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((ready) => http.listen(0, "127.0.0.1", ready));
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}${path}`,
    close: () => { http.close(); http.closeAllConnections(); },
  };
}

type Said = {
  is_error: boolean;
  result?: string;
  num_turns: number;
  usage: { input_tokens: number; cache_creation_input_tokens: number; cache_read_input_tokens: number; output_tokens: number };
};
const NOTHING = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };

export function withClaudeCode(program = installed()): Think {
  return async (live, p, recent, senses) => {
    await plan(program);
    const box = toolbox(p.after, senses);
    const { url, close } = await open(box);
    const args = [
      "-p", "--output-format", "json", "--model", MODEL, "--effort", EFFORT, "--system-prompt", AGENT_SYSTEM,
      "--mcp-config", JSON.stringify({ mcpServers: { treasury: { type: "http", url } } }), "--strict-mcp-config",
      "--tools", "", "--allowedTools", "mcp__treasury__*", "--permission-prompts", "none",
      "--restricted", "--disable-slash-commands", "--no-session-persistence", "--max-turns", "20",
    ];
    try {
      const said = await run<Said>(program, args, task(live, p, recent))
        .catch((e: Error): Said => ({ is_error: true, result: e.message, num_turns: 0, usage: NOTHING }));
      // A decision counts from the moment it was accepted, whatever happened to Claude Code afterwards.
      if (!box.decided) throw new Error(said.is_error && said.result ? said.result : "The model did not reach a decision.");
      const u = said.usage;
      return {
        ...box.decided, model: MODEL,
        usage: { calls: said.num_turns, input: u.input_tokens + u.cache_creation_input_tokens, cached: u.cache_read_input_tokens, output: u.output_tokens },
      };
    } finally {
      close();
    }
  };
}

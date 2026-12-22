// Gets a private key from the environment, or asks for it without showing it.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import type { Hex } from "viem";

export function parseKey(text: string): Hex {
  const hex = text.trim().replace(/^["']|["']$/g, "").replace(/^0x/i, "");
  if (/^[0-9a-f]{64}$/i.test(hex)) return `0x${hex}`;
  if (/^[0-9a-f]{40}$/i.test(hex)) throw new Error("That is the wallet address. The private key is longer: 64 characters.");
  if (hex.split(/\s+/).length >= 12) throw new Error("That is a recovery phrase. Export the private key of the test account instead.");
  throw new Error(`A private key has 64 characters (0-9, a-f). This one has ${hex.length}.`);
}

/** Reads one line and prints a star per character, so a failed paste is visible. */
function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, next) => next() });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: true });
  let shown = 0;
  const stars = () => {
    const n = rl.line.length;
    if (n > shown) process.stdout.write("*".repeat(n - shown));
    if (n < shown) process.stdout.write("\b \b".repeat(shown - n));
    shown = n;
  };
  process.stdin.on("keypress", stars);
  return new Promise<string>((resolve, reject) => {
    rl.once("SIGINT", () => reject(new Error("Cancelled. Nothing was sent.")));
    rl.question("", resolve);
  }).finally(() => {
    process.stdin.off("keypress", stars);
    rl.close();
    process.stdout.write("\n");
  });
}

export async function readKey(name: string, report: (text: string) => void = console.log, whose = "the test wallet's"): Promise<Hex> {
  const saved = process.env[name];
  if (saved) return parseKey(saved);
  if (!process.stdin.isTTY) throw new Error(`Set ${name}`);
  console.log(`Paste ${whose} private key, then press Enter. Right-click pastes if Ctrl+V does not.`);
  for (let left = 4; ; left--) {
    const answer = await askHidden("Private key: ");
    try {
      return parseKey(answer);
    } catch (e) {
      if (left === 0) throw e;
      report((e as Error).message + " Try again.");
    }
  }
}

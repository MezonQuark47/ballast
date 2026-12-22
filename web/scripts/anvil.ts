// A local chain that looks like Atlantic: starts Anvil, adds Multicall3 and gives access to time and play money.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createTestClient, createWalletClient, http, publicActions, type Hex } from "viem";
import { atlantic, pharos } from "../src/lib/chains.ts";

/** Anvil's well-known test keys. They are public and worth nothing. */
export const OWNER_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
export const AGENT_KEY: Hex = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

export async function startAnvil(port = 8545, chainId: number = atlantic.id, args: string[] = []) {
  const url = `http://127.0.0.1:${port}`;
  const windows = fileURLToPath(new URL("../../contracts/node_modules/@foundry-rs/anvil-win32-amd64/bin/anvil.exe", import.meta.url));
  const exe = existsSync(windows) ? windows : "anvil";
  const child: ChildProcess = spawn(exe, ["--port", String(port), "--chain-id", String(chainId), "--block-time", "1", "--silent", ...args], { stdio: "ignore" });
  const transport = http(url, { timeout: 60_000 });
  const chain = createTestClient({ mode: "anvil", chain: atlantic, transport, pollingInterval: 200 }).extend(publicActions);
  const up = () => fetch(url, { method: "POST", body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}', headers: { "content-type": "application/json" } }).then((r) => r.ok, () => false);
  for (let i = 0; !await up(); i++) {
    if (child.exitCode !== null || i > 150) throw new Error("Anvil did not start");
    await new Promise((r) => setTimeout(r, 200));
  }
  const multicall = atlantic.contracts.multicall3.address;
  if (!await chain.getCode({ address: multicall })) {
    const code = await createPublicClient({ chain: pharos, transport: http() }).getCode({ address: multicall });
    await chain.setCode({ address: multicall, bytecode: code! });
  }
  return { url, chain, wallet: createWalletClient({ chain: atlantic, transport }), stop: () => child.kill() };
}

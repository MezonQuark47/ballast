// Puts Multicall3 on a fresh local Anvil chain, which the app and agent rely on.
import { createPublicClient, http } from "viem";
import { pharos } from "../src/lib/chains.ts";

const address = pharos.contracts.multicall3.address;
const code = await createPublicClient({ chain: pharos, transport: http() }).getCode({ address });
const res = await fetch("http://127.0.0.1:8545", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_setCode", params: [address, code] }),
});
console.log("multicall3", (await res.json()).error ?? "ready");

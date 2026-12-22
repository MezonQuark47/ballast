// A small server for other programs on this computer.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** Answers on this computer only, at an address nobody can guess. */
export async function serveHere(answer: (request: Request) => Promise<Response>): Promise<{ url: string; close: () => void }> {
  const path = `/${randomUUID()}`;
  const server = createServer(async (req, res) => {
    if (req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const body = parts.length ? Buffer.concat(parts) : undefined;
    const reply = await answer(new Request(`http://127.0.0.1${path}`, { method: req.method, headers: req.headers as Record<string, string>, body }))
      .catch((e: Error) => Response.json({ error: e.message }, { status: 500 }));
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    if (reply.body) for await (const part of reply.body as unknown as AsyncIterable<Uint8Array>) res.write(part);
    res.end();
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
    close: () => { server.close(); server.closeAllConnections(); },
  };
}

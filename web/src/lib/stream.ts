import Anthropic from "@anthropic-ai/sdk";

/** Sends events to the browser as they happen, one JSON object per line. */
export function lines(run: (send: (event: object) => void) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (event: object) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          open = false; // the visitor left
        }
      };
      try {
        await run(send);
      } catch (e) {
        console.error(e);
        send({ type: "error", text: e instanceof Anthropic.APIError ? "The model is not available right now. Try again in a minute." : "Something went wrong on our side. Try again in a minute." });
      }
      if (open) controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}

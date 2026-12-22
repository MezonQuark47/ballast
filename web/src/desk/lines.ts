/** Posts JSON and gives the answer's lines as they arrive. A refusal comes back as one error event. */
export async function* postLines<T extends { type: string }>(url: string, body: unknown, signal: AbortSignal): AsyncGenerator<T | { type: "error"; text: string }> {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!response.ok || !response.body) {
    const { error } = await response.json().catch(() => ({})) as { error?: string };
    yield { type: "error", text: error ?? "The site did not answer. Try again in a minute." };
    return;
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    const parts = (rest + (value ?? "")).split("\n");
    rest = done ? "" : parts.pop()!;
    for (const line of parts) if (line) yield JSON.parse(line) as T;
    if (done) return;
  }
}

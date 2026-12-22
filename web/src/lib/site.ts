// What the front page knows about the chain. Each answer is kept for about a minute, so visitors do not cost requests.
// `stale` is five minutes because Next leaves anything shorter out of the page it loads ahead of a click.
import { cacheLife } from "next/cache";
import { deployment } from "./deployment.ts";
import { example } from "./example.ts";
import { chain } from "./server.ts";
import { readDecisions, readTreasury } from "./treasury.ts";
import { readWatch } from "./watch.ts";

/** The demo company as it stands on chain, or worked out on paper while the chain cannot be read. */
export async function demoNow() {
  "use cache";
  cacheLife({ stale: 300, revalidate: 60, expire: 86_400 });
  try {
    const [facts, decisions] = await Promise.all([readTreasury(chain, deployment, deployment.demo!), readDecisions(chain, deployment.demo!, 6)]);
    return { live: true, facts, decisions };
  } catch {
    return { live: false, facts: example(Math.floor(Date.now() / 1000)), decisions: [] };
  }
}

export async function mainnetNow() {
  "use cache";
  cacheLife({ stale: 300, revalidate: 120, expire: 86_400 });
  return readWatch().catch(() => null);
}

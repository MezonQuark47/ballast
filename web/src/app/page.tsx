import { ATTEMPTS, type AttemptId } from "@/lib/attempts";
import { demoNow, mainnetNow } from "@/lib/site";
import { Agents } from "@/site/Agents";
import { Break } from "@/site/Break";
import { Dawn } from "@/site/Dawn";
import { Decides } from "@/site/Decides";
import { Hero } from "@/site/Hero";
import { Mainnet } from "@/site/Mainnet";
import { Tide } from "@/site/Tide";
import { Under } from "@/site/Under";

export default async function Home() {
  const [demo, watch] = await Promise.all([demoNow(), mainnetNow()]);
  const orders = (Object.keys(ATTEMPTS) as AttemptId[]).map((id) => ({ id, order: ATTEMPTS[id].order, code: ATTEMPTS[id].code(demo.facts) }));
  return (
    <main>
      <Hero />
      <Under facts={demo.facts} live={demo.live} />
      <Decides {...demo} />
      <Break orders={orders} facts={demo.facts} live={demo.live} />
      <Tide />
      <Mainnet watch={watch} />
      <Agents facts={demo.facts} />
      <Dawn />
    </main>
  );
}

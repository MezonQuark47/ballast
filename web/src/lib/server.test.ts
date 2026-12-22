import { test } from "node:test";
import assert from "node:assert/strict";
import { fromHere } from "./server.ts";

test("only a page on this computer counts as here", () => {
  const good = { host: "localhost:3000", "sec-fetch-site": "same-origin", "x-forwarded-for": "::ffff:127.0.0.1" };
  const here = (over: Record<string, string>) => fromHere(new Headers({ ...good, ...over }));
  assert.equal(here({}), true);
  assert.equal(here({ host: "127.0.0.1:3000", "x-forwarded-for": "::1" }), true);
  assert.equal(here({ host: "ballast.example" }), false);
  assert.equal(here({ host: "localhost.example:3000" }), false);
  assert.equal(here({ "sec-fetch-site": "cross-site" }), false);
  assert.equal(here({ "x-forwarded-for": "203.0.113.9, 127.0.0.1" }), false);
  assert.equal(fromHere(new Headers({ host: "localhost:3000" })), false);
});

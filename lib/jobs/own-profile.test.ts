import { test } from "node:test";
import assert from "node:assert/strict";
import F from "../apply/facts.js";
import E from "../apply/engine.js";
import { blankFacts, hydrateFacts, ownerLeftovers, STARTER_GROUPS, storeFacts, type Facts } from "./facts.ts";
import { fieldsForTracks } from "../learn/books.ts";

const seed = F as unknown as Facts;

test("a new account gets no headline, summary or skill headings written for the owner", () => {
  const b = blankFacts(seed);
  for (const t of Object.values(b.tracks)) assert.equal(t.title, "");
  assert.deepEqual(b.skills.map((g) => g.group), STARTER_GROUPS);
  assert.doesNotMatch(JSON.stringify(b), /CPACC|Shopify, React|Accessibility standards/);
});

test("an account made from the old template has the owner's headlines and headings cleared", () => {
  const old = storeFacts({ ...blankFacts(seed), tracks: seed.tracks, skills: seed.skills.map((g) => ({ group: g.group, items: [] })) });
  const fixed = ownerLeftovers(old, seed);
  assert.ok(fixed);
  assert.ok(Object.values(fixed.tracks).every((t) => t.title === ""));
  assert.deepEqual(fixed.skills.map((g) => g.group), STARTER_GROUPS);
  assert.equal(ownerLeftovers(fixed, seed), null, "runs once");
});

test("headlines someone wrote themselves are kept", () => {
  const mine = storeFacts(blankFacts(seed));
  mine.tracks.design.title = "Graphic Designer";
  assert.equal(ownerLeftovers(mine, seed), null);
});

test("a CV for someone without a headline never borrows the owner's", () => {
  const f = hydrateFacts(storeFacts(blankFacts(seed)));
  f.person.name = "Ada Example";
  const a = E.analyze("Virtual Assistant\nManage calendars and email for a busy founder.", f);
  const cv = E.makeCV(a, { jd: "", company: "Acme", role: "Virtual Assistant", why: "" }, f) as string;
  assert.doesNotMatch(cv, /CPACC|Accessibility Engineer|Front-End Developer/);
});

test("Books follows your own job titles", () => {
  const all = ["accessibility", "frontend", "design", "software", "general"];
  assert.deepEqual(fieldsForTracks(all, ["Virtual Assistant", "Graphic Designer"]), ["design", "career"]);
  assert.deepEqual(fieldsForTracks(all, ["IT Support Engineer", "Frontend Web Developer"]), ["frontend", "software", "career"]);
  assert.ok(fieldsForTracks(all).includes("accessibility"));
});

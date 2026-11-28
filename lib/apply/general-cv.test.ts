import { test } from "node:test";
import assert from "node:assert/strict";
import F from "./facts.js";
import { draftApplication, generalCvName } from "./compose.ts";
import type { Facts } from "../jobs/facts.ts";

const facts = F as unknown as Facts;

test("the general CV keeps your own upload's file name", () => {
  assert.equal(generalCvName(facts, "abc/1732000000000-Bryan-Onyenghan-CV-2026.pdf"), "Bryan-Onyenghan-CV-2026.pdf");
});

test("with no upload, the general CV is named for you, not for a company", () => {
  const name = generalCvName(facts);
  assert.match(name, /^[A-Za-z0-9-]+-CV\.pdf$/);
  assert.doesNotMatch(name, /application|Paystack|Acme/i);
});

test("a CV made with no job names no company and no role from another post", () => {
  const tailored = draftApplication({ title: "Frontend Developer", company: "Kola Pay", description: "React and Next.js at Kola Pay" }, facts, "");
  const general = draftApplication({ title: "", company: "", description: "" }, facts, "");
  assert.match(tailored.cv, /Kola Pay|Frontend/);
  assert.doesNotMatch(general.cv, /Kola Pay/);
  assert.ok(general.cv.includes(facts.person.name));
});

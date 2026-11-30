import { test } from "node:test";
import assert from "node:assert/strict";
import F from "./facts.js";
import M from "../../extension/match.js";
import { buildAnswerPrompt, cleanAnswer, isOpenQuestion, writeAnswers } from "./answers.ts";
import { countShapes, nextShape } from "./compose.ts";
import type { Facts } from "../jobs/facts.ts";

const facts = F as unknown as Facts;

test("open questions get answers; pay, visa and identity questions stay for you", () => {
  assert.equal(isOpenQuestion("Why do you want to work at Acme?"), true);
  assert.equal(isOpenQuestion("Tell us about a project you're proud of"), true);
  assert.equal(isOpenQuestion("What are your salary expectations?"), false);
  assert.equal(isOpenQuestion("Will you now or in the future require visa sponsorship?"), false);
  assert.equal(isOpenQuestion("How did you hear about us?"), false);
  assert.equal(isOpenQuestion("First name"), false);
});

test("the extension and the CRM use the same rule for which questions get answers", () => {
  for (const q of ["Why do you want to work at Acme?", "What are your salary expectations?", "Describe your experience with React", "Gender"]) assert.equal(M.isOpenQuestion(q), isOpenQuestion(q), q);
});

test("answers with gaps, or long answers in one-line boxes, are dropped", () => {
  assert.equal(cleanAnswer("I worked at [company].", true), "");
  assert.equal(cleanAnswer("Line one\nLine two", false), "");
  assert.equal(cleanAnswer("I test with a screen reader.", false), "I test with a screen reader.");
});

test("the prompt carries the profile and the job, and asks for JSON in order", () => {
  const { system, user } = buildAnswerPrompt({ title: "Frontend Engineer", company: "Acme", description: "React" }, facts, [{ q: "Why Acme?", long: true }]);
  assert.match(system, /ONLY facts/);
  assert.match(user, /Frontend Engineer at Acme/);
  assert.match(user, /1\. \[long box\] Why Acme\?/);
});

test("answers come back in question order, and sensitive questions are never sent", async () => {
  let sent = "";
  const fetcher = (async (_url: string, init: { body: string }) => {
    sent = init.body;
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"answers": ["Because of your mission.", "I built an accessible checkout."]}' } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const out = await writeAnswers(null, facts, [{ q: "Why do you want this job?", long: true }, { q: "What is your expected salary?", long: false }, { q: "Describe a project you're proud of", long: true }], [{ name: "t", baseUrl: "https://x.test", apiKey: "k", model: "m" }], fetcher);
  assert.doesNotMatch(sent, /salary/);
  assert.deepEqual(out.map((x) => x.q), ["Why do you want this job?", "Describe a project you're proud of"]);
});

test("letter formats rotate to the one with the fewest sends, and replies are counted per format", () => {
  const counts = countShapes([
    { status: "applied", shape: "note" },
    { status: "replied", shape: "note" },
    { status: "no_reply", shape: "short" },
    { status: "interview", shape: "classic" },
    { status: "rejected", shape: "classic" },
    { status: "applied", shape: null },
  ]);
  assert.deepEqual(counts.note, { sent: 2, replies: 1, positive: 1 });
  assert.deepEqual(counts.classic, { sent: 2, replies: 2, positive: 1 });
  assert.equal(counts.short.sent, 1);
  const shape = nextShape({ title: "Frontend Developer", company: "Acme", description: "React" }, facts, counts);
  assert.equal(shape, "short");
});

test("forms that ban AI answers are spotted, so no answer is written for you", () => {
  assert.ok(M.bansAi("During this application process I agree to use only my own words. I understand that plagiarism, the use of AI or other generated content will disqualify my application."));
  assert.ok(M.bansAi("Applications written with ChatGPT will not be accepted."));
  assert.ok(!M.bansAi("We build AI products for doctors. Tell us why you want to join."));
});

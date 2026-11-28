import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import F from "../apply/facts.js";
import { aiProviders, checkWhy, parseAnswer, rulesWhy, writeWhy, type Provider } from "../apply/ai.ts";
import { draftApplication, emailBody, employerNames, findReadCheck, followUps, hasReadLine, unnamed, withReadLine } from "../apply/compose.ts";
import type { Facts } from "../jobs/facts.ts";
import { cvPdf, pdfSafe } from "../pdf/cv.ts";
import { open, readKey, seal } from "./crypto.ts";
import { findContactEmail } from "./extract.ts";
import { isAutoReply, matchReply, snippet, suggestStage } from "./reply.ts";
import { DAILY_LIMIT, followUpTimes, guessZone, inWindow, nextWindow, sendBudget } from "./schedule.ts";

const facts = F as unknown as Facts;
const job = {
  title: "Frontend Engineer (Remote)",
  company: "Kola Pay",
  description:
    "Kola Pay helps market traders in Lagos take card payments. You will build our merchant dashboard in React and TypeScript, and make it work with screen readers. Send your CV to hiring@kolapay.com.",
};

test("finds the apply address and skips privacy, security and accommodation addresses", () => {
  assert.deepEqual(findContactEmail(job.description)?.email, "hiring@kolapay.com");
  assert.equal(findContactEmail("If you need an accommodation during interviews, email accommodations@forhims.com."), null);
  assert.equal(findContactEmail("Report a vulnerability to security@linear.app."), null);
  assert.equal(findContactEmail("Questions about your personal data? privacy@trmlabs.com"), null);
  assert.equal(findContactEmail("Apply here, or email support@clickup.com if the form breaks."), null);
  assert.equal(findContactEmail("Our office is at hello@acme.com."), null);
  assert.equal(findContactEmail("To request assistance with the application process, please email talentacquisition@workiva.com."), null);
  assert.equal(findContactEmail("To apply, email jobs@fueled.com with your portfolio.")?.email, "jobs@fueled.com");
});

test("guesses the employer's time zone from the location", () => {
  assert.equal(guessZone("USA only"), "America/New_York");
  assert.equal(guessZone("Remote - San Francisco, CA"), "America/Los_Angeles");
  assert.equal(guessZone("United Kingdom"), "Europe/London");
  assert.equal(guessZone("EMEA"), "Europe/Berlin");
  assert.equal(guessZone("Worldwide"), "Africa/Lagos");
});

test("sends only on weekdays 08:00 to 18:00 in the employer's zone", () => {
  const tueNoonNY = new Date("2026-10-20T16:00:00Z");
  assert.equal(inWindow(tueNoonNY, "America/New_York"), true);
  const tueNightNY = new Date("2026-10-21T02:00:00Z"); // 22:00 Tuesday in New York
  assert.equal(inWindow(tueNightNY, "America/New_York"), false);
  assert.equal(nextWindow(tueNightNY, "America/New_York").toISOString(), "2026-10-21T12:10:00.000Z");
  const satLagos = new Date("2026-10-24T10:00:00Z");
  assert.equal(nextWindow(satLagos, "Africa/Lagos").toISOString(), "2026-10-26T07:10:00.000Z");
});

test("follow-ups land 5 and 10 days later, inside the window", () => {
  const [a, b] = followUpTimes(new Date("2026-10-20T16:00:00Z"), "America/New_York");
  assert.equal(a.toISOString(), "2026-10-26T12:10:00.000Z"); // Sunday 25th moves to Monday
  assert.equal(b.toISOString(), "2026-10-30T16:00:00.000Z");
});

test("keeps to the daily limit and the gap between sends", () => {
  const now = new Date("2026-10-22T12:00:00Z");
  assert.deepEqual(sendBudget([], now), { ok: true });
  const r = sendBudget([new Date(now.getTime() - 5_000)], now);
  assert.equal(r.ok, false);
  const full = Array.from({ length: DAILY_LIMIT }, (_, i) => new Date(now.getTime() - (i + 1) * 60_000));
  const f = sendBudget(full, now);
  assert.equal(!f.ok && f.reason, "daily_limit");
});

test("reads replies: thread match, stage and auto-replies", () => {
  const sent = [{ id: "o1", messageId: "<abc@gmail.com>", toEmail: "hiring@kolapay.com" }];
  assert.equal(matchReply({ messageId: "x", from: "ada@kolapay.com", subject: "Re: hi", text: "", inReplyTo: "<abc@gmail.com>" }, sent)?.id, "o1");
  assert.equal(matchReply({ messageId: "x", from: "jane@kolapay.com", subject: "Your application", text: "" }, sent)?.id, "o1");
  assert.equal(matchReply({ messageId: "x", from: "friend@gmail.com", subject: "lunch", text: "" }, sent), null);
  assert.equal(suggestStage("Re: Application", "Could we schedule a call next week?"), "interview");
  assert.equal(suggestStage("Re: Application", "Unfortunately we decided to move forward with other candidates. We may call you later."), "closed");
  assert.equal(suggestStage("Re: Application", "Thanks, got it."), "replied");
  assert.equal(isAutoReply({ subject: "Automatic reply: Application", text: "" }), true);
  assert.equal(isAutoReply({ subject: "Re: Application", text: "Hi", autoSubmitted: "auto-replied" }), true);
  assert.equal(snippet("Sounds good!\n\nOn Tue, 20 Oct 2026, Bryan wrote:\n> old text"), "Sounds good!");
});

test("locks and unlocks the app password", () => {
  const key = randomBytes(32);
  const sealed = seal("abcd efgh ijkl mnop", key);
  assert.notEqual(sealed.ciphertext, "abcd efgh ijkl mnop");
  assert.equal(open(sealed, key), "abcd efgh ijkl mnop");
  assert.throws(() => open({ ...sealed, tag: randomBytes(16).toString("base64") }, key));
  assert.equal(readKey("short"), null);
  assert.equal(readKey(key.toString("base64"))?.length, 32);
});

test("the free provider goes first, the Gateway second", () => {
  const list = aiProviders({ FREE_AI_BASE_URL: "https://api.groq.com/openai/v1/", FREE_AI_API_KEY: "k", FREE_AI_MODEL: "openai/gpt-oss-20b", VERCEL_OIDC_TOKEN: "t" });
  assert.deepEqual(
    list.map((p) => p.name),
    ["free", "gateway"],
  );
  assert.equal(list[0].baseUrl, "https://api.groq.com/openai/v1");
  assert.equal(aiProviders({}).length, 0);
});

test("the fact check stops invented names, numbers and tools", () => {
  const ok = "I want to help Kola Pay make its merchant dashboard work for traders who use screen readers. My React and accessibility work fits what your post asks for.";
  assert.equal(checkWhy(ok, job, facts), "");
  assert.match(checkWhy("I want to help Kola Pay grow revenue by 40% for traders who use screen readers in their shops today.", job, facts), /number 40%/);
  assert.match(checkWhy("I want to help Kola Pay, which Stripe backs, serve traders who use screen readers in their shops every day.", job, facts), /"Stripe"/);
  const gap = facts.gaps[0];
  assert.match(checkWhy(`I want to help Kola Pay serve traders, and my ${gap} work fits the dashboard your post describes well.`, job, facts), /not used|not in the job post/);
  assert.match(checkWhy("I am passionate about helping Kola Pay serve traders who use screen readers in the busy markets of Lagos.", job, facts), /AI-sounding/);
});

test("parses the model's JSON even with extra text around it", () => {
  assert.deepEqual(parseAnswer('Sure! {"why": " Two  sentences. ", "manager": "Ada Obi"}'), { why: "Two sentences.", manager: "Ada Obi" });
  assert.equal(parseAnswer("no json"), null);
});

const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
const providers: Provider[] = [
  { name: "free", baseUrl: "https://free.test/v1", apiKey: "k", model: "m1" },
  { name: "gateway", baseUrl: "https://gw.test/v1", apiKey: "k", model: "m2" },
];

test("falls through to the next provider when one is out of credit", async () => {
  const good = '{"why": "I want to help Kola Pay make its merchant dashboard work for traders who use screen readers. My React and accessibility work fits what your post asks for.", "manager": ""}';
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    return url.startsWith("https://free.test") ? new Response("rate limited", { status: 429 }) : reply(good);
  }) as unknown as typeof fetch;
  const w = await writeWhy(job, facts, ["React", "Accessibility"], providers, fetcher);
  assert.equal(w.source, "ai");
  assert.match(w.provider!, /gateway/);
  assert.equal(calls.length, 2);
});

test("retries once with the failed check, then uses the plain sentence", async () => {
  const bad = '{"why": "I want to help Kola Pay grow 300% with my Kubernetes, Stripe and Salesforce work for traders across the country.", "manager": "Nobody Named"}';
  const bodies: string[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return reply(bad);
  }) as unknown as typeof fetch;
  const w = await writeWhy(job, facts, ["React"], [providers[1]], fetcher);
  assert.equal(w.source, "rules");
  assert.equal(bodies.length, 2);
  assert.match(bodies[1], /failed this check/);
  assert.equal(w.why, rulesWhy(job, ["React"]));
  assert.equal(w.manager, "");
});

test("with AI off, the plain sentence is used at no cost", async () => {
  const w = await writeWhy(job, facts, ["React"], [], (() => assert.fail("no call")) as unknown as typeof fetch);
  assert.equal(w.source, "rules");
});

test("drafts the full email: subject, letter body, CV and follow-ups", () => {
  const why = rulesWhy(job, ["React"]);
  const d = draftApplication(job, { ...facts, person: { ...facts.person, email: "bryanonyenghan@gmail.com" } }, why);
  assert.match(d.subject, /Frontend Engineer/);
  assert.match(d.subject, new RegExp(facts.person.name));
  assert.match(d.body, /^(Hi|Hello) Kola Pay team,/);
  assert.match(d.body, /My CV is attached\.\n\n(Warm regards|Best regards|Thank you|Best),/);
  assert.doesNotMatch(d.body, /\]\(/);
  assert.match(d.cv, /bryanonyenghan@gmail\.com/);
  assert.match(d.cover, /I want to bring my React work to Kola Pay/);
  // A recruiter named in the post is greeted by first name, in the letter and the subject.
  const named = draftApplication({ ...job, description: `${job.description}\nRecruiter: Amara Okafor` }, facts, why);
  assert.match(named.body, /^(Hi|Hello) Amara,/);
  assert.equal(named.subject, "Amara, my application for the Frontend Engineer role");
  assert.deepEqual(d.problems, []);
  const noCompany = draftApplication({ ...job, company: "" }, facts, why);
  assert.ok(noCompany.problems.length > 0);
  const [one, two] = followUps(facts, { role: "Frontend Engineer", company: "Kola Pay", manager: "", matched: d.matched, sentAt: new Date("2026-10-20T16:00:00Z") });
  assert.match(one, /^Hi Kola Pay team,\n\n.*Frontend Engineer.*20 October|^Hi Kola Pay team,\n\n.*20 October.*Frontend Engineer/);
  assert.match(two, /If the role is filled, no need to reply\./);
});

test("the email body drops the letterhead and keeps links readable", () => {
  const body = emailBody("<!-- kind: letter -->\n\n# Name\n\nme@x.com | [Portfolio](https://p.dev)\n\nHi Ada,\n\nSee [my work](https://p.dev/a).\n\nWarm regards,\nName\n");
  assert.equal(body, "Hi Ada,\n\nSee my work: https://p.dev/a.\n\nMy CV is attached.\n\nWarm regards,\nName\n");
});

test("renders the CV to a real PDF with safe characters", async () => {
  const d = draftApplication(job, facts, rulesWhy(job, ["React"]));
  const pdf = await cvPdf(d.cv, "CV");
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), "%PDF-");
  assert.ok(pdf.length > 2000);
  assert.equal(pdfSafe("A – B — “C” ₦5 →"), 'A - B - "C" NGN 5 ->');
});

test("the letter quotes the post's own words, never a skill the post did not name", () => {
  for (const shape of ["classic", "short", "problem", "match"]) {
    const d = draftApplication(job, facts, rulesWhy(job, ["React"]), "", { shape });
    assert.equal(d.shape, shape);
    assert.doesNotMatch(d.cover, /asks for Paystack|^- Paystack/m);
    assert.match(d.cover, /Your post asks for payments|^- Payments/m, shape);
  }
});

test("different jobs get different letters, and the same job the same letter", () => {
  const why = rulesWhy(job, ["React"]);
  const covers = new Set(
    ["Kola Pay", "Paystack", "Flutterwave", "Moniepoint", "Andela", "Opay"].map((company) =>
      draftApplication({ ...job, company }, facts, why)
        .cover.replace(/^[\s\S]*?\n(Hi|Hello)/, "$1")
        .replace(new RegExp("Kola Pay|Paystack|Flutterwave|Moniepoint|Andela|Opay", "g"), "X"),
    ),
  );
  assert.ok(covers.size >= 3, `only ${covers.size} different letters`);
  assert.equal(draftApplication(job, facts, why).cover, draftApplication(job, facts, why).cover);
  assert.notEqual(draftApplication(job, facts, why, "", { seed: 1 }).cover, draftApplication(job, facts, why, "", { seed: 2 }).cover);
});

test("finds a read-check in a post and adds the line above the sign-off only once", () => {
  const post = "We build tools.\nPlease mention the word **BLOOM** and tag RMzQuMjA0LjE4Mi42 when applying to show you read the job post completely (#RMzQuMjA0LjE4Mi42). This is a beta feature.";
  const c = findReadCheck(post)!;
  assert.equal(c.word, "BLOOM");
  assert.equal(c.tag, "RMzQuMjA0LjE4Mi42");
  assert.equal(c.subject, false);
  assert.equal(findReadCheck("Include the code word PURPLE in your subject line.")?.subject, true);
  assert.equal(findReadCheck("We use React and want people who read carefully."), null);
  const body = withReadLine("Hi Ada,\n\nI build things.\n\nBest,\nBryan\n", c);
  assert.match(body, /I build things\.\n\nP\.S\. I read the whole post: BLOOM #RMzQuMjA0LjE4Mi42\n\nBest,/);
  assert.equal(withReadLine(body, c), body);
  assert.ok(hasReadLine(body, c));
  assert.ok(!hasReadLine("Hi Ada", c));
});

test("an address on its own line after 'send an email directly to' is found, with the exact title asked for", async () => {
  const { findContactEmail, findRequiredSubject } = await import("./extract.ts");
  const post = `Fluence is hiring.\n\nTo apply to this job please send an email directly to\n\ntechjobs@fluencetraining.com\n\nwith the email title [Full-Stack Developer @ Fluence International, Inc.]\n`;
  assert.equal(findContactEmail(post)?.email, "techjobs@fluencetraining.com");
  assert.equal(findRequiredSubject(post), "Full-Stack Developer @ Fluence International, Inc.");
  assert.equal(findRequiredSubject("Subject: Frontend Engineer application."), "Frontend Engineer application");
  assert.equal(findRequiredSubject("Use your name as the subject: Your name - role"), null);
  // An address on the next line after an unrelated sentence is not taken.
  assert.equal(findContactEmail("Questions about privacy go to\nprivacy@acme.com"), null);
});

test("'use the Job Title as the subject' gives the job's own title", async () => {
  const { findRequiredSubject } = await import("./extract.ts");
  assert.equal(findRequiredSubject("send their Applications to the email using the Job Title as the subject of the email.", "Gym Coach"), "Gym Coach");
  assert.equal(findRequiredSubject("Use the position applied for as the subject of your mail", "IT Support Officer"), "IT Support Officer");
  assert.equal(findRequiredSubject("using the Job Title as the subject"), null);
});

test("finds the address in posts with greetings, 'forward their CV' and the address under the apply heading", () => {
  const greet = "Season's greetings from all of us at Lumen Health!\nWe are hiring a Frontend Developer in Lagos.\n\nMethod of Application\nInterested and qualified candidates should forward their CV to: careers@lumenhealth.ng";
  assert.equal(findContactEmail(greet)?.email, "careers@lumenhealth.ng");
  const heading = "Merry Christmas and a happy new year.\nHow to Apply\nhr@brightpath.com.ng\nUse the job title as the subject of the mail.";
  assert.equal(findContactEmail(heading)?.email, "hr@brightpath.com.ng");
  assert.equal(findContactEmail("Qualified candidates should send their CVs to recruitment@okafor-partners.com")?.email, "recruitment@okafor-partners.com");
  assert.equal(findContactEmail("Kindly mail your resume to jobs@tinkerlabs.io on or before 20 December.")?.email, "jobs@tinkerlabs.io");
  assert.equal(findContactEmail("Method of Application\nFor questions about your data, write to privacy@lumen.ng"), null);
  assert.equal(findContactEmail("Warm greetings! Contact hello@acme.com for anything."), null);
});

test("an apply sentence that mentions security or privacy after the address still counts", () => {
  const fluence = "How to apply\n\nEmail your portfolio, GitHub repository, and as an optional bonus, 1-2 other relevant projects to techjobs@fluencetraining.com, along with a short note on a security/privacy consideration you implemented (or would implement) in a healthcare or similar context.";
  assert.equal(findContactEmail(fluence)?.email, "techjobs@fluencetraining.com");
});

test("messages never name past employers; the CV still does", () => {
  assert.deepEqual(employerNames(facts), ["Lotus Laboratories", "Lotus", "Bryan and Beckley International"]);
  const why = rulesWhy(job, ["React"]);
  const d = draftApplication(job, facts, why);
  assert.match(d.cv, /Lotus/);
  for (const text of [d.body, d.cover, ...followUps(facts, { role: "Frontend Engineer", company: "Kola Pay", manager: "", matched: d.matched, sentAt: new Date() })]) assert.doesNotMatch(text, /Lotus/);
  assert.match(d.body, /Unconventional as it may seem/);
  assert.match(d.body, /smile back at this decision/);
  assert.equal(unnamed("Hi,\n\nAt Lotus I test with NVDA. I also build in React.\n- Lotus Shopify components\n\nBest,", facts), "Hi,\n\nI also build in React.\n\nBest,");
});

test("a new account's letter has a plain offer, never the owner's own closing line", async () => {
  const { blankFacts } = await import("../jobs/facts.ts");
  const fresh = blankFacts(facts);
  fresh.person.name = "Ada Obi";
  const d = draftApplication(job, fresh, rulesWhy(job, ["React"]));
  assert.doesNotMatch(d.cover + d.body, /smile back|Unconventional|Lotus|Bryan/);
  assert.match(d.body, /give me one small task from your backlog and judge me by the result\./);
});

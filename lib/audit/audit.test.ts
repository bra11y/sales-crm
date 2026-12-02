import { test } from "node:test";
import assert from "node:assert/strict";
import { auditHtml } from "./check.ts";
import { pitch } from "./pitch.ts";

const BAD = `<html><head><meta name="viewport" content="width=device-width, maximum-scale=1"></head><body>
<h2>Shop</h2><img src="a.jpg"><img src="b.jpg" alt=""><img src="c.jpg">
<form><input type="email" placeholder="Email"><label for="n">Name</label><input id="n"><label>Phone <input type="tel"></label><input type="hidden"></form>
<a href="/cart"><svg></svg></a><button></button><button aria-label="Menu"></button><a href="/">Home</a>
<h4>Deals</h4><video autoplay src="x.mp4"></video></body></html>`;

const GOOD = `<html lang="en"><head><title>Acme</title><meta name="viewport" content="width=device-width"></head><body><h1>Acme</h1><h2>Shop</h2><img src="a.jpg" alt="Blue shoe"><label for="e">Email</label><input id="e" type="email"><a href="/cart" aria-label="Cart"><svg></svg></a></body></html>`;

test("finds the problems a machine can prove, and counts them", () => {
  const a = auditHtml(BAD);
  const by = Object.fromEntries(a.findings.map((f) => [f.id, f.count]));
  assert.deepEqual(by, { alt: 2, labels: 1, names: 2, zoom: 1, lang: 1, autoplay: 1, title: 1, h1: 1, skips: 1 });
  assert.ok(a.score < 40, `score ${a.score}`);
  assert.equal(a.findings[0].id, "alt");
});

test("a clean page scores 100 with nothing to report", () => {
  const a = auditHtml(GOOD);
  assert.deepEqual(a.findings, []);
  assert.equal(a.score, 100);
  assert.equal(a.title, "Acme");
});

test("the pitch opens with the clearest problem, asks for one small fix, and lets them opt out", () => {
  const { subject, body } = pitch("Acme", "https://www.acme.com/shop", auditHtml(BAD).findings, { name: "Bryan", brand: "Bihub Technology", portfolio: "https://p.dev", a11y: true, promise: "I work hard. I promise you'll smile back at this decision." }, "Ada Obi");
  assert.equal(subject, "acme.com: 2 images a screen reader can't describe");
  assert.match(body, /^Hi Ada,/);
  assert.match(body, /I looked at the code of acme\.com's home page\. 2 images have no alt text/);
  assert.match(body, /I found 8 other issues too\./);
  assert.match(body, /keyboard and a screen reader, then fix the code, through Bihub Technology/);
  assert.match(body, /at a budget that works for you\. I promise you'll smile back at this decision\./);
  assert.match(body, /reply "no" and I won't write again/);
  assert.doesNotMatch(body, /everyone can use|attached|CV|proposal|legal risk/i);
  assert.ok(body.split(/\s+/).length < 130, `${body.split(/\s+/).length} words`);
  const job = pitch("Acme", "acme.com", auditHtml(GOOD.replace(' lang="en"', "")).findings, { name: "B" }, "", "job");
  assert.equal(job.subject, "acme.com: the page doesn't say its language");
  assert.doesNotMatch(job.body, /other issue/);
  assert.match(job.body, /small paid task\. If you like the result, let's talk about a role on your team/);
  assert.match(job.body, /^Hi Acme team,/);
  // Someone else: no accessibility claims and no one else's promise.
  assert.match(job.body, /That's the work I do\. I find and fix problems like this in the code\./);
  assert.doesNotMatch(job.body, /screen reader, then|smile back|Unconventional/);
});

test("only public https sites can be checked", async () => {
  const { siteUrl } = await import("./fetch.ts");
  assert.equal(siteUrl("acme.com/shop")?.toString(), "https://acme.com/shop");
  assert.equal(siteUrl("http://acme.com")?.protocol, "https:");
  for (const bad of ["localhost:3000", "http://127.0.0.1", "https://10.0.0.5", "https://user:pw@acme.com", "intranet", "https://[::1]/"]) assert.equal(siteUrl(bad), null, bad);
});

test("the offer-of-help email names barriers, never their own site's problems, and has no sales lines", () => {
  const findings = auditHtml('<html><body><img src="a.png"><button></button></body></html>').findings;
  const me = { name: "Bryan Onyenghan", portfolio: "https://bryanonyen.vercel.app", promise: "I promise you'll smile back at this decision.", a11y: true, figma: true, builds: ["WordPress", "Shopify", "custom builds"] };
  const m = pitch("BIT", "https://blindit.org", findings, me, "", "support");
  assert.equal(m.subject, "Supporting BIT's work on accessibility");
  assert.match(m.body, /^Dear Team,/);
  assert.match(m.body, /Many people with disabilities face barriers on the web/);
  assert.match(m.body, /from Figma in WordPress, Shopify or custom builds/);
  assert.match(m.body, /small website task/);
  assert.doesNotMatch(m.body, /blindit\.org|budget|Unconventional|smile|I looked at/);
  const plain = pitch("Acme", "https://acme.com", [], { name: "Ada" }, "Jo Smith", "support");
  assert.match(plain.body, /^Dear Jo,/);
  assert.doesNotMatch(plain.body, /screen readers and keyboard/);
});

test("the partner email offers a free fix for what was found and asks for paid testers", () => {
  const findings = auditHtml('<html lang="en"><body><h1>Hi</h1><button></button><button></button><input></body></html>').findings;
  const m = pitch("GFD", "https://gfd.org.gh", findings, { name: "Bryan", portfolio: "https://bryanonyen.vercel.app" }, "", "partner");
  assert.equal(m.subject, "Paid website testing with GFD's members");
  assert.match(m.body, /^Dear GFD Team,/);
  assert.match(m.body, /2 buttons a screen reader can't name/);
  assert.match(m.body, /at no cost/);
  assert.match(m.body, /Every tester is paid/);
  assert.doesNotMatch(m.body, /budget|Unconventional|reply "no"/);
  const none = pitch("A11yNG", "https://a11yng.org", [], { name: "Bryan" }, "Ada Obi", "partner");
  assert.match(none.body, /^Dear Ada,/);
  assert.doesNotMatch(none.body, /at no cost/);
});

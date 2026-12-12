// Loads Clicky's work into your private CRM database. Run it again whenever Clicky makes something new.
// It only adds and updates; it never deletes.
//   npm run clicky                  live database, accounts listed in CLICKY_EMAILS in .env.local
//   npm run clicky -- you@x.com     live database, that account
//   node --env-file=.env.local scripts/clicky-sync.mjs you@x.com    the database in .env.local (local)

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const ROOT =
  process.env.CLICKY_DIR ??
  join(homedir(), "Library/Application Support/Clicky/projects/jobs");
const SKIP_JOBS = [/^research-buddy-/, /^shippy-/];

const RULES = [
  [/first-offer|competitor-offers/, "offer"],
  [/report-template|report-research/, "report"],
  [/prospect-rules/, "laws"],
  [/linkedin/, "linkedin"],
  [/audit-lessons|field-guide|vr-accessibility|checklist/, "study"],
  [/disability-partners/, "partners"],
  [/prospects\.csv$/, "prospects"],
  [/outreach-drafts|manual-verification|evidence\//, "outreach"],
];

const TITLES = {
  "bt-first-offer.md": "Your first offer: the $200 5-Page Baseline",
  "bt-competitor-offers.csv": "20 audit offers compared",
  "bt-baseline-report-template.docx": "Baseline report template (Word)",
  "bt-baseline-report-template.pdf": "Baseline report template (PDF)",
  "report-research.md": "What 15 real audit reports taught the template",
  "prospect-rules.md": "Disability laws for your Nigeria and Ghana prospects",
  "bt-linkedin.md": "LinkedIn profile and 3 posts",
  "ahg-2026-audit-lessons.md": "Accessing Higher Ground 2026: audit lessons",
  "section-508-perceivable-field-guide.html":
    "Section 508 Perceivable field guide",
  "vr-accessibility-checklist.pdf": "VR accessibility checklist (PDF)",
  "vr-accessibility-checklist.xlsx": "VR accessibility checklist (Excel)",
  "disability-partners.csv": "25 disability groups scored as tester partners",
  "bt-prospects.csv": "25 homepages scanned",
  "prospects.csv": "New prospects from site launches",
  "bt-outreach-drafts.md": "Outreach drafts for the scanned prospects",
  "manual-verification.md": "What still needs a manual check",
};

const MIME = {
  ".pdf": "application/pdf",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".html": "text/html",
  ".png": "image/png",
  ".jpg": "image/jpeg",
};

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v !== "")) rows.push(row);
  const [head, ...body] = rows;
  return body.map((r) =>
    Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? "").trim()])),
  );
}

export function categoryOf(rel) {
  return RULES.find(([re]) => re.test(rel))?.[1] ?? null;
}

async function walk(dir, base = "") {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith(".")) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(join(dir, e.name), rel)));
    else out.push(rel);
  }
  return out;
}

function liveKeys() {
  const ref = readFileSync("supabase/.temp/project-ref", "utf8").trim();
  const keys = JSON.parse(
    execFileSync(
      "supabase",
      ["projects", "api-keys", "--reveal", "--project-ref", ref, "-o", "json"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ),
  );
  const secret = keys.find((k) => k.type === "secret")?.api_key;
  if (!secret)
    throw new Error("No secret key found. Run supabase login, then try again.");
  return { url: `https://${ref}.supabase.co`, key: secret };
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const { url, key } = live
    ? liveKeys()
    : {
        url: process.env.NEXT_PUBLIC_SUPABASE_URL,
        key: process.env.SUPABASE_SECRET_KEY,
      };
  if (!url || !key)
    throw new Error(
      "Run with --live, or with --env-file pointing at the CRM's Supabase URL and secret key.",
    );
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const given = args.filter((a) => !a.startsWith("--"));
  const emails = (
    given.length ? given : (process.env.CLICKY_EMAILS ?? "").split(",")
  )
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const { data: list, error: usersError } = await db.auth.admin.listUsers({
    perPage: 200,
  });
  if (usersError) throw usersError;
  if (!emails.length) {
    if (list.users.length !== 1)
      throw new Error(
        `${list.users.length} accounts found. Add your email, or set CLICKY_EMAILS=you@example.com in .env.local.`,
      );
    emails.push(list.users[0].email.toLowerCase());
  }
  console.log(`Syncing to the ${live ? "live" : "local"} database.\n`);
  for (const email of emails) {
    const user = list.users.find((u) => u.email?.toLowerCase() === email);
    if (!user) {
      console.error(`No account found for ${email}.`);
      process.exitCode = 1;
      continue;
    }
    console.log(`— ${email}`);
    await syncUser(db, user.id);
  }
}

async function syncUser(db, userId) {
  const work = await readFile(join(ROOT, "WORK.md"), "utf8").catch(() => "");
  const titleOf = (job) =>
    work.match(new RegExp(`· ([^·\\n]+) · ${job}/`))?.[1]?.trim() ??
    job.replace(/-[0-9a-f]{10}$/, "").replace(/-/g, " ");

  let saved = 0;
  for (const job of await readdir(ROOT)) {
    if (
      SKIP_JOBS.some((re) => re.test(job)) ||
      !(await stat(join(ROOT, job)).catch(() => null))?.isDirectory()
    )
      continue;
    const files = [
      ...(await walk(join(ROOT, job, "output"))).map((f) => `output/${f}`),
      ...(await walk(join(ROOT, job, "prospects")))
        .filter((f) => f.endsWith(".csv"))
        .map((f) => `prospects/${f}`),
    ];
    const reportCategory = files
      .map(categoryOf)
      .find((c) => c === "partners" || c === "prospects");
    if (reportCategory) files.push("report.md");
    for (const rel of files) {
      const category = rel === "report.md" ? reportCategory : categoryOf(rel);
      if (!category) continue;
      const full = join(ROOT, job, rel);
      const info = await stat(full).catch(() => null);
      if (!info) continue;
      const name = basename(rel);
      const ext = extname(name).toLowerCase();
      const row = {
        user_id: userId,
        job,
        job_title: titleOf(job).slice(0, 300),
        source_file: rel,
        category,
        title:
          rel === "report.md"
            ? category === "partners"
              ? "Clicky's shortlist and intro drafts"
              : "Clicky's notes on these prospects"
            : (TITLES[name] ?? name),
        kind: "file",
        body: null,
        rows: null,
        path: null,
        mime: null,
        size_bytes: info.size,
        made_at: info.mtime.toISOString(),
        synced_at: new Date().toISOString(),
      };
      if (ext === ".md")
        Object.assign(row, {
          kind: "markdown",
          body: await readFile(full, "utf8"),
        });
      else if (ext === ".csv")
        Object.assign(row, {
          kind: "table",
          rows: parseCsv(await readFile(full, "utf8")),
        });
      else {
        const path = `${userId}/${job}/${rel}`;
        const mime = MIME[ext] ?? "application/octet-stream";
        const { error } = await db.storage
          .from("clicky")
          .upload(path, await readFile(full), {
            upsert: true,
            contentType: mime,
          });
        if (error) {
          console.error(`Skipped ${job}/${rel}: ${error.message}`);
          continue;
        }
        Object.assign(row, { path, mime });
      }
      const { error } = await db
        .from("clicky_outputs")
        .upsert(row, { onConflict: "user_id,job,source_file" });
      if (error) console.error(`Skipped ${job}/${rel}: ${error.message}`);
      else {
        saved++;
        console.log(`${category.padEnd(9)} ${row.title}`);
      }
    }
  }
  console.log(`\n${saved} items saved to your CRM.`);
}

if (import.meta.url === `file://${process.argv[1]}`)
  main().catch((e) => (console.error(e.message ?? e), process.exit(1)));

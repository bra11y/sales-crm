import { cleanScholarshipPrefs, DEFAULT_SCHOLARSHIP_PREFS, type ScholarshipPrefs } from "../scholarships/fit.ts";
import { type JobLevel, LEVELS } from "./level.ts";
import { AFRICAN_COMPANIES, BIG_COMPANIES, type Boards, LATER_SOURCES, SOURCE_IDS, type SourceId } from "./sources.ts";

export type Preferences = {
  minMonthlyUsd: number;
  remoteOnly: boolean;
  cities: string[];
  visa: boolean;
  searches: string[];
  boards: Boards;
  sources: SourceId[];
  // Boards you turned off. Boards added to the app later are searched unless they are here.
  sourcesOff: SourceId[];
  // The job levels you want. Others are hidden, with the reason shown.
  levels: JobLevel[];
  // "on" lets a small AI model write the 'why this company' lines; "off" keeps everything free and rule-based.
  ai: "on" | "off";
  // Sites whose jobs are hidden and never searched, such as ones that ask you to pay before you apply.
  blockedSites: string[];
  // What scholarships to look for: level, funding, places.
  scholarship: ScholarshipPrefs;
  // Also search the job boards of big companies (Stripe, OpenAI, Cloudflare and more).
  bigCompanies: boolean;
  // Off unless you turn it on: strong-fit jobs that take email, with nothing for you to answer,
  // are queued for you and held 2 hours in the Outbox so you can cancel any of them.
  autoApply: { on: boolean; perDay: number };
  // Also search the wider computer science roles (full-stack, backend, QA, data, IT support)
  // on top of your own search words.
  wideSearch: boolean;
  // The job titles you want, like "Virtual Assistant". When set, they decide which jobs are in
  // your field and what is searched, in place of the tech role types.
  titles: string[];
  // A few paragraphs you wrote yourself. Letters and answers are rewritten to sound like this.
  voice: string;
  // A morning email to your own Gmail listing what needs you: jobs, conferences and deadlines.
  digest: boolean;
  // Finds companies for audit outreach: job-list companies hiring for web work, and
  // businesses with a website in your city. perDay is how many are checked each day.
  leads: { on: boolean; city: string; perDay: number };
  // Learned from the jobs you applied to, saved or dismissed. Worked out at each search, never stored.
  taste?: Record<string, number>;
};

// Roles most computer science graduates can apply for, added to your own search words.
export const WIDE_SEARCHES = ["full stack", "software engineer", "javascript", "typescript", "web developer", "junior developer", "backend", "qa", "python", "data analyst"];

export const MAX_SEARCHES = 16;

// Your job titles when you set them; else your words, then the wide ones. Each once. Capped so
// boards that take one request per word are not asked too often; a longer list takes turns,
// a different slice each day, so every word is searched.
export function searchWords(prefs: Pick<Preferences, "searches" | "wideSearch"> & { titles?: string[] }, now = new Date()): string[] {
  const seen = new Set<string>();
  const all = (prefs.titles?.length ? prefs.titles : [...prefs.searches, ...(prefs.wideSearch ? WIDE_SEARCHES : [])]).filter((w) => !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()));
  if (all.length <= MAX_SEARCHES) return all;
  const day = Math.floor(now.getTime() / 86_400_000);
  const start = (day * MAX_SEARCHES) % all.length;
  return Array.from({ length: MAX_SEARCHES }, (_, i) => all[(start + i) % all.length]);
}

// Your own company list, African companies, and, when on, the big companies: each board asked once.
export function boardsFor(p: Preferences): Boards {
  const join = (...lists: string[][]) => [...new Set(lists.flat())];
  const big = p.bigCompanies ? BIG_COMPANIES : { greenhouse: [], ashby: [], lever: [] };
  return {
    greenhouse: join(p.boards.greenhouse, AFRICAN_COMPANIES.greenhouse, big.greenhouse),
    ashby: join(p.boards.ashby, AFRICAN_COMPANIES.ashby, big.ashby),
    lever: join(p.boards.lever, AFRICAN_COMPANIES.lever, big.lever),
  };
}

// Himalayas asks you to sign up, upload your CV, then pay before you can apply.
export const DEFAULT_BLOCKED = ["himalayas.app"];

// "https://www.himalayas.app/jobs" or "himalayas.app" -> "himalayas.app".
export const siteOf = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#:].*$/, "");

export function blocked(url: string, sites: string[]): string | null {
  const host = siteOf(url);
  return sites.find((s) => host === s || host.endsWith(`.${s}`)) ?? null;
}

export const DEFAULT_PREFERENCES: Preferences = {
  minMonthlyUsd: 2000,
  remoteOnly: true,
  cities: ["Abuja"],
  visa: true,
  searches: ["accessibility", "front end", "react", "shopify", "product designer", "ux designer"],
  boards: {
    greenhouse: ["vercel", "gitlab", "levelaccess", "automatticcareers"],
    ashby: ["supabase", "posthog", "resend", "linear"],
    lever: ["spotify"],
  },
  sources: SOURCE_IDS,
  sourcesOff: [],
  levels: ["entry", "mid"],
  ai: "on",
  blockedSites: DEFAULT_BLOCKED,
  scholarship: DEFAULT_SCHOLARSHIP_PREFS,
  bigCompanies: true,
  autoApply: { on: false, perDay: 5 },
  wideSearch: true,
  titles: [],
  voice: "",
  digest: true,
  leads: { on: false, city: "", perDay: 20 },
};

// Someone new starts with no search words or company lists of their own yet: the owner's tech
// words would fill their list with jobs outside their field.
export const NEW_PERSON_PREFERENCES: Preferences = {
  ...DEFAULT_PREFERENCES,
  searches: [],
  wideSearch: false,
  cities: [],
  boards: { greenhouse: [], ashby: [], lever: [] },
  bigCompanies: false,
  titles: [],
};

// Job titles from your own past jobs, for someone who has not chosen any yet.
export function titlesFromJobs(jobs: { title: Record<string, string> }[]): string[] {
  const seen = new Set<string>();
  return jobs
    .map((j) => (j.title.general || Object.values(j.title)[0] || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/\b(senior|junior|lead|intern|trainee)\b/gi, "").replace(/\s+/g, " ").trim())
    .filter((t) => t.length >= 3 && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(0, 5);
}

const words = (v: unknown, max: number) => [...new Set((Array.isArray(v) ? v : String(v ?? "").split(/[,\n]/)).map((s) => String(s).trim()).filter(Boolean))].map((s) => s.slice(0, 60)).slice(0, max);
const slugs = (v: unknown) =>
  words(v, 30)
    .map((s) => s.toLowerCase())
    .filter((s) => /^[a-z0-9._-]+$/.test(s));

export function cleanPreferences(input: unknown): Preferences {
  const p = (input ?? {}) as Partial<Record<keyof Preferences, unknown>>;
  const boards = (p.boards ?? {}) as Partial<Record<keyof Boards, unknown>>;
  const min = Number(p.minMonthlyUsd);
  const sourcesOff = Array.isArray(p.sourcesOff) ? SOURCE_IDS.filter((id) => (p.sourcesOff as unknown[]).includes(id)) : [];
  const sources = Array.isArray(p.sources) ? SOURCE_IDS.filter((id) => (p.sources as unknown[]).includes(id) || (LATER_SOURCES.includes(id) && !sourcesOff.includes(id))) : DEFAULT_PREFERENCES.sources;
  const levels = Array.isArray(p.levels) ? LEVELS.filter((l) => (p.levels as unknown[]).includes(l)) : DEFAULT_PREFERENCES.levels;
  return {
    minMonthlyUsd: Number.isFinite(min) && min >= 0 ? Math.min(Math.round(min), 1_000_000) : DEFAULT_PREFERENCES.minMonthlyUsd,
    remoteOnly: p.remoteOnly === undefined ? DEFAULT_PREFERENCES.remoteOnly : Boolean(p.remoteOnly),
    cities: p.cities === undefined ? DEFAULT_PREFERENCES.cities : words(p.cities, 10),
    visa: p.visa === undefined ? DEFAULT_PREFERENCES.visa : Boolean(p.visa),
    searches: p.searches === undefined ? DEFAULT_PREFERENCES.searches : words(p.searches, 12),
    boards: {
      greenhouse: boards.greenhouse === undefined ? DEFAULT_PREFERENCES.boards.greenhouse : slugs(boards.greenhouse),
      ashby: boards.ashby === undefined ? DEFAULT_PREFERENCES.boards.ashby : slugs(boards.ashby),
      lever: boards.lever === undefined ? DEFAULT_PREFERENCES.boards.lever : slugs(boards.lever),
    },
    sources,
    sourcesOff,
    levels: levels.length ? levels : DEFAULT_PREFERENCES.levels,
    ai: p.ai === "off" ? "off" : "on",
    blockedSites:
      p.blockedSites === undefined
        ? DEFAULT_BLOCKED
        : words(p.blockedSites, 30)
            .map(siteOf)
            .filter((s) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s)),
    scholarship: cleanScholarshipPrefs(p.scholarship),
    bigCompanies: p.bigCompanies === undefined ? true : Boolean(p.bigCompanies),
    autoApply: (() => {
      const a = (p.autoApply ?? {}) as { on?: unknown; perDay?: unknown };
      const n = Number(a.perDay);
      return { on: a.on === true, perDay: Number.isFinite(n) ? Math.min(10, Math.max(1, Math.round(n))) : 5 };
    })(),
    wideSearch: p.wideSearch === undefined ? true : Boolean(p.wideSearch),
    titles: (() => {
      const seen = new Set<string>();
      return words(p.titles, 20).filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
    })(),
    voice: String(p.voice ?? "").replace(/\r/g, "").trim().slice(0, 1500),
    digest: p.digest === undefined ? true : Boolean(p.digest),
    leads: (() => {
      const l = (p.leads ?? {}) as { on?: unknown; city?: unknown; perDay?: unknown };
      const n = Number(l.perDay);
      return { on: l.on === true, city: String(l.city ?? "").replace(/[^\p{L}\p{N} .,'-]/gu, "").trim().slice(0, 80), perDay: Number.isFinite(n) ? Math.min(50, Math.max(5, Math.round(n))) : 20 };
    })(),
  };
}

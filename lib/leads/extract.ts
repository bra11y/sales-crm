// Pure helpers for the lead finder: which job-list companies to look at, what OpenStreetMap
// returns for a city, and the contact details and platform a home page shows.

export type Candidate = { company: string; url: string; source: "hiring" | "local"; kind: string; phone: string | null; email: string | null; note: string };

// Companies hiring for web work have a website and a budget for it.
export const WEB_ROLE = /front.?end|web|ux|ui\b|designer|design|shopify|wordpress|accessib|react|full.?stack|developer|engineer/i;

// Never a lead: the big platforms and the job boards themselves.
const SKIP_HOST = /(^|\.)(google|facebook|instagram|twitter|x|linkedin|youtube|wikipedia|amazon|microsoft|apple|github|gitlab|vercel|netlify|wordpress|wix|squarespace|medium|notion|tiktok)\.[a-z.]+$/i;

export function leadUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (!host.includes(".") || SKIP_HOST.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
    return `https://${u.hostname.toLowerCase()}/`;
  } catch {
    return null;
  }
}

export const hostOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

type OsmElement = { tags?: Record<string, string> };

// What kind of place it is, in plain words: "hotel", "school", "clinic".
export function osmKind(t: Record<string, string>): string {
  const v = t.amenity || t.shop || t.office || t.tourism || t.healthcare || t.craft || t.leisure || "";
  return v.replace(/_/g, " ").replace(/^yes$/, "business").slice(0, 80) || "business";
}

export function osmCandidates(json: { elements?: OsmElement[] }, city: string): Candidate[] {
  const out = new Map<string, Candidate>();
  for (const e of json.elements ?? []) {
    const t = e.tags ?? {};
    const url = leadUrl(t.website || t["contact:website"] || t.url);
    if (!url || !t.name) continue;
    const host = hostOf(url);
    if (out.has(host)) continue;
    out.set(host, {
      company: t.name.slice(0, 200),
      url,
      source: "local",
      kind: osmKind(t),
      phone: (t.phone || t["contact:phone"] || "").split(";")[0].trim().slice(0, 60) || null,
      email: (t.email || t["contact:email"] || "").split(";")[0].trim().slice(0, 200) || null,
      note: `A ${osmKind(t)} in ${city}`,
    });
  }
  return [...out.values()];
}

// Businesses with a website inside the city's box (south, west, north, east).
export function overpassQuery(box: [number, number, number, number], limit = 400): string {
  const [s, w, n, e] = box.map((x) => Number(x.toFixed(4)));
  return `[out:json][timeout:60];nwr["name"]["website"](${s},${w},${n},${e});out tags ${limit};`;
}

// OpenStreetMap's place search gives the box as [south, north, west, east] strings.
export function cityBox(hit: { boundingbox?: string[] } | undefined): [number, number, number, number] | null {
  const b = hit?.boundingbox?.map(Number);
  if (!b || b.length !== 4 || b.some((x) => !Number.isFinite(x))) return null;
  const [s, n, w, e] = b;
  // A whole state or country is too big to ask for; keep it to a city.
  if (n - s > 1.5 || e - w > 1.5) return null;
  return [s, w, n, e];
}

// Emails and phone numbers the home page itself shows, so a call or email goes to the right place.
export function pageContacts(html: string, url: string): { email: string | null; phone: string | null } {
  const host = hostOf(url);
  const emails = [...html.matchAll(/mailto:([^"'?>\s]+@[^"'?>\s]+)/gi)].map((m) => decodeURIComponent(m[1]).toLowerCase());
  const plain = [...html.matchAll(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi)].map((m) => m[0].toLowerCase());
  const all = [...new Set([...emails, ...plain])].filter((e) => !/\.(png|jpe?g|gif|svg|webp)$/.test(e) && !/example\.|sentry|wixpress|domain\.com/.test(e));
  const own = all.filter((e) => e.endsWith(`@${host}`) || e.split("@")[1]?.endsWith(`.${host}`));
  const best = (own.length ? own : all).sort((a, b) => rank(a) - rank(b))[0] ?? null;
  const tel = [...html.matchAll(/href=["']tel:([^"']+)["']/gi)].map((m) => decodeURIComponent(m[1]).replace(/[^\d+]/g, "")).find((p) => p.replace(/\D/g, "").length >= 7);
  return { email: best, phone: tel ?? null };
}

// info@ and hello@ reach a person who can pass it on; noreply never does.
const rank = (e: string) => (/^(no-?reply|donotreply)/.test(e) ? 9 : /^(hello|info|contact|enquiries|inquiries|admin|support|sales|team)@/.test(e) ? 0 : 1);

export function platformOf(html: string): string | null {
  if (/cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i.test(html)) return "Shopify";
  if (/wp-content\/|wp-includes\//i.test(html)) return "WordPress";
  if (/static\.wixstatic\.com|wix\.com/i.test(html)) return "Wix";
  if (/squarespace\.com|static1\.squarespace/i.test(html)) return "Squarespace";
  if (/webflow\.(com|io)/i.test(html)) return "Webflow";
  return null;
}

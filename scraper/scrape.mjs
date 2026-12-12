// Daily scraper. Reads data/config.json, fetches what each account posted, merges it into data/posts.json.
// Runs in GitHub Actions (see .github/workflows/scrape.yml) and locally with `node scraper/scrape.mjs`.
// No dependencies: Node 20+ only.
//
// What each platform collects:
//   reddit    -> comments the user wrote        (free; Reddit app keys recommended, see README)
//   medium    -> articles from the RSS feed     (free)
//   instagram -> reels                          (free endpoint, often blocked from cloud IPs; Apify fallback)
//   x         -> posts                          (X API bearer token, or Apify)
//   linkedin  -> posts                          (Apify)

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = path.join(ROOT, "data/config.json");
const POSTS = path.join(ROOT, "data/posts.json");
const KEEP_DAYS = Number(process.env.KEEP_DAYS || 60);
const UA = "Mozilla/5.0 (compatible; social-pulse/1.0; +https://github.com)";
const env = process.env;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function http(url, opts = {}, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...opts, headers: { "user-agent": UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(opts.timeout || 60000) });
      if (res.ok) return res;
      last = new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      last.status = res.status;
      if (res.status === 404 || res.status === 401) break;
    } catch (e) { last = e; }
    await sleep(1500 * (i + 1));
  }
  throw last;
}

// ---------- helpers ----------
const decode = (s = "") => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&");
const stripHtml = (s = "") => decode(s).replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/h\d>/gi, "\n").replace(/<[^>]+>/g, "").replace(/\n{3,}/g, "\n\n").trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, "i")); return m ? decode(m[1]).trim() : ""; };
const clip = (s = "", n = 1200) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const iso = (v) => { if (v == null || v === "") return null; const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v); return isNaN(d) ? null : d.toISOString(); };
const num = (...vals) => { for (const v of vals) if (typeof v === "number" && isFinite(v)) return v; return undefined; };
const pick = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

export function normalizeHandle(platform, raw = "") {
  let h = raw.trim();
  try {
    if (/^https?:\/\//i.test(h)) {
      const u = new URL(h);
      const parts = u.pathname.split("/").filter(Boolean);
      if (platform === "reddit") h = parts[parts.indexOf("user") + 1] || parts[parts.indexOf("u") + 1] || parts[1] || "";
      else if (platform === "medium") { if (!u.hostname.endsWith("medium.com")) return h; h = parts[0] || ""; } // custom domains keep the URL
      else if (platform === "linkedin") return h.split("?")[0]; // linkedin keeps the full profile/company URL
      else h = parts[0] || "";
    }
  } catch {}
  return h.replace(/^@/, "").replace(/^u\//i, "").replace(/\/$/, "");
}

// ---------- Apify (optional, for X, LinkedIn and Instagram) ----------
async function apify(actor, input) {
  if (!env.APIFY_TOKEN) throw new Error("needs APIFY_TOKEN");
  const url = `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?token=${env.APIFY_TOKEN}&timeout=240`;
  const res = await http(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input), timeout: 300000 }, 1);
  return res.json();
}

// ---------- Reddit: comments ----------
let redditToken;
async function redditAuth() {
  if (redditToken !== undefined) return redditToken;
  redditToken = null;
  if (env.REDDIT_CLIENT_ID && env.REDDIT_CLIENT_SECRET) {
    const res = await http("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: { authorization: "Basic " + Buffer.from(`${env.REDDIT_CLIENT_ID}:${env.REDDIT_CLIENT_SECRET}`).toString("base64"), "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    });
    redditToken = (await res.json()).access_token || null;
  }
  return redditToken;
}
async function reddit(acc) {
  const user = normalizeHandle("reddit", acc.handle);
  const token = await redditAuth();
  let children;
  try {
    const url = token ? `https://oauth.reddit.com/user/${user}/comments?limit=100&raw_json=1` : `https://www.reddit.com/user/${user}/comments.json?limit=100&raw_json=1`;
    const res = await http(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    children = (await res.json()).data.children.map((c) => c.data);
  } catch (e) {
    // Fallback: the public RSS feed (fewer fields, but often allowed when JSON is not)
    const res = await http(`https://www.reddit.com/user/${user}/comments/.rss?limit=100`).catch(() => { throw e; });
    const xml = await res.text();
    return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, x]) => {
      const link = (x.match(/<link href="([^"]+)"/) || [])[1];
      const sub = (link || "").match(/\/r\/([^/]+)/);
      return { id: `reddit:${tag(x, "id")}`, type: "comment", url: link, title: tag(x, "title"), text: clip(stripHtml(tag(x, "content"))), publishedAt: iso(tag(x, "updated")), context: sub ? `r/${sub[1]}` : undefined, metrics: {} };
    });
  }
  return children.map((c) => ({
    id: `reddit:${c.name || c.id}`, type: "comment", url: `https://www.reddit.com${c.permalink}`,
    title: c.link_title, text: clip(c.body || ""), publishedAt: iso(c.created_utc), context: c.subreddit_name_prefixed,
    metrics: pick({ score: c.score, replies: num(c.num_comments) }),
  }));
}

// ---------- Medium: articles ----------
async function medium(acc) {
  const h = normalizeHandle("medium", acc.handle);
  const feed = /^https?:/.test(h) ? h.replace(/\/$/, "") + (h.includes("/feed") ? "" : "/feed") : `https://medium.com/feed/@${h}`;
  const xml = await (await http(feed, { headers: { accept: "application/rss+xml, application/xml" } })).text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => {
    const body = tag(x, "content:encoded") || tag(x, "description");
    const img = (body.match(/<img[^>]+src="([^"]+)"/) || [])[1];
    const link = tag(x, "link").split("?")[0];
    return { id: `medium:${tag(x, "guid") || link}`, type: "article", url: link, title: tag(x, "title"), text: clip(stripHtml(body), 400), publishedAt: iso(tag(x, "pubDate")), thumb: img, context: [...x.matchAll(/<category>([\s\S]*?)<\/category>/g)].slice(0, 3).map((m) => decode(m[1])).join(", ") || undefined, metrics: {} };
  });
}

// ---------- Instagram: reels ----------
async function instagram(acc) {
  const user = normalizeHandle("instagram", acc.handle);
  try {
    const res = await http(`https://i.instagram.com/api/v1/users/web_profile_info/?username=${user}`, { headers: { "x-ig-app-id": "936619743392459", accept: "application/json" } }, 1);
    const edges = (await res.json())?.data?.user?.edge_owner_to_timeline_media?.edges || [];
    const reels = edges.map((e) => e.node).filter((n) => n.is_video || n.product_type === "clips");
    return reels.map((n) => ({
      id: `instagram:${n.shortcode}`, type: "reel", url: `https://www.instagram.com/reel/${n.shortcode}/`,
      text: clip(n.edge_media_to_caption?.edges?.[0]?.node?.text || ""), publishedAt: iso(n.taken_at_timestamp), thumb: n.display_url,
      metrics: pick({ views: num(n.video_view_count, n.video_play_count), likes: num(n.edge_liked_by?.count, n.edge_media_preview_like?.count), comments: num(n.edge_media_to_comment?.count) }),
    }));
  } catch (e) {
    if (!env.APIFY_TOKEN) throw new Error(`Instagram blocked the free lookup (${e.message}). Add APIFY_TOKEN to use Apify instead.`);
  }
  const items = await apify(env.APIFY_INSTAGRAM_ACTOR || "apify~instagram-reel-scraper", { username: [user], resultsLimit: 30 });
  return items.filter((i) => !i.error).map((i) => ({
    id: `instagram:${i.shortCode || i.id}`, type: "reel", url: i.url || `https://www.instagram.com/reel/${i.shortCode}/`,
    text: clip(i.caption || ""), publishedAt: iso(i.timestamp), thumb: i.displayUrl,
    metrics: pick({ views: num(i.videoPlayCount, i.videoViewCount), likes: num(i.likesCount), comments: num(i.commentsCount) }),
  }));
}

// ---------- X: posts ----------
async function x(acc) {
  const user = normalizeHandle("x", acc.handle);
  if (env.X_BEARER_TOKEN) {
    const auth = { authorization: `Bearer ${env.X_BEARER_TOKEN}` };
    const u = await (await http(`https://api.x.com/2/users/by/username/${user}`, { headers: auth }, 1)).json();
    if (!u.data) throw new Error(u.errors?.[0]?.detail || "X user not found");
    const t = await (await http(`https://api.x.com/2/users/${u.data.id}/tweets?max_results=50&tweet.fields=created_at,public_metrics`, { headers: auth }, 1)).json();
    return (t.data || []).map((p) => ({
      id: `x:${p.id}`, type: "post", url: `https://x.com/${user}/status/${p.id}`, text: clip(p.text), publishedAt: iso(p.created_at),
      metrics: pick({ views: num(p.public_metrics?.impression_count), likes: num(p.public_metrics?.like_count), replies: num(p.public_metrics?.reply_count), reposts: num(p.public_metrics?.retweet_count) }),
    }));
  }
  if (!env.APIFY_TOKEN) throw new Error("X has no free access. Add X_BEARER_TOKEN or APIFY_TOKEN.");
  const items = await apify(env.APIFY_X_ACTOR || "apidojo~tweet-scraper", { twitterHandles: [user], maxItems: 50, sort: "Latest" });
  return items.filter((p) => p.id && !p.noResults).map((p) => ({
    id: `x:${p.id}`, type: "post", url: p.url || p.twitterUrl || `https://x.com/${user}/status/${p.id}`, text: clip(p.fullText || p.text || ""), publishedAt: iso(p.createdAt),
    metrics: pick({ views: num(p.viewCount), likes: num(p.likeCount), replies: num(p.replyCount), reposts: num(p.retweetCount) }),
  }));
}

// ---------- LinkedIn: posts ----------
async function linkedin(acc) {
  if (!env.APIFY_TOKEN) throw new Error("LinkedIn has no public feed. Add APIFY_TOKEN.");
  let target = normalizeHandle("linkedin", acc.handle);
  if (!/^https?:/.test(target)) target = `https://www.linkedin.com/in/${target}/`;
  const items = await apify(env.APIFY_LINKEDIN_ACTOR || "harvestapi~linkedin-profile-posts", { targetUrls: [target], maxPosts: 30 });
  return items.filter((p) => !p.error).map((p) => {
    const url = p.linkedinUrl || p.url || p.postUrl;
    const eng = p.engagement || {};
    return {
      id: `linkedin:${p.id || p.urn || url}`, type: "post", url, text: clip(p.content || p.text || ""),
      publishedAt: iso(p.postedAt?.timestamp ?? p.postedAt?.date ?? p.postedAt ?? p.postedAtISO ?? p.date),
      metrics: pick({ likes: num(eng.likes, p.numLikes, p.likesCount), comments: num(eng.comments, p.numComments, p.commentsCount), reposts: num(eng.shares, p.numShares, p.repostsCount) }),
    };
  });
}

const SCRAPERS = { reddit, medium, instagram, x, linkedin };

// ---------- run ----------
async function main() {
  const config = JSON.parse(await readFile(CONFIG, "utf8"));
  let store = { updatedAt: null, runs: {}, items: [] };
  try { store = JSON.parse(await readFile(POSTS, "utf8")); } catch {}

  const accounts = new Map();
  for (const g of config.groups || []) for (const a of g.accounts || []) {
    const key = `${a.platform}:${normalizeHandle(a.platform, a.handle).toLowerCase()}`;
    if (!accounts.has(key)) accounts.set(key, { ...a, key });
  }

  const byId = new Map(store.items.map((i) => [i.id, i]));
  const runs = {};
  const now = new Date().toISOString();
  for (const acc of accounts.values()) {
    const fn = SCRAPERS[acc.platform];
    if (!fn) { runs[acc.key] = { status: "error", message: `Unknown platform ${acc.platform}`, at: now }; continue; }
    try {
      const items = (await fn(acc)).filter((i) => i.id && i.publishedAt);
      for (const it of items) byId.set(it.id, { ...byId.get(it.id), ...it, platform: acc.platform, account: acc.key, firstSeen: byId.get(it.id)?.firstSeen || now });
      runs[acc.key] = { status: "ok", count: items.length, at: now };
      console.log(`ok    ${acc.key}  ${items.length} items`);
    } catch (e) {
      runs[acc.key] = { status: "error", message: String(e.message || e).slice(0, 240), at: now, lastOk: store.runs?.[acc.key]?.status === "ok" ? store.runs[acc.key].at : store.runs?.[acc.key]?.lastOk };
      console.log(`error ${acc.key}  ${runs[acc.key].message}`);
    }
    await sleep(800);
  }

  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  const live = new Set(accounts.keys());
  const items = [...byId.values()].filter((i) => live.has(i.account) && Date.parse(i.publishedAt) >= cutoff).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  await writeFile(POSTS, JSON.stringify({ updatedAt: now, runs, items }, null, 1) + "\n");
  console.log(`\n${items.length} items kept from ${accounts.size} accounts`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });

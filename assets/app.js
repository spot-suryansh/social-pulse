// Pulse: a daily view of what your Reddit, Medium, Instagram, X and LinkedIn accounts posted.
// Static app. Reads data/config.json (groups) and data/posts.json (written by the daily GitHub Action).

const $ = (s, el = document) => el.querySelector(s);
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);
const LS = { config: "pulse.config.draft", settings: "pulse.settings" };

const ICON = {
  reddit: '<path d="M21 12a8 8 0 0 1-11.9 7L4 20l1.1-4.6A8 8 0 1 1 21 12z"/><path d="M9 11h.01M15 11h.01M9.5 15c1.5 1 3.5 1 5 0"/>',
  medium: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M10 8.5v7l6-3.5z"/>',
  x: '<path d="M5 4l14 16M19 4L5 20"/>',
  linkedin: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
  out: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M18.5 12H5"/><path d="M13 18s6-4.4 6-6-6-6-6-6"/>',
};
const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

const PLATFORMS = {
  reddit:    { name: "Reddit",    noun: "comments", one: "comment", placeholder: "username or reddit.com/user/name" },
  medium:    { name: "Medium",    noun: "articles", one: "article", placeholder: "@username or a publication feed URL" },
  instagram: { name: "Instagram", noun: "reels",    one: "reel",    placeholder: "username" },
  x:         { name: "X",         noun: "posts",    one: "post",    placeholder: "username" },
  linkedin:  { name: "LinkedIn",  noun: "posts",    one: "post",    placeholder: "linkedin.com/in/name or /company/name" },
};
const PKEYS = Object.keys(PLATFORMS);
const RANGES = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "7 days"], ["30d", "30 days"]];
const pmark = (p, sm) => `<span class="pmark${sm ? " pmark--sm" : ""}" title="${PLATFORMS[p]?.name || p}">${svg(p)}</span>`;

// Mirrors normalizeHandle() in scraper/scrape.mjs so account keys match.
function normalizeHandle(platform, raw = "") {
  let h = raw.trim();
  try {
    if (/^https?:\/\//i.test(h)) {
      const u = new URL(h);
      const parts = u.pathname.split("/").filter(Boolean);
      if (platform === "reddit") h = parts[parts.indexOf("user") + 1] || parts[parts.indexOf("u") + 1] || parts[1] || "";
      else if (platform === "medium") { if (!u.hostname.endsWith("medium.com")) return h; h = parts[0] || ""; }
      else if (platform === "linkedin") return h.split("?")[0];
      else h = parts[0] || "";
    }
  } catch {}
  return h.replace(/^@/, "").replace(/^u\//i, "").replace(/\/$/, "");
}
const accKey = (a) => `${a.platform}:${normalizeHandle(a.platform, a.handle).toLowerCase()}`;
const prettyHandle = (a) => {
  const h = normalizeHandle(a.platform, a.handle);
  if (/^https?:/.test(h)) return h.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  return a.platform === "reddit" ? `u/${h}` : `@${h}`;
};

// ---------- state ----------
const state = {
  config: { groups: [] }, remoteConfig: null, dirty: false,
  posts: { updatedAt: null, runs: {}, items: [] },
  settings: JSON.parse(localStorage.getItem(LS.settings) || "{}"),
  route: { group: "all", platform: "all", range: "today", account: "all" },
};

function guessRepo() {
  const { hostname, pathname } = location;
  if (hostname.endsWith(".github.io")) return `${hostname.split(".")[0]}/${pathname.split("/").filter(Boolean)[0] || hostname}`;
  return "";
}
if (!state.settings.repo) state.settings.repo = guessRepo();
if (!state.settings.branch) state.settings.branch = "main";

async function loadData() {
  const bust = `?t=${Date.now()}`;
  const [cfg, posts] = await Promise.all([
    fetch(`data/config.json${bust}`).then((r) => (r.ok ? r.json() : { groups: [] })).catch(() => ({ groups: [] })),
    fetch(`data/posts.json${bust}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  state.remoteConfig = cfg;
  const draft = localStorage.getItem(LS.config);
  state.dirty = !!draft && draft !== JSON.stringify(cfg);
  state.config = state.dirty ? JSON.parse(draft) : structuredClone(cfg);
  if (!state.dirty) localStorage.removeItem(LS.config);
  if (posts) state.posts = posts;
}

function saveDraft() {
  const s = JSON.stringify(state.config);
  state.dirty = s !== JSON.stringify(state.remoteConfig);
  if (state.dirty) localStorage.setItem(LS.config, s); else localStorage.removeItem(LS.config);
}

// ---------- routing: #/group/<id>?p=reddit&r=7d&a=<key> ----------
function readRoute() {
  const [path, q = ""] = location.hash.replace(/^#/, "").split("?");
  const seg = path.split("/").filter(Boolean);
  const qs = new URLSearchParams(q);
  state.route = {
    group: seg[0] === "group" && seg[1] ? decodeURIComponent(seg[1]) : "all",
    platform: PKEYS.includes(qs.get("p")) ? qs.get("p") : "all",
    range: RANGES.some(([k]) => k === qs.get("r")) ? qs.get("r") : "today",
    account: qs.get("a") || "all",
  };
}
function go(patch) {
  const r = { ...state.route, ...patch };
  if ("group" in patch && !("account" in patch)) r.account = "all";
  const qs = new URLSearchParams();
  if (r.platform !== "all") qs.set("p", r.platform);
  if (r.range !== "today") qs.set("r", r.range);
  if (r.account !== "all") qs.set("a", r.account);
  location.hash = (r.group === "all" ? "/" : `/group/${encodeURIComponent(r.group)}`) + (qs.toString() ? `?${qs}` : "");
}

// ---------- derived ----------
function groupAccounts(groupId) {
  const groups = groupId === "all" ? state.config.groups : state.config.groups.filter((g) => g.id === groupId);
  const seen = new Map();
  for (const g of groups) for (const a of g.accounts) { const k = accKey(a); if (!seen.has(k)) seen.set(k, { ...a, key: k }); }
  return [...seen.values()];
}
function rangeBounds(range) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const t0 = d0.getTime(), day = 864e5;
  if (range === "today") return [t0, Infinity];
  if (range === "yesterday") return [t0 - day, t0];
  if (range === "7d") return [t0 - 6 * day, Infinity];
  return [t0 - 29 * day, Infinity];
}
function itemsFor({ group, range, account, platform }) {
  const accs = groupAccounts(group);
  const keys = new Set(accs.filter((a) => account === "all" || a.key === account).map((a) => a.key));
  const [from, to] = rangeBounds(range);
  return state.posts.items.filter((i) => {
    const t = Date.parse(i.publishedAt);
    return keys.has(i.account) && t >= from && t < to && (platform === "all" || i.platform === platform);
  });
}

// ---------- formatting ----------
const fmtNum = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : n >= 1e4 ? Math.round(n / 1e3) + "K" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K" : String(n));
function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
function dayLabel(iso) {
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((t - d) / 864e5);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}
const plural = (n, p) => `${n} ${n === 1 ? PLATFORMS[p].one : PLATFORMS[p].noun}`;
const initials = (s = "") => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
const GROUP_TINTS = ["#3a578e", "#2f4a7a", "#7088b8", "#525252", "#5b4a8a", "#3d6b6b"];
const tint = (id) => GROUP_TINTS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % GROUP_TINTS.length];

// ---------- render ----------
function render() {
  const { group, platform, range, account } = state.route;
  const g = state.config.groups.find((x) => x.id === group);
  if (group !== "all" && !g) return go({ group: "all" });
  const accs = groupAccounts(group);
  const rangeName = RANGES.find(([k]) => k === range)[1].toLowerCase();

  // nav
  const total = groupAccounts("all").length;
  $("#nav").innerHTML = `
    <a class="nav__item" href="#/" ${group === "all" ? 'aria-current="page"' : ""}><span class="avatar avatar--orb"></span><span class="nav__name">Overview</span><span class="nav__count">${total}</span></a>
    <div class="nav__label">Groups</div>
    ${state.config.groups.map((x) => `<a class="nav__item" href="#/group/${encodeURIComponent(x.id)}" ${x.id === group ? 'aria-current="page"' : ""}><span class="avatar" style="background:${tint(x.id)}">${esc(initials(x.name))}</span><span class="nav__name">${esc(x.name)}</span><span class="nav__count">${x.accounts.length}</span></a>`).join("") || `<p class="small" style="padding:0 8px;margin:0">No groups yet.</p>`}
    <button class="nav__item link--muted" data-action="new-group" style="border:0;background:none;font:inherit;cursor:pointer;text-align:left">${svg("plus").replace("<svg", '<svg style="width:16px;height:16px;margin:0 4px"')}<span class="nav__name" style="font-weight:400">New group</span></button>`;

  const runs = Object.values(state.posts.runs || {});
  const errs = runs.filter((r) => r.status === "error").length;
  $("#lastRun").innerHTML = state.posts.updatedAt
    ? `<span class="dot ${errs ? "dot--err" : "dot--ok"}"></span>Last scrape ${ago(state.posts.updatedAt)}${errs ? `, ${errs} account${errs > 1 ? "s" : ""} need attention` : ""}`
    : `<span class="dot"></span>Waiting for the first scrape`;

  // header
  $("#title").textContent = g ? g.name : "Overview";
  const inRange = itemsFor({ group, range, account, platform: "all" });
  $("#subtitle").textContent = accs.length
    ? `${inRange.length} new ${inRange.length === 1 ? "item" : "items"} ${range === "today" || range === "yesterday" ? rangeName : `in the last ${rangeName}`} across ${accs.length} account${accs.length > 1 ? "s" : ""}`
    : g ? "Add accounts to this group to start tracking." : "Make a group, add accounts, and the daily scrape fills this page.";
  $("#range").innerHTML = RANGES.map(([k, l]) => `<button role="tab" aria-selected="${k === range}" data-range="${k}">${l}</button>`).join("");

  // banner
  const banners = [];
  if (state.dirty) banners.push(`<div class="notice-bar frosted notice-bar--warn"><p>Your group changes are saved in this browser only. Sync them to GitHub so the daily scrape picks them up.</p><button class="btn btn--primary btn--sm" data-action="sync">Sync now</button></div>`);
  $("#banner").innerHTML = banners.join("");

  // tiles + tabs
  const counts = Object.fromEntries(PKEYS.map((p) => [p, inRange.filter((i) => i.platform === p).length]));
  const accCount = Object.fromEntries(PKEYS.map((p) => [p, accs.filter((a) => a.platform === p && (account === "all" || a.key === account)).length]));
  $("#tiles").innerHTML = PKEYS.map((p) => `
    <button class="tile frosted" aria-pressed="${platform === p}" data-platform="${platform === p ? "all" : p}">
      <div class="tile__top">${pmark(p)}${PLATFORMS[p].name}</div>
      <div class="tile__num">${counts[p]}</div>
      <div class="tile__sub">${PLATFORMS[p].noun} from ${accCount[p]} account${accCount[p] === 1 ? "" : "s"}</div>
    </button>`).join("");
  $("#tabs").innerHTML = [["all", "All", inRange.length], ...PKEYS.map((p) => [p, `${PLATFORMS[p].name} ${PLATFORMS[p].noun}`, counts[p]])]
    .map(([k, l, n]) => `<button class="tab" role="tab" aria-selected="${platform === k}" data-platform="${k}">${l}<span class="tab__n">${n}</span></button>`).join("");

  const sel = $("#accountFilter");
  sel.innerHTML = `<option value="all">All accounts (${accs.length})</option>` + PKEYS.flatMap((p) => accs.filter((a) => a.platform === p).map((a) => `<option value="${esc(a.key)}" ${a.key === account ? "selected" : ""}>${PLATFORMS[p].name} · ${esc(a.label || prettyHandle(a))}</option>`)).join("");

  renderFeed(accs);
}

function renderFeed(accs) {
  const { group, platform, range, account } = state.route;
  const feed = $("#feed");
  if (!state.config.groups.length) {
    feed.innerHTML = emptyState("Start with a group", "A group can be a set of brands, or one person and all of their accounts. Add a group, then add the accounts to track.", `<button class="btn btn--primary" data-action="new-group">Make a group ${svg("arrow")}</button>`);
    return;
  }
  if (!accs.length) {
    feed.innerHTML = emptyState("No accounts in this group", "Add a Reddit, Medium, Instagram, X or LinkedIn account to start tracking it.", `<button class="btn btn--primary" data-action="manage">Add accounts ${svg("arrow")}</button>`);
    return;
  }
  const items = itemsFor({ group, range, account, platform });
  if (!items.length) {
    const what = platform === "all" ? "posts" : PLATFORMS[platform].noun;
    const neverRan = !state.posts.updatedAt;
    const pending = accs.filter((a) => !state.posts.runs?.[a.key]).length;
    feed.innerHTML = emptyState(
      neverRan ? "Waiting for the first scrape" : `No new ${what} ${range === "today" ? "today" : range === "yesterday" ? "yesterday" : "in this range"}`,
      neverRan || pending ? `The scrape runs once a day. ${pending ? `${pending} account${pending > 1 ? "s have" : " has"} not been scraped yet. ` : ""}You can run it now from Sync and settings.` : `Nothing was posted by these accounts in this range. Try a longer range.`,
      range !== "30d" ? `<button class="btn btn--outline" data-range="30d">Show the last 30 days</button>` : "");
    return;
  }
  const byKey = Object.fromEntries(accs.map((a) => [a.key, a]));
  let lastDay = "", html = "";
  for (const i of items.slice(0, 400)) {
    const d = dayLabel(i.publishedAt);
    if (d !== lastDay) { html += `<div class="day">${esc(d)}</div>`; lastDay = d; }
    html += postCard(i, byKey[i.account]);
  }
  if (items.length > 400) html += `<p class="small" style="text-align:center">Showing the newest 400 of ${items.length}.</p>`;
  feed.innerHTML = html;
}

function postCard(i, acc = {}) {
  const P = PLATFORMS[i.platform];
  const m = i.metrics || {};
  const metrics = [["views", "views"], ["score", "points"], ["likes", "likes"], ["comments", "comments"], ["replies", "replies"], ["reposts", "reposts"]]
    .filter(([k]) => typeof m[k] === "number").map(([k, l]) => `<span>${fmtNum(m[k])} ${l}</span>`).join("");
  const isReddit = i.platform === "reddit";
  const title = !isReddit && i.title ? `<h3 class="post__title"><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a></h3>` : "";
  const on = isReddit && (i.title || i.context) ? `<p class="post__on">${i.context ? `<b>${esc(i.context)}</b>` : ""}${i.title ? ` on “${esc(i.title)}”` : ""}</p>` : "";
  const text = i.text ? `<p class="post__text${i.platform === "medium" ? " post__text--muted" : ""}">${esc(i.text)}</p>` : "";
  const thumb = i.thumb ? `<img class="post__thumb${i.platform === "instagram" ? " post__thumb--reel" : ""}" src="${esc(i.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : "";
  return `<article class="post">
    <div style="min-width:0">
      <div class="post__meta">${pmark(i.platform, true)}<span class="post__who">${esc(acc.label || prettyHandle(acc))}</span><span>${esc(prettyHandle(acc))}</span><span>·</span><time datetime="${esc(i.publishedAt)}" title="${esc(new Date(i.publishedAt).toLocaleString())}">${ago(i.publishedAt)}</time>${i.platform === "medium" && i.context ? `<span>·</span><span class="post__ctx">${esc(i.context)}</span>` : ""}</div>
      ${title}${on}${text}
      <div class="post__foot"><span>${P.name} ${P.one}</span>${metrics}<a class="link" href="${esc(i.url)}" target="_blank" rel="noopener">Open ${svg("out")}</a></div>
    </div>${thumb}
  </article>`;
}

const emptyState = (t, l, actions = "") => `<div class="empty"><img src="assets/kit/orb-128.png" alt=""><h2 class="title">${t}</h2><p class="lead">${l}</p>${actions}</div>`;

// ---------- manage dialog ----------
function runStatus(a) {
  const r = state.posts.runs?.[accKey(a)];
  if (!r) return `<span class="acc__status">Not scraped yet</span>`;
  if (r.status === "ok") return `<span class="acc__status acc__status--ok">${plural(r.count, a.platform)} found, ${ago(r.at)}</span>`;
  return `<span class="acc__status acc__status--err" title="${esc(r.message)}">${esc(r.message)}</span>`;
}

function renderManage() {
  const body = $("#manageBody");
  const opts = PKEYS.map((p) => `<option value="${p}">${PLATFORMS[p].name}</option>`).join("");
  body.innerHTML = `
    <form class="form-row form-row--2" data-form="add-group">
      <input class="input input--sm" name="name" placeholder="New group, for example Our brands" required maxlength="60" autocomplete="off">
      <button class="btn btn--primary">${svg("plus")}Add group</button>
    </form>
    ${state.config.groups.map((g) => `
      <section class="group" data-group="${esc(g.id)}">
        <div class="group__head">
          <span class="avatar" style="background:${tint(g.id)}">${esc(initials(g.name))}</span>
          <input class="group__name" value="${esc(g.name)}" data-rename="${esc(g.id)}" aria-label="Group name" maxlength="60">
          <button class="btn btn--ghost btn--sm icon-only" data-del-group="${esc(g.id)}" aria-label="Delete group ${esc(g.name)}">${svg("trash")}</button>
        </div>
        ${g.accounts.map((a) => `
          <div class="acc">
            ${pmark(a.platform, true)}
            <div class="acc__main"><div class="acc__label">${esc(a.label || prettyHandle(a))}</div><div class="acc__handle">${PLATFORMS[a.platform].name} ${PLATFORMS[a.platform].noun} · ${esc(prettyHandle(a))}</div>${runStatus(a)}</div>
            <button class="btn btn--ghost btn--sm icon-only" data-del-acc="${esc(g.id)}:${esc(a.id)}" aria-label="Remove ${esc(a.label || a.handle)}">${svg("trash")}</button>
          </div>`).join("")}
        <form class="group__add" data-form="add-acc" data-gid="${esc(g.id)}">
          <div class="form-row">
            <select class="select select--full" name="platform" aria-label="Platform" style="height:40px;font-size:15px">${opts}</select>
            <input class="input input--sm" name="handle" placeholder="${PLATFORMS.reddit.placeholder}" required autocomplete="off" aria-label="Account">
            <button class="btn btn--primary" style="height:40px">${svg("plus")}Add</button>
          </div>
          <input class="input input--sm" name="label" placeholder="Display name (optional)" autocomplete="off" style="margin-top:8px" aria-label="Display name">
        </form>
      </section>`).join("") || `<p class="small" style="margin:0">Groups hold the accounts you track. A group can be a set of brands, or one person and all of their accounts. The same account can sit in more than one group.</p>`}
    ${state.dirty ? `<div class="notice-bar" style="margin:0"><p>Changes are saved in this browser. Sync to GitHub so the daily scrape uses them.</p><button class="btn btn--primary btn--sm" data-action="sync">Sync now</button></div>` : ""}`;
}

// ---------- settings dialog ----------
function renderSettings() {
  const s = state.settings;
  const runs = Object.entries(state.posts.runs || {});
  const ok = runs.filter(([, r]) => r.status === "ok").length;
  const repoUrl = s.repo ? `https://github.com/${s.repo}` : "";
  $("#settingsBody").innerHTML = `
    <section>
      <h3 class="section-title">Daily scrape</h3>
      <dl class="kv">
        <dt>Last run</dt><dd>${state.posts.updatedAt ? `${new Date(state.posts.updatedAt).toLocaleString()} (${ago(state.posts.updatedAt)})` : "Not run yet"}</dd>
        <dt>Schedule</dt><dd>Every 24 hours at 06:00 UTC, and whenever groups are synced</dd>
        <dt>Accounts</dt><dd>${runs.length ? `${ok} of ${runs.length} scraped without errors` : "None scraped yet"}</dd>
        <dt>Items kept</dt><dd>${state.posts.items.length} from the last 60 days</dd>
      </dl>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn--primary btn--sm" data-action="run-scrape">Run scrape now</button>
        <button class="btn btn--outline btn--sm" data-action="reload">Reload data</button>
      </div>
    </section>

    <form data-form="settings" class="stack">
      <h3 class="section-title" style="margin:0">GitHub connection</h3>
      <p class="hint" style="margin:-6px 0 0">Needed to sync groups and to start a scrape from here. The token stays in this browser.</p>
      <div class="field"><label class="label" for="s-repo">Repository</label><input id="s-repo" class="input input--sm" name="repo" value="${esc(s.repo || "")}" placeholder="owner/name" autocomplete="off"></div>
      <div class="field"><label class="label" for="s-branch">Branch</label><input id="s-branch" class="input input--sm" name="branch" value="${esc(s.branch || "main")}" autocomplete="off"></div>
      <div class="field"><label class="label" for="s-token">Access token</label><input id="s-token" class="input input--sm" type="password" name="token" value="${esc(s.token || "")}" placeholder="github_pat_…" autocomplete="off">
        <p class="hint">Make a <a class="link" style="font-size:12px" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">fine-grained token</a> for this repository only, with <b>Contents</b> and <b>Actions</b> set to read and write.</p></div>
      <div class="btn-row"><button class="btn btn--primary btn--sm">Save connection</button><button type="button" class="btn btn--outline btn--sm" data-action="sync">Sync groups to GitHub</button></div>
    </form>

    <section>
      <h3 class="section-title">Platform keys</h3>
      <p class="small" style="margin:0">Medium works with no keys. The others need keys added as repository secrets${repoUrl ? ` in <a class="link" style="font-size:12px" href="${repoUrl}/settings/secrets/actions" target="_blank" rel="noopener">Settings, Secrets, Actions</a>` : ""}:</p>
      <dl class="kv" style="margin-top:10px">
        <dt>Reddit</dt><dd><code>REDDIT_CLIENT_ID</code> and <code>REDDIT_CLIENT_SECRET</code> from a free script app</dd>
        <dt>X</dt><dd><code>X_BEARER_TOKEN</code> from the X API, or <code>APIFY_TOKEN</code></dd>
        <dt>LinkedIn</dt><dd><code>APIFY_TOKEN</code></dd>
        <dt>Instagram</dt><dd>Tries a free lookup first, then <code>APIFY_TOKEN</code></dd>
      </dl>
    </section>

    <section>
      <h3 class="section-title">Backup</h3>
      <div class="btn-row"><button class="btn btn--outline btn--sm" data-action="export">Export groups</button><label class="btn btn--outline btn--sm">Import groups<input type="file" accept="application/json" data-action="import" hidden></label></div>
    </section>`;
}

// ---------- GitHub API ----------
async function gh(path, opts = {}) {
  const { repo, token } = state.settings;
  if (!repo || !token) { openSettings(); throw new Error("Add the repository and an access token first."); }
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, { ...opts, headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28", ...(opts.headers || {}) } });
  if (!res.ok) { let m = `GitHub said ${res.status}`; try { m += `: ${(await res.json()).message}`; } catch {} throw new Error(m); }
  return res.status === 204 ? null : res.json();
}
const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

async function syncConfig() {
  const branch = state.settings.branch || "main";
  const file = "data/config.json";
  let sha;
  try { sha = (await gh(`/contents/${file}?ref=${encodeURIComponent(branch)}`)).sha; } catch (e) { if (!/404/.test(e.message)) throw e; }
  const content = JSON.stringify(state.config, null, 2) + "\n";
  await gh(`/contents/${file}`, { method: "PUT", body: JSON.stringify({ message: "Update tracked groups and accounts", content: b64(content), sha, branch }) });
  state.remoteConfig = structuredClone(state.config);
  saveDraft();
  toast("Groups synced. A scrape starts now and takes a few minutes.");
  refresh();
}
async function runScrape() {
  await gh(`/actions/workflows/scrape.yml/dispatches`, { method: "POST", body: JSON.stringify({ ref: state.settings.branch || "main" }) });
  toast("Scrape started. Reload data in a few minutes.");
}

// ---------- events ----------
let toastTimer;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3800); }
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message || String(e)); } };
function refresh() { render(); if ($("#manageDlg").open) renderManage(); if ($("#settingsDlg").open) renderSettings(); }
function openManage() { renderManage(); $("#manageDlg").showModal(); document.body.classList.remove("side-open"); }
function openSettings() { renderSettings(); if (!$("#settingsDlg").open) $("#settingsDlg").showModal(); document.body.classList.remove("side-open"); }

const actions = {
  "open-side": () => document.body.classList.add("side-open"),
  "close-side": () => document.body.classList.remove("side-open"),
  manage: openManage,
  settings: openSettings,
  "new-group": () => { openManage(); $('#manageBody [name="name"]').focus(); },
  sync: guard(syncConfig),
  "run-scrape": guard(runScrape),
  reload: guard(async () => { await loadData(); refresh(); toast("Data reloaded."); }),
  export: () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state.config, null, 2)], { type: "application/json" }));
    a.download = "pulse-groups.json"; a.click();
  },
};

document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-action],[data-range],[data-platform],[data-del-group],[data-del-acc],[data-close]");
  if (!t || t.matches("input")) return;
  if (t.dataset.close !== undefined) return t.closest("dialog").close();
  if (t.dataset.action && actions[t.dataset.action]) { e.preventDefault(); return actions[t.dataset.action](); }
  if (t.dataset.range) return go({ range: t.dataset.range });
  if (t.dataset.platform) return go({ platform: t.dataset.platform });
  if (t.dataset.delGroup) {
    const g = state.config.groups.find((x) => x.id === t.dataset.delGroup);
    if (!confirm(`Delete the group "${g.name}" and its ${g.accounts.length} account${g.accounts.length === 1 ? "" : "s"}?`)) return;
    state.config.groups = state.config.groups.filter((x) => x !== g);
    saveDraft(); refresh();
  }
  if (t.dataset.delAcc) {
    const [gid, aid] = t.dataset.delAcc.split(":");
    const g = state.config.groups.find((x) => x.id === gid);
    g.accounts = g.accounts.filter((a) => a.id !== aid);
    saveDraft(); refresh();
  }
});
// close dialogs on backdrop click
document.querySelectorAll("dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));

document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "accountFilter") return go({ account: t.value });
  if (t.name === "platform" && t.closest("[data-form=add-acc]")) t.form.handle.placeholder = PLATFORMS[t.value].placeholder;
  if (t.dataset.rename) {
    const g = state.config.groups.find((x) => x.id === t.dataset.rename);
    if (t.value.trim()) { g.name = t.value.trim(); saveDraft(); render(); } else t.value = g.name;
  }
  if (t.dataset.action === "import" && t.files[0]) {
    t.files[0].text().then((txt) => {
      const cfg = JSON.parse(txt);
      if (!Array.isArray(cfg.groups)) throw new Error("That file has no groups.");
      state.config = cfg; saveDraft(); refresh(); toast("Groups imported. Sync to save them.");
    }).catch((err) => toast(err.message));
  }
});

document.addEventListener("submit", (e) => {
  const f = e.target;
  const kind = f.dataset.form;
  if (!kind) return;
  e.preventDefault();
  if (kind === "add-group") {
    const id = uid();
    state.config.groups.push({ id, name: f.name.value.trim(), accounts: [] });
    saveDraft(); refresh();
    $(`[data-gid="${id}"] [name=handle]`)?.focus();
  }
  if (kind === "add-acc") {
    const g = state.config.groups.find((x) => x.id === f.dataset.gid);
    const platform = f.platform.value;
    const handle = normalizeHandle(platform, f.handle.value);
    if (!handle) return toast("That does not look like an account name or link.");
    const a = { id: uid(), platform, handle, label: f.label.value.trim() || undefined };
    if (g.accounts.some((x) => accKey(x) === accKey(a))) return toast("That account is already in this group.");
    g.accounts.push(a);
    saveDraft(); refresh();
    const nf = $(`[data-gid="${g.id}"]`); nf.platform.value = platform; nf.handle.placeholder = PLATFORMS[platform].placeholder; nf.handle.focus();
  }
  if (kind === "settings") {
    state.settings = { repo: f.repo.value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, ""), branch: f.branch.value.trim() || "main", token: f.token.value.trim() };
    localStorage.setItem(LS.settings, JSON.stringify(state.settings));
    toast("Connection saved in this browser.");
  }
});

window.addEventListener("hashchange", () => { readRoute(); render(); document.body.classList.remove("side-open"); window.scrollTo({ top: 0 }); });

readRoute();
await loadData();
render();

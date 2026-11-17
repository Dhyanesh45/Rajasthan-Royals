/* Halla BOL web dashboard: a static port of app.py. Same rating maths, filters and views; runs fully in the browser.
   Data: data/dashboard.json (built by deploy/make_web.py). Charts: Plotly.js. Chat: chat.js (rule-based assistant). */
"use strict";

const C = { PINK: "#E5007D", PINK_DEEP: "#C90068", PINK_SOFT: "#FCEAF3", PINK_LINE: "#F5C7DF", INK: "#25222B", MUTED: "#77717D",
  LINE: "#EBE5EB", GRID: "#F2EDF2", FADED: "#D5CCD7", INK_SOFT: "#3B3442", CARD: "#FFFFFF", MARK: "#8FB0F3", BLUE: "#2563EB", BLUE_INK: "#1D4ED8" };
const FONT = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
const PINK_SCALE = [[0, "#FFFFFF"], [0.15, C.PINK_SOFT], [0.45, "#F49AC8"], [0.75, C.PINK], [1, "#7A0043"]];
const MEDAL = { 1: "🥇", 2: "🥈", 3: "🥉" };
const TIE_GAP = 0.01;
const RETAINED = "Retained", RELEASED = "Not Retained / Released", PENDING = "Pending / Unknown";
const STATUSES = [RETAINED, RELEASED, PENDING];
const SEASON_OPTS = { "All": [2022, 2026], "2025-2026": [2025, 2026], "2024-2026": [2024, 2026], "2026": [2026, 2026],
  "2025": [2025, 2025], "2024": [2024, 2024], "2023": [2023, 2023], "2022": [2022, 2022] };
const PLOT_CFG = { displayModeBar: false, responsive: true };

let D = null;            // dashboard.json
let S = null;            // UI state
let R = null;            // last computed result
let DEFAULTS = null;
const $ = (id) => document.getElementById(id);
/* motion layer (web/motion.js): presentation only, optional; every call is guarded so the app works without it */
const MO = () => (typeof window !== "undefined" && window.HBMotion) || null;

/* ------------------------------------------------------------------ formatting (matches Python format specs) */
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function f(v, d = 2, plus = false) {
  if (v === null || v === undefined || Number.isNaN(v)) return "n/a";
  const s = Number(v).toFixed(d);
  return plus && Number(v) >= 0 ? "+" + s : s;
}
// same rounding as Python's "{:.0%}" in the report: multiply by 100, then round exact halves to the even number
// (72.5 -> 72, 69.5 -> 70), so the dashboard never shows 73% where the report says 72%
const roundHalfEven = (x) => { const r = Math.round(x); return Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0 ? r - 1 : r; };
const pct = (v) => (v === null || v === undefined) ? "n/a" : roundHalfEven(Number(v) * 100) + "%";
const isNum = (v) => typeof v === "number" && !Number.isNaN(v);

/* ------------------------------------------------------------------ maths */
function zscore(arr) {
  const n = arr.length, mean = arr.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));   // pandas .std() = sample sd
  return arr.map((v) => (v - mean) / sd);
}
function median(arr) {
  const s = [...arr].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// difflib.SequenceMatcher(None, a, b).ratio() for short strings (no autojunk below 200 chars)
function seqRatio(a, b) {
  if (!a.length && !b.length) return 1;
  const matches = (alo, ahi, blo, bhi) => {
    let best = [alo, blo, 0], j2len = new Map();
    for (let i = alo; i < ahi; i++) {
      const next = new Map();
      for (let j = blo; j < bhi; j++) {
        if (a[i] !== b[j]) continue;
        const k = (j2len.get(j - 1) || 0) + 1;
        next.set(j, k);
        if (k > best[2]) best = [i - k + 1, j - k + 1, k];
      }
      j2len = next;
    }
    const [i, j, k] = best;
    if (!k) return 0;
    return k + (alo < i && blo < j ? matches(alo, i, blo, j) : 0) + (i + k < ahi && j + k < bhi ? matches(i + k, ahi, j + k, bhi) : 0);
  };
  return 2 * matches(0, a.length, 0, b.length) / (a.length + b.length);
}

/* Re-rate from match-level rows for a season / competition subset (same formulas and shrinkage as the pipeline). */
function rerate(P, role, seasons, comp) {
  const M = D["matches_" + role], sh = D.meta.shrinkage[role], prior = D.meta.consistency_prior;
  const [lo, hi] = SEASON_OPTS[seasons];
  const keys = ["pn", "pv", "nn", "nv", "pr", "nr", "pw", "pwpa", "ipl_n", "pl", "nl", "pq", "pwin"];
  const agg = new Map();
  for (let i = 0; i < M.pid.length; i++) {
    const s = M.season[i];
    if (s < lo || s > hi || (comp !== "All" && M.competition[i] !== comp)) continue;
    const pid = M.pid[i];
    let a = agg.get(pid);
    if (!a) { a = { matches: 0, last_season: -Infinity }; keys.forEach((k) => (a[k] = 0)); agg.set(pid, a); }
    keys.forEach((k) => (a[k] += M[k][i]));
    a.matches += 1; a.last_season = Math.max(a.last_season, s);
  }
  const k = role === "bat" ? 100 : 6, out = [];
  for (const p of P) {
    const a = agg.get(p.pid);
    if (!a || !(a.pn > 0 && a.nn > 0)) continue;
    const q = { pn: a.pn, nn: a.nn, balls: a.pn + a.nn, pw: a.pw,
      p_rv100: 100 * a.pv / (a.pn + sh.kp), n_rv100: 100 * a.nv / (a.nn + sh.kn) };
    q.delta = q.p_rv100 - q.n_rv100;
    q.consistency = (a.pwin + sh.league * prior) / (a.pq + prior);
    q.pressure_wpa100 = 100 * a.pwpa / a.pn;
    q.ipl_share = a.ipl_n / q.balls;
    q.pressure_rate = role === "bat" ? k * a.pr / a.pn : k * a.pr / a.pl; q.normal_rate = role === "bat" ? k * a.nr / a.nn : k * a.nr / a.nl;   // economy per legal ball
    q.matches = a.matches; q.last_season = a.last_season;
    out.push({ ...p, ...q });
  }
  return out;
}

function tiebreak(rows) {
  const o = [...rows];
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < o.length - 1; i++) {
      const a = o[i], c = o[i + 1];
      if (Math.abs(a.score - c.score) < TIE_GAP && (a.top10_share ?? 0) < (c.top10_share ?? 0)) { o[i] = c; o[i + 1] = a; changed = true; }
    }
  }
  return o;
}

/* ------------------------------------------------------------------ state */
function initState() {
  const off = D.meta.official;
  DEFAULTS = { w_p: Math.round(off.W_PRESSURE * 100), w_d: Math.round(off.W_DELTA * 100), w_c: Math.round(off.W_CONSISTENCY * 100),
    min_p: off.MIN_P_BALLS, min_b: off.MIN_ALL_BALLS, since: off.RECENT_FROM, seasons: "All", competition: "All" };
  const qp = typeof location !== "undefined" ? new URLSearchParams(location.search).get("role") : null;
  S = { ...DEFAULTS, role: qp === "Bowlers" ? "Bowlers" : "Batters", min_ipl: 0, top_n: 10, view: "Chart",
    ptype: "All", hand: "All", arm: "All", btype: "All", pace: "All", phase: "All", ret: "All", search: "", countries: new Set(), styles: new Set(),
    tab: 0, profile: null, testStatus: null, gridInn: 2, gridMetric: "leverage" };
}
const roleKey = () => (S.role === "Batters" ? "bat" : "bowl");

const armOf = (style) => (/left-arm/i.test(style || "") ? "Left-arm" : /right-arm/i.test(style || "") ? "Right-arm" : "");
function compute() {
  const role = roleKey();
  let P = D["players_" + role];
  if (S.seasons !== "All" || S.competition !== "All") P = rerate(P, role, S.seasons, S.competition);
  let w_p = S.w_p, w_d = S.w_d, w_c = S.w_c, tot = w_p + w_d + w_c;
  const zero = tot === 0;
  if (zero) { w_p = 100; tot = 100; }
  let pool = P.filter((p) => p.pn >= S.min_p && p.balls >= S.min_b && p.last_season >= S.since).map((p) => ({ ...p }));
  if (pool.length > 1) {
    const zp = zscore(pool.map((p) => p.p_rv100)), zd = zscore(pool.map((p) => p.delta)), zc = zscore(pool.map((p) => p.consistency));
    pool.forEach((p, i) => (p.score = (w_p / tot) * zp[i] + (w_d / tot) * zd[i] + (w_c / tot) * zc[i]));
  } else pool.forEach((p) => (p.score = 0));
  pool.sort((a, b) => b.score - a.score);
  pool = tiebreak(pool);
  // retention is attached after scoring and ranking, so it can never change a rating or an overall rank
  pool.forEach((p, i) => { p.rank = i + 1; p.retention_status = D.retention[String(p.pid)] || PENDING; });

  const COUNTRIES = allCountries();
  const chosen = COUNTRIES.filter((c) => S.countries.has(c));
  let view = pool.filter((p) => {
    if (chosen.length && chosen.length < COUNTRIES.length && !chosen.includes(p.country)) return false;
    if (S.ptype === "Indian" && p.overseas !== "No") return false;
    if (S.ptype === "Overseas" && p.overseas !== "Yes") return false;
    if (role === "bat" && S.hand !== "All" && p.style !== S.hand) return false;
    if (role === "bowl" && S.pace !== "All" && p.pace_spin !== S.pace) return false;
    if (role === "bowl" && S.arm !== "All" && armOf(p.style) !== S.arm) return false;
    if (role === "bat" && S.btype !== "All" && p.bat_role !== S.btype) return false;
    if (role === "bowl" && S.styles.size && !S.styles.has(p.style)) return false;
    if (S.phase !== "All" && p.best_phase !== S.phase) return false;
    if (S.ret !== "All" && p.retention_status !== S.ret) return false;
    if (p.ipl_share * 100 < S.min_ipl) return false;
    return true;
  });
  let fuzzy = null;
  const q = S.search.trim();
  if (q) {
    const ql = q.toLowerCase();
    let hit = view.filter((p) => p.name.toLowerCase().includes(ql));
    if (!hit.length && view.length) {   // voice input often mishears names: fall back to the closest-sounding names
      const sim = (n) => Math.max(seqRatio(ql, n.toLowerCase()), ...n.toLowerCase().split(/\s+/).map((t) => seqRatio(ql, t)));
      hit = view.filter((p) => sim(p.name) >= 0.72);
      if (hit.length) fuzzy = `No exact match for "${q}". Showing the closest names.`;
    }
    view = hit;
  }
  view = view.map((p, i) => ({ ...p, rank_in_view: i + 1 }));
  const official = S.w_p === DEFAULTS.w_p && S.w_d === DEFAULTS.w_d && S.w_c === DEFAULTS.w_c && S.min_p === DEFAULTS.min_p &&
    S.min_b === DEFAULTS.min_b && S.since === DEFAULTS.since && S.seasons === "All" && S.competition === "All";
  const subTop = new Set(P.filter((p) => p.official_rank !== null && p.official_rank <= 10).map((p) => p.pid));
  const overlap = pool.slice(0, 10).filter((p) => subTop.has(p.pid)).length;
  return { role, P, pool, view, filtered: view.length < pool.length, official, overlap, zero, chosen, COUNTRIES, fuzzy,
    w: [w_p, w_d, w_c, tot] };
}

let _countries = null;
function allCountries() {
  if (!_countries) {
    const s = new Set(D.countries);
    D.players_bat.forEach((p) => s.add(p.country)); D.players_bowl.forEach((p) => s.add(p.country));
    _countries = [...s].sort();
  }
  return _countries;
}

/* ------------------------------------------------------------------ small UI builders */
const sec = (title, sub, gap) => `<div class="sec${gap ? " gap" : ""}"><h3>${esc(title)}</h3>${sub ? `<p>${esc(sub)}</p>` : ""}</div>`;
/* KPI icons: decorative (aria-hidden), 24px Lucide-style strokes */
const KPI_ICON = {
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
};
const kpiIcon = (n) => n ? `<span class="kpi-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${KPI_ICON[n]}</svg></span>` : "";
function kpis(items) {
  return `<div class="kpis" style="--n:${items.length}">` + items.map((k) => `<div class="kpi${k.tone ? " t-" + k.tone : ""}"><div class="kpi-label">${kpiIcon(k.icon)}<span>${esc(k.label)}</span>` +
    (k.help ? `<span class="q" title="${esc(k.help)}">?</span>` : "") + `</div><div class="kpi-value"><span data-mo-key="kpi:${esc(k.label)}">${esc(k.value)}</span>` +
    (k.unit ? ` <small>${esc(k.unit)}</small>` : "") + `</div>${k.sub ? `<div class="kpi-sub">${esc(k.sub)}</div>` : ""}</div>`).join("") + "</div>";
}
function select(id, opts, value, label) {
  return `<select class="dd" id="${id}" aria-label="${esc(label)}">` +
    opts.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(value) ? " selected" : ""}>${esc(t)}</option>`).join("") + "</select>";
}

/* Sortable table. cols: [{key, label, fmt(v,row), num, prog, wrap, help}] */
const TBL = {};
function table(id, rows, cols, opts = {}) {
  const st = TBL[id] || (TBL[id] = { key: null, asc: true });
  let data = rows;
  if (st.key) {
    data = [...rows].sort((a, b) => {
      const x = a[st.key], y = b[st.key];
      if (x === y) return 0; if (x === null || x === undefined) return 1; if (y === null || y === undefined) return -1;
      return (x < y ? -1 : 1) * (st.asc ? 1 : -1);
    });
  }
  const head = cols.map((c) => `<th class="sortable${c.num ? " n" : ""}" data-k="${esc(c.key)}"${c.help ? ` title="${esc(c.help)}"` : ""}>${esc(c.label)}` +
    (st.key === c.key ? `<span class="arr">${st.asc ? "↑" : "↓"}</span>` : "") + "</th>").join("");
  const body = data.map((r) => "<tr>" + cols.map((c) => {
    const v = r[c.key];
    if (c.prog) {
      const w = isNum(v) ? Math.max(0, Math.min(1, v)) * 100 : 0;
      return `<td><span class="prog"><i><b style="width:${w.toFixed(0)}%"></b></i>${esc(c.fmt ? c.fmt(v, r) : v)}</span></td>`;
    }
    const cls = [c.num ? "n" : "", c.wrap ? "wrap" : "", c.cls ? c.cls(v) : ""].filter(Boolean).join(" ");
    const txt = esc(c.fmt ? c.fmt(v, r) : (v ?? ""));
    const inner = c.link && r.pid !== undefined ? `<button type="button" class="plink" data-pid="${r.pid}" title="Open ${txt}'s profile">${txt}</button>` : txt;
    return `<td${cls ? ` class="${cls}"` : ""}>${inner}</td>`;
  }).join("") + "</tr>").join("");
  const h = opts.height ? ` style="max-height:${opts.height}px"` : "";
  return `<div class="tbl" id="${id}"${h}><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
function bindTables(root, rerender) {
  root.querySelectorAll(".tbl th.sortable").forEach((th) => th.addEventListener("click", () => {
    const id = th.closest(".tbl").id, st = TBL[id], k = th.dataset.k;
    if (st.key === k) st.asc = !st.asc; else { st.key = k; st.asc = !th.classList.contains("n"); }
    if (!th.classList.contains("n") && st.key === k) { /* text columns: first click ascending */ }
    rerender();
  }));
}

/* checkbox popover (countries, bowling styles) */
function checkPop(host, { id, label, items, chosen, onChange, all = true }) {
  const n = items.filter((i) => chosen.has(i)).length;
  const first = items.find((i) => chosen.has(i));
  const text = n === 0 || n === items.length ? label : n === 1 ? first : `${first} +${n - 1}`;
  host.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="true" aria-expanded="false">${esc(text)}</button>
    <div class="pop-body" hidden>${all ? `<div class="pop-actions"><button type="button" class="btn" data-a="all">Select all</button><button type="button" class="btn" data-a="clear">Clear</button></div>` : ""}
    <div class="checks">${items.map((c) => `<label><input type="checkbox" value="${esc(c)}"${chosen.has(c) ? " checked" : ""}>${esc(c)}</label>`).join("")}</div></div>`;
  const btn = host.querySelector(".dd-btn"), body = host.querySelector(".pop-body");
  const setOpen = (o) => { body.hidden = !o; btn.setAttribute("aria-expanded", String(o)); };
  if (OPEN_POPS.has(host.id)) setOpen(true);      // stays open while you tick boxes, even though the panel behind it re-renders
  btn.addEventListener("click", (e) => { e.stopPropagation(); const o = body.hidden; setOpen(o); o ? OPEN_POPS.add(host.id) : OPEN_POPS.delete(host.id); });
  body.addEventListener("click", (e) => e.stopPropagation());
  body.querySelectorAll("input").forEach((cb) => cb.addEventListener("change", () => {
    cb.checked ? chosen.add(cb.value) : chosen.delete(cb.value); onChange();
  }));
  body.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.a === "all") items.forEach((i) => chosen.add(i)); else chosen.clear();
    onChange();
  }));
}
const OPEN_POPS = new Set();
if (typeof document !== "undefined") document.addEventListener("click", () => document.querySelectorAll(".pop").forEach((p) => {
  OPEN_POPS.delete(p.id); const b = p.querySelector(".pop-body"); if (b) { b.hidden = true; p.querySelector(".dd-btn").setAttribute("aria-expanded", "false"); }
}));

/* ------------------------------------------------------------------ charts */
function layout(height, legend = true, extra = {}) {
  const axis = { showgrid: true, gridcolor: C.GRID, gridwidth: 1, zeroline: false, linecolor: "rgba(0,0,0,0)", ticks: "", automargin: true,
    tickfont: { color: C.MUTED, size: 11 }, title: { font: { color: C.MUTED, size: 12 } } };
  return Object.assign({
    height, font: { family: FONT, size: 12, color: C.INK }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    margin: { l: 6, r: 18, t: 14, b: 8 }, showlegend: legend, barcornerradius: 4,
    hoverlabel: { bgcolor: C.CARD, bordercolor: C.LINE, align: "left", font: { family: FONT, size: 12.5, color: C.INK } },
    legend: { orientation: "h", yanchor: "bottom", y: 1.0, xanchor: "right", x: 1, font: { size: 11.5, color: C.MUTED }, bgcolor: "rgba(0,0,0,0)" },
    xaxis: JSON.parse(JSON.stringify(axis)), yaxis: JSON.parse(JSON.stringify(axis)),
  }, extra);
}
function plot(id, traces, lay) { const el = $(id); if (el && window.Plotly) Plotly.react(el, traces, lay, PLOT_CFG); }

function rankingChart(id, rows, rateLabel, rateFmt) {
  const n = rows.length, names = rows.map((r) => r.name);
  const sel = R.view.slice(0, 10)[S.spot || 0], selPid = sel ? sel.pid : null;   // the player shown in the report above
  const nameW = Math.round(Math.max(...names.map((s) => s.length)) * 7.6) + 12, rankW = 52, left = rankW + nameW + 10;
  const ys = rows.map((r) => "r" + r.rank);
  const cd = rows.map((r) => [r.name, r.country, r.ipl_2026_team, r.pn, f(r.p_rv100, 1, true), r.consistency, r.pressure_rate, r.matches, r.overall_rank]);
  // tooltip: name in pink, labels muted, values bright (colours follow the active theme)
  const L = (t) => `<span style="color:${C.MUTED}">${t}</span>`, V = (t) => `<span style="color:${C.INK}"><b>${t}</b></span>`;
  const hover = `<span style="color:${C.INK};font-size:14px"><b>%{customdata[0]}</b></span><br>` +
    `<span style="color:${C.MUTED}">%{customdata[1]} · %{customdata[2]}</span><br><br>` +
    `${L("Pressure rating")}  ${V("%{x:.2f}")}   ${L("Overall rank")}  ${V("#%{customdata[8]}")}<br>` +
    `${L("Pressure value")}  ${V("%{customdata[4]}")} ${L("per 100 balls")}<br>` +
    `${L(rateLabel)}  ${V(`%{customdata[6]:${rateFmt}}`)}   ${L("Consistency")}  ${V("%{customdata[5]:.0%}")}<br>` +
    `${L("Matches")}  ${V("%{customdata[7]}")}   ${L("Pressure balls")}  ${V("%{customdata[3]}")}<extra></extra>`;
  const lay = layout(Math.max(150, 36 * n + 80), false, { bargap: 0.38, margin: { l: left, r: 44, t: 8, b: 6 } });
  lay.yaxis = Object.assign(lay.yaxis, { categoryorder: "array", categoryarray: [...ys].reverse(), showgrid: false, linecolor: "rgba(0,0,0,0)", showticklabels: false, automargin: false });
  lay.xaxis = Object.assign(lay.xaxis, { title: { text: "Pressure rating", font: { color: C.MUTED, size: 12 } }, rangemode: "tozero", tickformat: ".1f" });
  lay.annotations = [];
  rows.forEach((r, i) => {
    const y = ys[i];
    lay.annotations.push({ xref: "paper", x: 0, xshift: -left + 6, xanchor: "left", yref: "y", y, showarrow: false, text: "", font: { size: 1 } });   // keeps 3 annotations per row (click mapping)
    lay.annotations.push({ xref: "paper", x: 0, xshift: -left + 10, xanchor: "left", yref: "y", y, showarrow: false,
      text: r.rank <= 3 ? `<b>${r.rank}</b>` : `<span style="color:${C.MUTED}">${r.rank}</span>`, font: { size: 13, family: FONT, color: r.rank === 1 ? C.PINK_DEEP : C.INK } });
    lay.annotations.push({ xref: "paper", x: 0, xshift: -left + rankW, xanchor: "left", yref: "y", y, showarrow: false, captureevents: true,
      hovertext: `Open ${esc(r.name)}'s profile`, text: r.rank === 1 ? `<b>${esc(r.name)}</b>` : esc(r.name), font: { size: 13, color: C.INK, family: FONT } });
  });
  plot(id, [{ type: "bar", orientation: "h", x: rows.map((r) => r.score), y: ys, customdata: cd, hovertemplate: hover,
    marker: { color: rows.map((r) => (r.pid === selPid ? C.PINK : C.MARK)) }, text: rows.map((r) => f(r.score)), textposition: "outside",
    cliponaxis: false, textfont: { color: C.INK, size: 12 } }], lay);
  const el = $(id);
  if (el && el.on) {
    el.removeAllListeners && (el.removeAllListeners("plotly_click"), el.removeAllListeners("plotly_clickannotation"));
    el.on("plotly_click", (d) => { const p = d.points && d.points[0]; if (p) openProfile(rows[p.pointIndex].pid); });
    el.on("plotly_clickannotation", (e) => { const r = rows[Math.floor(e.index / 3)]; if (r) openProfile(r.pid); });
  }
}

/* ------------------------------------------------------------------ render */
function renderSidebar() {
  document.querySelectorAll(".seg button").forEach((b) => { const on = b.dataset.role === S.role; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  for (const k of ["w_p", "w_d", "w_c", "min_p", "min_b", "min_ipl", "top_n"]) { $(k).value = S[k]; }
  $("min_p").min = D.meta.pool_min_pressure_balls;
  // slider track fill (display only): share of the range below the current value
  for (const k of ["w_p", "w_d", "w_c", "min_p", "min_b", "min_ipl", "top_n"]) { const e = $(k), lo = Number(e.min || 0), hi = Number(e.max || 100);
    e.style.setProperty("--fill", `${hi > lo ? ((Number(e.value) - lo) / (hi - lo)) * 100 : 0}%`); }
  const setv = (id, v) => { const e = $(id); v = String(v); if (e.textContent !== v) { const had = e.textContent !== ""; e.textContent = v; if (had) MO()?.bump(e); } };
  setv("w_p_v", S.w_p); setv("w_d_v", S.w_d); setv("w_c_v", S.w_c);
  setv("min_p_v", S.min_p); setv("min_b_v", S.min_b); setv("min_ipl_v", S.min_ipl + "%"); setv("top_n_v", S.top_n);
  $("since").value = S.since; $("seasons").value = S.seasons; $("competition").value = S.competition;
  const hb = R.role === "bat", hs = $("hand");
  hs.innerHTML = (hb ? [["All", "Both hands"], ["Right-handed", "Right-handed"], ["Left-handed", "Left-handed"]]
                     : [["All", "Both arms"], ["Right-arm", "Right-arm"], ["Left-arm", "Left-arm"]]).map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
  hs.value = hb ? S.hand : S.arm; hs.setAttribute("aria-label", hb ? "Batting hand" : "Bowling arm");
  const bt = $("btype"); bt.hidden = !hb; bt.value = S.btype;
  const [w_p, w_d, w_c, tot] = R.w;
  $("weights").innerHTML = `<span>Pressure <b>${pct(w_p / tot)}</b></span><span>Vs normal <b>${pct(w_d / tot)}</b></span><span>Consistency <b>${pct(w_c / tot)}</b></span>`;
  $("zero_note").hidden = !R.zero;
  $("reset").disabled = R.official;
  const bowl = R.role === "bowl";
  $("style_wrap").hidden = !bowl;
  if (bowl) {
    const styles = [...new Set(R.P.map((p) => p.style).filter(Boolean))].sort();
    checkPop($("style_pop"), { label: "All styles", items: styles, chosen: S.styles, onChange: update, all: false });
  }
}

function renderHeader() {
  const ctxComp = { All: "IPL & T20I", IPL: "IPL", T20I: "T20I" }[S.competition], years = S.seasons === "All" ? "2022-2026" : S.seasons;
  const status = R.official ? '<div class="status ok"><i></i>Submitted settings</div>' : '<div class="status custom"><i></i>Custom settings: rankings differ from the report</div>';
  $("head").innerHTML = `<div>
    <div class="title">Pressure Ratings <span>· ${esc(S.role)}</span></div><p class="sub">See how ${S.role.toLowerCase()} perform when the game gets tight. <em>${esc(ctxComp)} · ${esc(years)}</em></p></div>${status}`;
  const q = D.meta.pressure_q;
  $("kpis").outerHTML = kpis([
    { label: "Eligible players", value: R.pool.length, sub: `${S.min_p}+ pressure balls · since ${S.since}`, tone: "pink", icon: "users" },
    { label: "Players shown", value: R.view.length, sub: R.filtered ? "after your filters" : "no filters on", tone: "blue", icon: "eye" },
    { label: "Same as submitted top 10", value: R.overlap, unit: "/ 10", sub: R.overlap === 10 ? "matches the report" : "differs from the report",
      tone: R.overlap === 10 ? "green" : "amber", icon: R.overlap === 10 ? "check" : "alert",
      help: "How many players in the current top 10 are also in the submitted top 10" },
    { label: "Pressure balls", value: `Top ${pct(q)}`, sub: "biggest swings in win chance", tone: "purple", icon: "bolt",
      help: `A pressure ball is one where the result could swing the most: the top ${pct(q)} of all balls (leverage ${f(D.meta.threshold)} or more)` },
  ]).replace('<div class="kpis"', '<section class="kpis" id="kpis" aria-label="Key numbers"').replace(/<\/div>$/, "</section>");
  MO()?.count($("kpis"));
  syncRail();
}

const rateInfo = () => (R.role === "bat" ? ["Strike rate", ".1f", 1] : ["Economy", ".2f", 2]);
function colsFor() {
  const [RATE, , dp] = rateInfo(), bat = R.role === "bat";
  const cols = [
    { key: "rank", label: "Rank", num: true },
    ...(R.filtered && !S.search.trim() ? [{ key: "rank_in_view", label: "Filtered rank", num: true }] : []),   // a search shows the real rank only
    { key: "name", label: "Player", link: true }, { key: "country", label: "Country" }, { key: "ipl_2026_team", label: "IPL 2026 team" },
    { key: "retention_status", label: "IPL 2027 retention" }, ...(bat ? [{ key: "bat_role", label: "Batter type" }] : []), { key: "style", label: bat ? "Hand" : "Style" }, { key: "best_phase", label: "Best phase" },
    { key: "matches", label: "Matches", num: true, help: `Rated matches the player ${bat ? "batted in" : "bowled in"}: IPL and T20Is between established nations, 2022-2026` },
    { key: "pn", label: "Pressure balls", num: true },
    { key: "pressure_rate", label: `${RATE} (pressure)`, num: true, fmt: (v) => f(v, dp) },
    { key: "normal_rate", label: `${RATE} (normal)`, num: true, fmt: (v) => f(v, dp) },
    { key: "pw", label: bat ? "Dismissals" : "Wickets", num: true },
    { key: "p_rv100", label: "Pressure value", num: true, fmt: (v) => f(v, 1, true), help: "Runs added per 100 pressure balls, compared with other players in the same situation" },
    { key: "n_rv100", label: "Normal value", num: true, fmt: (v) => f(v, 1, true), help: "Runs added per 100 normal balls, compared with other players in the same situation" },
    { key: "delta", label: "Pressure vs normal", num: true, fmt: (v) => f(v, 1, true) },
    { key: "consistency", label: "Consistency", prog: true, fmt: (v) => f(v, 2), help: "Share of pressure matches where the player beat the average for that situation" },
    { key: "pressure_wpa100", label: "Win probability added", num: true, fmt: (v) => f(v, 2, true), help: "Win-probability points added per 100 pressure balls" },
    { key: "score", label: "Rating", num: true, fmt: (v) => f(v, 2) },
    { key: "official_rank", label: "Submitted rank", num: true, fmt: (v) => (v === null ? "" : String(Math.round(v))) },
    { key: "top10_share", label: "Top-10 share", prog: true, fmt: (v) => (v === null ? "" : pct(v)), help: "How often the player made the top 10 in 1,000 resamples" },
  ];
  return cols;
}
const shown = (rows) => rows.map((r) => ({ ...r, overall_rank: r.rank }));   // ranks stay overall even when filtered or searched
/* list heading: "Top N" only when nothing narrows the list; a search or filter never turns someone into "No. 1" */
function listTitle(n, label) {
  const one = n === 1 ? label.replace(/s$/, "") : label;
  if (S.search.trim()) return n === 1 ? "Search result" : `Search results: ${n} ${one.toLowerCase()}`;
  if (R.filtered) return `${n} ${one.toLowerCase()} in your filters`;
  return `Top ${n} ${one.toLowerCase()}`;
}
const rankNote = () => (R.filtered ? "Numbers are each player's overall rank among all eligible players." : "Player rankings based on the selected weights and filters.");

function controlsHTML() {
  const bat = R.role === "bat";
  return `<div class="controls">
    ${select("c_view", [["Chart", "Chart view"], ["Leaderboard", "Leaderboard view"]], S.view, "View")}
    ${select("c_ptype", [["All", "All players"], ["Indian", "Indian players"], ["Overseas", "Overseas players"]], S.ptype, "Player Type")}
    ${bat ? "" : select("c_pace", [["All", "Pace and spin"], ["Pace", "Pace"], ["Spin", "Spin"]], S.pace, "Pace or Spin")}
    <div class="pop" id="c_cty"></div>
    ${select("c_phase", [["All", "All phases"], ["Powerplay", "Best in powerplay"], ["Middle", "Best in middle"], ["Death", "Best in death"], ["Mixed", "Mixed phases"]], S.phase, "Best Phase")}
    ${select("c_ret", [["All", "Retention: all players"], ...STATUSES.map((s) => [s, s])], S.ret, "Retention Status")}
  </div>`;
}
function bindControls() {
  const on = (id, key) => { const el = $(id); if (el) el.addEventListener("change", () => { S[key] = el.value; update(); }); };
  on("c_view", "view"); on("c_ptype", "ptype"); on("c_hand", "hand"); on("c_pace", "pace"); on("c_phase", "phase"); on("c_ret", "ret");
  checkPop($("c_cty"), { label: "All countries", items: R.COUNTRIES, chosen: S.countries, onChange: update });
}

/* Top-10 spotlight: one player at a time from the current ranking (submitted top 10 at submitted settings) */
function chipsFor(x) {
  const team = x.ipl_2026_team !== "None" ? x.ipl_2026_team : "No IPL 2026 squad";
  return [[team, team === "Rajasthan Royals" ? "team rr" : "team"], [x.country, "country"], [x.style, "style"],
    [x.best_phase !== "Mixed" ? `Best in the ${x.best_phase.toLowerCase()}` : "No single best phase", "phase"]]
    .filter(([t]) => t).map(([t, k]) => `<span class="chip ${k}">${esc(t)}</span>`).join("");
}
function spotSummary(x, bat) {
  const r = (v) => `<strong>${f(v, bat ? 1 : 2)}</strong>`;
  const lead = bat ? `Strikes at ${r(x.pressure_rate)} under pressure, against ${r(x.normal_rate)} normally`
                   : `Concedes ${r(x.pressure_rate)} an over under pressure, against ${r(x.normal_rate)} normally`;
  const v = Math.abs(x.p_rv100), up = x.p_rv100 >= 0;
  const effect = bat ? (up ? `adding <strong>${f(v, 1)}</strong> runs above par` : `scoring <strong>${f(v, 1)}</strong> runs below par`)
                     : (up ? `saving <strong>${f(v, 1)}</strong> runs against par` : `conceding <strong>${f(v, 1)}</strong> runs above par`);
  return `${lead}, ${effect} per 100 pressure balls (${x.pn} balls).`;
}
/* second stat row in the spotlight: the rating's ingredients and sample size (all from the same player row) */
function spotMore(x, bat) {
  const sign = (v) => (v === null || v === undefined ? "" : v > 0 ? " up" : v < 0 ? " down" : "");
  const items = [
    ["Pressure value", f(x.p_rv100, 1, true), bat ? "runs added per 100 balls" : "runs saved per 100 balls", sign(x.p_rv100)],
    ["Vs own normal", f(x.delta, 1, true), "per 100 balls", sign(x.delta)],
    ["Consistency", pct(x.consistency), "pressure matches above par", ""],
    ["Win prob. added", f(x.pressure_wpa100, 2, true), "points per 100 pressure balls", sign(x.pressure_wpa100)],
    ["Matches", String(x.matches ?? "n/a"), "rated, 2022-2026", ""],
    ["Pressure balls", String(x.pn ?? "n/a"), `${x.pw ?? 0} ${bat ? "dismissals" : "wickets"}`, ""]];
  return `<dl class="pdet spot-more">${items.map(([k, v, s, c]) =>
    `<div><dt>${esc(k)}</dt><dd class="${c.trim()}">${esc(v)}</dd><small>${esc(s)}</small></div>`).join("")}</dl>`;
}
function drawSpot() {
  const host = $("spot"); if (!host) return;
  const list = R.view.slice(0, 10), bat = R.role === "bat";
  if (!list.length) { host.innerHTML = ""; return; }
  S.spot = Math.min(Math.max(S.spot || 0, 0), list.length - 1);
  const x = list[S.spot], noun = bat ? "batter" : "bowler", [RATE] = rateInfo(), shownRank = x.rank;
  const two = (n) => String(n).padStart(2, "0"), topScore = Math.max(...list.map((p) => p.score));
  host.innerHTML = `<div class="spot-head">
      <h3 class="spot-title">${esc(listTitle(list.length, S.role))}</h3>
</div>
    <div class="board${list.length === 1 ? " solo" : ""}">
    <ol class="lb10" aria-label="${esc(listTitle(list.length, S.role))}: choose a player to show the report">${list.map((p, i) => {
      const rk = p.rank, ph = (D.photos || {})[p.pid];
      const ini = p.name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2);
      const team = p.ipl_2026_team && p.ipl_2026_team !== "None" ? p.ipl_2026_team : "No IPL 2026 squad";
      const w = topScore > 0 ? Math.max(4, Math.min(100, (100 * p.score) / topScore)) : 4;
      return `<li><button type="button" class="lbr${i === S.spot ? " on" : ""}${rk <= 3 ? " r" + rk : ""}" id="spot_li_${i}" data-i="${i}"${i === S.spot ? ' aria-current="true"' : ""}>
        <span class="lbk">${rk}</span><span class="lbp">${ph ? `<img src="players/${esc(ph)}" alt="" loading="lazy" width="36" height="36">` : esc(ini)}</span>
        <span class="lbw"><b>${esc(p.name)}</b><small title="${esc((p.country || "") + " · " + team)}">${esc(p.country || "")} · ${esc(team)}</small></span>
        <span class="lbv"><i aria-hidden="true"><span style="width:${w.toFixed(0)}%"></span></i><b>${f(p.score)}</b></span></button></li>`; }).join("")}</ol>
    <article class="phero spot-card" id="spot_card" aria-live="polite">
      ${portrait(x)}
      <div class="phero-text">
        <p class="kicker"><span class="kno">No. ${shownRank}</span>${bat ? "Batters" : "Bowlers"} under pressure${R.filtered ? " · overall rank" : ""}</p>
        <h2 class="pname">${esc(x.name)}</h2>
        ${metaLine(x)}
        ${metrics([
          { label: "Pressure rating", value: f(x.score), sub: `Rank ${x.rank} of ${R.pool.length}`, primary: true },
          { label: `${RATE} under pressure`, value: f(x.pressure_rate, bat ? 1 : 2), sub: `${f(x.normal_rate, bat ? 1 : 2)} normally` },
          { label: "Top-10 share", value: pct(x.top10_share), sub: "of 1,000 resamples" }])}
        <p class="spot-note">${spotSummary(x, bat)}</p>
        ${spotMore(x, bat)}
        <div class="spot-foot">
          <button type="button" class="btn-quiet" id="spot_open">Open full profile<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
          <div class="spot-pager">
            <button type="button" class="pg" id="spot_prev" aria-label="Previous player"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>
            <span class="spot-count" aria-live="off"><b>${two(S.spot + 1)}</b> / ${two(list.length)}</span>
            <button type="button" class="pg" id="spot_next" aria-label="Next player"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>
          </div>
        </div>
      </div>
    </article>
    </div>`;
  const go = (i) => { const k = focusKey(); S.spot = (i + list.length) % list.length; drawSpot(); if (!MO()) fadeIn($("spot_card"));
    if (S.view === "Chart" && $("rank_chart")) { const [RT, fm] = rateInfo(); rankingChart("rank_chart", shown(R.view.slice(0, S.top_n)), `${RT} under pressure`, fm); }
    if (k) { const n = document.querySelector(k); if (n) n.focus({ preventScroll: true }); } };
  host.querySelectorAll(".lbr").forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.i))));
  $("spot_prev").addEventListener("click", () => go(S.spot - 1));
  $("spot_next").addEventListener("click", () => go(S.spot + 1));
  $("spot_open").addEventListener("click", () => { S.profile = x.pid; S.tab = 3; renderTab(true); window.scrollTo({ top: 0 }); });
  MO()?.feature($("spot_card"), `${R.role}:${x.pid}`, "spot");
  host.onkeydown = (e) => { if (e.target.closest("input, select")) return;
    if (e.key === "ArrowRight") { e.preventDefault(); go(S.spot + 1); } else if (e.key === "ArrowLeft") { e.preventDefault(); go(S.spot - 1); } };
}
/* open a player's profile from any ranking view (chart, leaderboard, table) */
function openProfile(pid) {
  if (!R.pool.some((p) => p.pid === pid)) return;
  S.profile = pid; S.tab = 3; renderTab(true);
  const t = $("tabs"); if (t) window.scrollTo({ top: Math.max(0, t.getBoundingClientRect().top + window.scrollY - 12) });
}
if (typeof document !== "undefined") document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest(".plink"); if (b) openProfile(Number(b.dataset.pid));
});
function renderRankings() {
  const el = $("p0"), role = R.role, label = S.role;
  if (!R.view.length) {
    let notes = "";
    if (S.ret !== "All" && R.pool.every((p) => p.retention_status === PENDING))
      notes += `<p class="note">IPL 2027 retention lists have not been loaded yet, so every player is <b>Pending / Unknown</b>. Choose <b>Retention: all players</b> to see everyone.</p>`;
    const inP = new Set(R.P.map((p) => p.country)), missing = R.chosen.filter((c) => !inP.has(c));
    if (R.chosen.length && missing.length === R.chosen.length)
      notes += `<p class="note">No rated ${label.toLowerCase()} from ${esc(missing.join(", "))}. Ratings use IPL matches and T20Is between the 10 established nations, so players who only appear in associate or A-team matches are not rated.</p>`;
    el.innerHTML = sec("No players match", "Change a filter above, or lower the eligibility limits in the sidebar.") + controlsHTML() + notes;
    bindControls(); return;
  }
  const n = Math.min(S.top_n, R.view.length), top = shown(R.view.slice(0, S.top_n));
  const [RATE, fmt] = rateInfo();
  el.innerHTML = `<section class="spot" id="spot" aria-roledescription="carousel" aria-label="Top 10 spotlight"></section>` +
    sec(S.search.trim() ? "Ranking chart" : listTitle(n, label), rankNote()) +
    (R.fuzzy ? `<p class="note">${esc(R.fuzzy)}</p>` : "") + controlsHTML() +
    (S.view === "Chart" ? `<div class="card"><div class="chart" id="rank_chart"></div></div>` : leaderboardHTML(top)) +
    sec("Full table", "Every eligible player in your current view. Select a column header to sort.", true) +
    table("t_main", R.view, colsFor(), { height: 560 }) +
    `<div class="foot"><p class="note"><b>Rank</b> is the position among all eligible players; <b>Filtered rank</b> is the position inside your filters. Values are adjusted for match situation and opposition and shrunk for small samples. Raw strike rate and economy are shown for reference.</p>
     <button type="button" class="btn" id="dl">⤓ Download table (CSV)</button></div>`;
  bindControls(); drawSpot();
  if (S.view === "Chart") rankingChart("rank_chart", top, `${RATE} under pressure`, fmt);
  bindTables(el, renderTab);
  $("dl").addEventListener("click", () => downloadCSV(role));
}
function leaderboardHTML(rows) {
  const top = Math.max(...rows.map((r) => r.score));
  const body = rows.map((r) => {
    const k = r.rank, team = r.ipl_2026_team !== "None" ? r.ipl_2026_team : "No IPL 2026 squad";
    const w = top > 0 ? Math.max(4, 90 * r.score / top) : 4;
    return `<tr class="${k === 1 ? "first" : ""}"><td><span class="rank${k <= 3 ? " r" + k : ""}">${k}</span></td>
      <td class="pl"><button type="button" class="plink" data-pid="${r.pid}" title="Open ${esc(r.name)}'s profile"><b>${esc(r.name)}</b></button><small>${esc(r.country)}${r.overall_rank !== k ? ` · overall #${r.overall_rank}` : ""}</small></td><td>${esc(team)}</td>
      <td class="n"><span class="bar" style="width:${w.toFixed(0)}px"></span>${f(r.score)}</td><td class="n">${r.matches}</td><td class="n">${r.pn}</td></tr>`;
  }).join("");
  return `<div class="lb"><table><thead><tr><th>Rank</th><th>Player</th><th>Team</th><th class="n">Pressure rating</th>
    <th class="n" title="Rated matches played: IPL and T20Is between established nations">Matches</th><th class="n">Pressure balls</th></tr></thead><tbody>${body}</tbody></table></div>`;
}
function downloadCSV(role) {
  const cols = colsFor();
  const cell = (v) => { const s = v === null || v === undefined ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [cols.map((c) => cell(c.label)).join(","), ...R.view.map((r) => cols.map((c) => cell(r[c.key])).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `halla_bol_pressure_${role}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

function scatterDetail() {
  const el = $("sc_host"), bat = R.role === "bat", who = bat ? "batters" : "bowlers";
  if (!R.view.length) { el.innerHTML = sec("No players match", "Loosen a filter or lower the eligibility limits in the sidebar."); return; }
  const n = Math.min(S.top_n, R.view.length), topName = `Our top ${n}`, maxPn = Math.max(...R.view.map((v) => v.pn));
  const runs = bat ? "runs scored above par" : "runs saved against par";
  const better = R.view.filter((v) => v.p_rv100 > v.n_rv100).length;
  const mc = median(R.pool.map((p) => p.consistency)), mp = median(R.pool.map((p) => p.p_rv100));
  const winners = R.view.filter((v) => v.consistency >= mc && v.p_rv100 >= mp).length;
  el.innerHTML = `<div class="two">
      <div>${sec("Do they get better or worse under pressure?", `Above the dashed line: better when the game is tight than in normal play. Below it: worse. Both axes show ${runs} per 100 balls. ${better} of ${R.view.length} ${who} lift their game.`)}
        <div class="card"><div id="sc1"></div></div></div>
      <div>${sec("Do they deliver, and how often?", `Top right: they make a big difference, and they do it match after match. ${winners} ${who} are in that corner.`)}
        <div class="card"><div id="sc2"></div></div></div></div>
    <p class="note">"Runs above par" compares a player with what an average ${bat ? "batter" : "bowler"} would have achieved in exactly the same match situation. 0 is average. The dotted lines in the right chart mark the middle player.</p>`;
  const groups = [[topName, C.PINK, (v) => v.rank <= S.top_n], ["Everyone else", C.FADED, (v) => v.rank > S.top_n]];
  const mk = (xk, xf, xl) => groups.map(([name, color, fn], gi) => {
    const g = R.view.filter(fn);
    return { type: "scatter", mode: gi === 0 ? "markers+text" : "markers", name, x: g.map((v) => v[xk]), y: g.map((v) => v.p_rv100),
      text: g.map((v) => (gi === 0 && v.rank <= 3 ? v.name.split(" ").slice(-1)[0] : "")), textposition: "middle left", textfont: { size: 11, color: C.INK },
      customdata: g.map((v) => [v.name, v.country, v.pn, v.rank, xf(v[xk])]),
      marker: { color, opacity: gi === 0 ? 1 : 0.7, size: g.map((v) => v.pn), sizemode: "area", sizeref: 2 * maxPn / (22 ** 2), sizemin: 4, line: { width: 0 } },
      hovertemplate: `<b>%{customdata[0]}</b> · rank %{customdata[3]}<br>%{customdata[1]}<br>Under pressure: %{y:+.1f} ${runs} per 100 balls<br>${xl}: %{customdata[4]}<br>%{customdata[2]} pressure balls<extra></extra>` };
  });
  // one frame for both charts: same margins, legend, corner labels and padded ranges, so plot areas line up exactly
  const frame = (lay, xs, ys, corners) => {
    const pad = (arr, k) => { const mn = Math.min(...arr), mx = Math.max(...arr), d = (mx - mn) || 1; return [mn - d * k, mx + d * k]; };
    lay.height = 500; lay.margin = { l: 68, r: 20, t: 44, b: 58 };
    lay.legend = Object.assign({}, lay.legend, { orientation: "h", x: 1, xanchor: "right", y: 1.02, yanchor: "bottom" });
    lay.xaxis = Object.assign(lay.xaxis, { automargin: false, range: pad(xs, 0.06), title: Object.assign({}, lay.xaxis.title, { standoff: 12 }) });
    lay.yaxis = Object.assign(lay.yaxis, { automargin: false, range: pad(ys, 0.16), title: Object.assign({}, lay.yaxis.title, { standoff: 10 }) });
    lay.annotations = corners.map(([x, y, t, hi]) => ({ xref: "paper", yref: "paper", x, y, text: t, showarrow: false,
      xanchor: x ? "right" : "left", yanchor: y ? "top" : "bottom", xshift: x ? -8 : 8, yshift: y ? -6 : 6,
      font: { size: 12, color: hi ? C.PINK_DEEP : C.MUTED } }));
    return lay;
  };
  const v = R.view, lo = Math.min(...v.map((r) => r.n_rv100), ...v.map((r) => r.p_rv100)) - 2, hi = Math.max(...v.map((r) => r.n_rv100), ...v.map((r) => r.p_rv100)) + 2;
  const l1 = frame(layout(500), v.map((x) => x.n_rv100), v.map((x) => x.p_rv100),
    [[0, 1, "↖ Better under pressure", true], [1, 0, "↘ Worse under pressure", false]]);
  l1.xaxis.title.text = "In normal play"; l1.yaxis.title.text = "Under pressure";
  plot("sc1", [...mk("n_rv100", (x) => `${f(x, 1, true)} ${runs} per 100 balls`, "In normal play"),
    { type: "scatter", mode: "lines", x: [lo - 50, hi + 50], y: [lo - 50, hi + 50], name: "Same as normal play", hoverinfo: "skip", line: { dash: "dash", color: C.INK_SOFT, width: 1 } }], l1);
  const l2 = frame(layout(500), v.map((x) => x.consistency), v.map((x) => x.p_rv100),
    [[1, 1, "↗ Match-winners: big impact, often", true], [0, 1, "↖ Big impact, but hit or miss", false],
     [1, 0, "↘ Reliable, smaller impact", false], [0, 0, "↙ Struggles under pressure", false]]);
  l2.xaxis.title.text = "How often: share of tight matches where they beat par"; l2.yaxis.title.text = "How big: impact under pressure";
  l2.xaxis.tickformat = ".0%";
  l2.shapes = [{ type: "line", xref: "x", x0: mc, x1: mc, yref: "paper", y0: 0, y1: 1, line: { dash: "dot", color: C.FADED } },
    { type: "line", yref: "y", y0: mp, y1: mp, xref: "paper", x0: 0, x1: 1, line: { dash: "dot", color: C.FADED } }];
  plot("sc2", mk("consistency", (x) => `beat par in ${pct(x)} of tight matches`, "How often"), l2);
  ["sc1", "sc2"].forEach((id) => { const g = $(id); if (g && g.on) { g.removeAllListeners && g.removeAllListeners("plotly_click");
    g.on("plotly_click", (d) => { const p = d.points && d.points[0]; const r = p && R.view.find((x) => x.name === p.customdata[0]); if (r) openProfile(r.pid); }); } });
}
function renderScatter() {
  const el = $("p2"), bat = R.role === "bat", who = bat ? "batters" : "bowlers", one = bat ? "batter" : "bowler";
  if (!R.view.length) { el.innerHTML = sec("No players match", "Loosen a filter or lower the eligibility limits in the sidebar."); return; }
  const top = R.view.slice(0, Math.min(S.top_n, R.view.length));
  const runs = bat ? "runs above par" : "runs saved";
  // 1) dumbbell rows: normal level vs under pressure, on one shared scale
  const vals = top.flatMap((p) => [p.n_rv100, p.p_rv100, 0]), lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.06 || 1;
  const pos = (v) => (100 * (v - lo + pad) / (hi - lo + 2 * pad)).toFixed(1);
  const rows = top.map((p) => {
    const dlt = p.p_rv100 - p.n_rv100, up = dlt >= 0.5, down = dlt <= -0.5, a = pos(p.n_rv100), b = pos(p.p_rv100);
    const verdict = up ? `<span class="dv up">▲ Better by ${f(dlt, 1)}</span>` : down ? `<span class="dv down">▼ Worse by ${f(-dlt, 1)}</span>` : `<span class="dv same">● About the same</span>`;
    return `<li class="db-row"><button type="button" class="plink db-name" data-pid="${p.pid}" title="Open ${esc(p.name)}'s profile"><span class="db-rk">${p.rank}</span>${esc(p.name)}</button>
      <div class="db-track" role="img" aria-label="${esc(p.name)}: ${f(p.n_rv100, 1, true)} in normal play, ${f(p.p_rv100, 1, true)} under pressure">
        <i class="db-zero" style="left:${pos(0)}%"></i>
        <i class="db-line" style="left:${Math.min(a, b)}%;width:${Math.abs(b - a)}%"></i>
        <i class="db-dot normal" style="left:${a}%"></i><i class="db-dot press" style="left:${b}%"></i></div>
      ${verdict}</li>`;
  }).join("");
  // 2) four plain-English groups (medians of the eligible pool)
  const mc = median(R.pool.map((p) => p.consistency)), mp = median(R.pool.map((p) => p.p_rv100));
  const kinds = [
    ["win", "Match-winners", "Make a big difference, and do it often.", (p) => p.p_rv100 >= mp && p.consistency >= mc],
    ["boom", "Big but unpredictable", "Can win a tight game, but not every time.", (p) => p.p_rv100 >= mp && p.consistency < mc],
    ["steady", "Steady, smaller impact", "Rarely let the side down, but make less difference.", (p) => p.p_rv100 < mp && p.consistency >= mc],
    ["hard", "Find pressure hard", "Below average when the game is tight.", (p) => p.p_rv100 < mp && p.consistency < mc]];
  const cards = kinds.map(([k, title, line, fn]) => {
    const g = R.view.filter(fn).sort((x, y) => x.rank - y.rank), shown = g.slice(0, 8);
    return `<article class="kind ${k}"><header><h4>${title}</h4><span class="kind-n">${g.length} ${g.length === 1 ? one : who}</span></header>
      <p>${line}</p>
      ${shown.length ? `<ul>${shown.map((p) => `<li><button type="button" class="plink" data-pid="${p.pid}">${esc(p.name)}</button></li>`).join("")}${g.length > shown.length ? `<li class="more">+${g.length - shown.length} more</li>` : ""}</ul>` : `<p class="note">Nobody in this group with the current filters.</p>`}</article>`;
  }).join("");
  const better = top.filter((p) => p.p_rv100 - p.n_rv100 >= 0.5).length;
  el.innerHTML = `<header class="pn-head"><h2>Who handles pressure best?</h2>
      <p>"Pressure" means the moments that decide a match. A score of 0 is an average ${one}; higher is better.</p></header>
    <section class="pn-block"><div class="pn-title"><h3>Our top ${top.length}: better or worse when it matters?</h3>
        <p>${better} of ${top.length} play better under pressure than in normal overs.</p></div>
      <div class="db-legend" aria-hidden="true"><span><i class="db-dot normal"></i>Normal play</span><span><i class="db-dot press"></i>Under pressure</span><span><i class="db-zero-key"></i>Average ${one}</span></div>
      <ol class="db-list">${rows}</ol>
      <p class="pn-unit">Scores are ${runs} per 100 balls, compared with an average ${one} in exactly the same match situation.</p></section>
    <section class="pn-block"><div class="pn-title"><h3>What kind of pressure player are they?</h3>
        <p>Every eligible ${one}, sorted into four groups by how much difference they make and how often. Click a name to open the profile.</p></div>
      <div class="kinds">${cards}</div></section>
    <details class="pn-more" id="sc_more"><summary>Show every player on a chart</summary><div id="sc_host"></div></details>`;
  const more = $("sc_more");
  more.addEventListener("toggle", () => { if (more.open) scatterDetail(); });
}

/* large player portrait: cut-out photos (.png) stand on the gradient, full photos (.jpg) fill the frame; initials otherwise.
   Decorative (alt=""): the name is printed right next to it. */
function portrait(x) {
  const file = (D.photos || {})[x.pid];
  const ini = x.name.split(/\s+/).filter(Boolean).map((w) => w[0]).filter((c) => /[A-Za-z]/.test(c));
  const media = file
    ? `<img class="full" src="players/${esc(file)}" alt="" width="480" height="600">`
    : `<svg class="sil" viewBox="0 0 120 150" aria-hidden="true"><circle cx="60" cy="52" r="24"/><path d="M14 150c2-34 22-52 46-52s44 18 46 52z"/></svg>
       <span class="ini" aria-hidden="true">${esc((ini[0] || "") + (ini.length > 1 ? ini[ini.length - 1] : ""))}</span>`;
  return `<figure class="portrait${file ? "" : " none"}">${media}</figure>`;
}
/* shared editorial pieces for the spotlight and the profile header */
const FLAG = { India: "in", Australia: "au", England: "gb-eng", "South Africa": "za", Pakistan: "pk", "New Zealand": "nz", "Sri Lanka": "lk",
  Bangladesh: "bd", Afghanistan: "af", "United Arab Emirates": "ae", Zimbabwe: "zw", Ireland: "ie", "West Indies": "wi" };
/* country with its flag; the flag is decorative (alt="") because the name is printed beside it */
const countryHTML = (c) => `${FLAG[c] ? `<img class="flag" src="flags/${FLAG[c]}.svg" alt="" width="24" height="18">` : ""}${esc(c)}`;
function metaLine(x) {
  const team = x.ipl_2026_team !== "None" ? x.ipl_2026_team : "No IPL 2026 squad";
  const items = [esc(team), x.country ? countryHTML(x.country) : "", x.bat_role === "Wicket-keeper" ? "Wicket-keeper" : "", esc(x.style || ""),
    esc(x.best_phase !== "Mixed" ? `Best in the ${x.best_phase.toLowerCase()}` : "No single best phase")].filter(Boolean);
  return `<p class="pmeta">${items.map((t) => `<span>${t}</span>`).join("")}</p>`;
}
function metrics(items) {   // [{label, value, sub, primary}]
  return `<dl class="pmetrics">${items.map((m) => `<div class="pm${m.primary ? " primary" : ""}"><dt>${m.label}</dt><dd><span class="v" data-mo-key="pm:${esc(String(m.label))}">${m.value}</span><span class="s">${m.sub}</span></dd></div>`).join("")}</dl>`;
}
/* profile detail rows (pressure balls) for one player: { phase: {PP, MID, DEATH}, zone: {name: {runs, bnd}} } */
const PROF = {};
function profileOf(role, pid) {
  if (!PROF[role]) {
    const t = D["profile_" + role], m = new Map();
    if (t) for (let i = 0; i < t.pid.length; i++) {
      let o = m.get(t.pid[i]); if (!o) { o = { phase: {}, zone: {} }; m.set(t.pid[i], o); }
      const row = {}; for (const k of Object.keys(t)) row[k] = t[k][i];
      o[t.kind[i]][t.key[i]] = row;
    }
    PROF[role] = m;
  }
  return PROF[role].get(pid) || { phase: {}, zone: {} };
}

/* approximate scoring zones from the recorded shot type; drawn as a field seen from behind the bowler */
const ZONE_ANGLE = { "Long on": 22.5, "Mid-wicket": 67.5, "Square leg": 112.5, "Fine leg": 157.5, "Third man": 202.5,
  "Point": 247.5, "Cover": 292.5, "Long off": 337.5 };
function wheelSVG(zone, mirror) {
  const names = Object.keys(ZONE_ANGLE), tot = names.reduce((a, z) => a + (zone[z] ? zone[z].p_runs : 0), 0);
  if (tot < 20) return `<p class="note">Too few placed pressure runs to draw a scoring map.</p>`;
  const share = Object.fromEntries(names.map((z) => [z, (zone[z] ? zone[z].p_runs : 0) / tot])), mx = Math.max(...Object.values(share));
  const R0 = 112, cx = 210, cy = 150, rad = (a) => ((mirror ? 360 - a : a) - 90) * Math.PI / 180;
  const pt = (a, r) => [cx + r * Math.cos(rad(a)), cy + r * Math.sin(rad(a))];
  let g = "";
  for (const z of names) {
    const a = ZONE_ANGLE[z], [x1, y1] = pt(a - 22.5, R0), [x2, y2] = pt(a + 22.5, R0), sh = share[z];
    const sweep = mirror ? 0 : 1;
    g += `<path d="M${cx},${cy} L${x1.toFixed(1)},${y1.toFixed(1)} A${R0},${R0} 0 0 ${sweep} ${x2.toFixed(1)},${y2.toFixed(1)} Z" fill="${C.PINK}" fill-opacity="${(0.06 + 0.84 * sh / mx).toFixed(2)}" style="stroke:var(--card)" stroke-width="2"><title>${z}: ${Math.round(sh * 100)}% of pressure runs</title></path>`;
    const [lx, ly] = pt(a, R0 + 12), top = sh === mx, anc = lx < cx - 8 ? "end" : lx > cx + 8 ? "start" : "middle";
    g += `<text x="${lx.toFixed(1)}" y="${(ly + (ly < cy ? -4 : 6)).toFixed(1)}" text-anchor="${anc}" dominant-baseline="middle" class="${top ? "zt" : ""}">${z} ${Math.round(sh * 100)}%</text>`;
  }
  const best = names.reduce((a, b) => (share[a] >= share[b] ? a : b));
  return `<svg class="wheel" viewBox="0 0 420 300" role="img" aria-label="Pressure runs by zone. Most runs to ${best} (${Math.round(share[best] * 100)}%).">
    ${g}<circle cx="${cx}" cy="${cy}" r="${R0}" fill="none" stroke="${C.INK}" stroke-width="2"/>
    <circle cx="${cx}" cy="${cy}" r="${R0 * 0.48}" fill="none" style="stroke:var(--card)" stroke-width="1.5" stroke-dasharray="4 4"/>
    <rect x="${cx - 5}" y="${cy - 16}" width="10" height="32" rx="2" fill="#E9DCC2" stroke="#C9B48A"/></svg>`;
}

function phaseBars(phase, role) {
  const bat = role === "bat", rows = [["PP", "Powerplay", "overs 1-6"], ["MID", "Middle overs", "overs 7-15"], ["DEATH", "Death overs", "overs 16-20"]];
  const rate = (r, b) => (b ? (bat ? 100 * r / b : 6 * r / b) : null);
  const vals = rows.map(([k]) => { const x = phase[k] || {}; return { pb: x.p_balls || 0, pr: rate(x.p_runs, x.p_balls), nr: rate(x.n_runs, x.n_balls), dots: x.p_balls ? x.p_dots / x.p_balls : null, outs: x.p_outs || 0 }; });
  const mx = Math.max(1, ...vals.flatMap((v) => [v.pr || 0, v.nr || 0])) * 1.08;
  return rows.map(([, name, overs], i) => {
    const v = vals[i];
    if (v.pb < 12) return `<div class="prow muted"><div class="ptop"><span>${name} <small>(${overs})</small></span><span>${v.pb} pressure balls: too few</span></div><div class="pbar"></div></div>`;
    const better = bat ? v.pr >= v.nr : v.pr <= v.nr;
    return `<div class="prow"><div class="ptop"><span>${name} <small>(${overs})</small></span>
      <b class="${better ? "good" : ""}">${f(v.pr, bat ? 0 : 2)} ${bat ? "SR" : "econ"} · ${Math.round(v.dots * 100)}% dots</b></div>
      <div class="pbar"><i class="${better ? "" : "worse"}" style="width:${(100 * v.pr / mx).toFixed(1)}%"></i>${v.nr !== null ? `<u style="left:${(100 * v.nr / mx).toFixed(1)}%" title="Normal: ${f(v.nr, bat ? 0 : 2)}"></u>` : ""}</div>
      <div class="psub">${v.pb} pressure balls · ${v.outs} ${bat ? "dismissals" : "wickets"} · normal ${f(v.nr, bat ? 0 : 2)}</div></div>`;
  }).join("");
}

/* IPL career context from Cricsheet (2008-2026): loaded once, on first profile view; never used in the ratings */
let IPL = null, IPL_STATE = "idle";
function loadIPL() {
  if (IPL_STATE !== "idle") return;
  IPL_STATE = "loading";
  fetch("data/ipl_career.json").then((r) => r.json()).then((j) => { IPL = j; IPL_STATE = "ready"; if (S.tab === 3) renderTab(); })
    .catch(() => { IPL_STATE = "failed"; if (S.tab === 3) renderTab(); });
}
function iplCareer(x, bat) {
  const head = `<div class="sec-row"><h3>IPL career</h3><span class="src">Data: <a href="https://cricsheet.org" target="_blank" rel="noopener noreferrer">Cricsheet</a> (CC BY) · 2008-2026</span></div>`;
  if (IPL_STATE !== "ready") return `<section class="pcard">${head}<p class="note">${IPL_STATE === "failed" ? "Couldn't load IPL career data. Refresh the page to try again." : "Loading IPL career…"}</p></section>`;
  const c = IPL[String(x.pid)];
  if (!c) return `<section class="pcard">${head}<p class="note">No IPL matches between 2008 and 2026.</p></section>`;
  const tr = c.team_results || {}, cl = tr.high_leverage || {}, ov = tr.overall || {}, po = tr.playoffs || {}, pom = c.player_of_match || {};
  const lift = tr.high_leverage_win_pct_lift, yr = (d) => (d ? String(d).slice(0, 4) : "");
  const b = c.batting, w = c.bowling, num = (v, d = 0) => (v === null || v === undefined ? "–" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d }));
  const stat = (v, label, sub, cls = "") => `<div class="stat"><b class="${cls}">${v}</b><span>${label}</span><small>${sub}</small></div>`;
  const main = bat
    ? (b ? stat(num(b.runs), "IPL runs", `SR ${num(b.strike_rate, 1)} · avg ${num(b.average, 1)}`) : stat("–", "IPL runs", "has not batted"))
    : (w ? stat(num(w.wickets), "IPL wickets", `econ ${num(w.economy, 2)} · avg ${num(w.average, 1)}`) : stat("–", "IPL wickets", "has not bowled"));
  const bars = [["Close finishes", cl], ["All matches", ov], ["Playoffs", po]].map(([n, r]) => r && r.played
    ? `<div class="prow"><div class="ptop"><span>${n} <small>(${r.played} played)</small></span><b>${num(r.win_pct, 1)}%</b></div><div class="pbar"><i style="width:${Math.min(100, r.win_pct || 0)}%"></i></div></div>`
    : `<div class="prow muted"><div class="ptop"><span>${n}</span><span>none played</span></div></div>`).join("");
  const ph = bat ? c.batting_by_phase : c.bowling_by_phase, names = [["powerplay", "Powerplay"], ["middle", "Middle overs"], ["death", "Death overs"]];
  const phRows = names.map(([k, n]) => { const p = (ph || {})[k];
    return `<tr><td>${n}</td><td class="n">${p ? num(p.balls) : "–"}</td><td class="n">${p ? (bat ? num(p.strike_rate, 1) : num(p.economy, 2)) : "–"}</td><td class="n">${p ? num(p.dot_pct, 1) + "%" : "–"}</td></tr>`; }).join("");
  const ven = (c.top_venues || []).map((v) => { const s = bat ? v.batting : v.bowling;
    return `<li><b>${esc(v.venue)}</b><span>${v.matches} matches${s ? (bat ? ` · ${num(s.runs)} runs, SR ${num(s.strike_rate, 1)}` : ` · ${num(s.wickets)} wkts, econ ${num(s.economy, 2)}`) : ""}</span></li>`; }).join("");
  return `<section class="pcard">${head}
    <p class="note">Every IPL match ${esc(yr(c.first_match))}-${esc(yr(c.last_match))}, for ${esc((c.teams || []).join(", "))}. Context only: these figures come from outside the competition data and do not change the pressure rating. A close finish is a match decided by 15 runs or fewer, 2 wickets or fewer, or a super over.</p>
    <div class="stats">
      ${stat(num(c.matches), "IPL matches", `${c.seasons_played} seasons`)}
      ${main}
      ${stat(num(cl.played), "Close finishes", "matches played")}
      ${stat(cl.played ? num(cl.win_pct, 1) + "%" : "–", "Close-finish win %", lift === null || lift === undefined ? "no close finishes" : `${lift >= 0 ? "+" : ""}${num(lift, 1)} pts vs all matches`, lift > 0 ? "up" : lift < 0 ? "down" : "")}
      ${stat(num(ov.win_pct, 1) + "%", "Overall win %", `${num(ov.played)} matches`)}
      ${stat(num(pom.total), "Player of the Match", `${num(pom.in_high_leverage)} in close finishes`)}
    </div>
    ${seasonTable(c, bat, num)}
    <div class="pgrid top">
      <div><h4>Team win rate</h4><p class="note">Share of decided matches won while playing.</p>${bars}</div>
      <div><h4>${bat ? "Batting" : "Bowling"} by phase, career</h4>
        <table class="mini"><thead><tr><th>Phase</th><th class="n">Balls</th><th class="n">${bat ? "SR" : "Econ"}</th><th class="n">Dots</th></tr></thead><tbody>${phRows}</tbody></table>
        ${ven ? `<h4>Most-played venues</h4><ul class="venues">${ven}</ul>` : ""}</div>
    </div></section>`;
}
/* Matchups (src/s10_matchups.py): loaded once, on the first profile view; shown only inside the player profile.
   Summaries only (no ball-by-ball data). Never used in ratings, rankings, the other tabs or the Chat. */
let MU = null, MU_STATE = "idle";
function loadMatchups() {
  if (MU_STATE !== "idle") return;
  MU_STATE = "loading";
  fetch("data/matchups.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((j) => { MU = j; MU_STATE = "ready"; if (S.tab === 3) renderTab(); })
    .catch(() => { MU_STATE = "failed"; if (S.tab === 3) renderTab(); });
}
function matchupsHTML(x, bat) {
  const head = `<div class="sec-row"><h3>Matchups</h3><span class="src">Rated matches only · ${bat ? "balls faced" : "legal balls"} · pressure is the headline</span></div>`;
  const foot = `<p class="note mu-foot">Matchups are context-adjusted and shrunk toward the player's own level. Cells under 60 balls (30 under pressure) are not rated.</p>`;
  if (MU_STATE !== "ready") return `<section class="pcard mu" id="matchups" aria-label="Matchups">${head}<p class="note">${MU_STATE === "failed" ? "Couldn't load matchup data. Refresh the page to try again." : "Loading matchups…"}</p></section>`;
  const m = MU[bat ? "bat" : "bowl"][String(x.pid)];
  if (!m || !m.enough) return `<section class="pcard mu" id="matchups" aria-label="Matchups">${head}<p class="mu-empty">Not enough balls for matchup analysis</p>${foot}</section>`;
  const unit = bat ? "runs/100" : "runs saved/100", mins = { all: MU.meta.min_all, p: MU.meta.min_p };
  const cell = (c, col) => {
    if (!c || !c.rated) {
      const n = c && c.n ? c.n : 0;
      return `<td class="mu-c mu-na" title="${n} ${n === 1 ? "ball" : "balls"}: under the ${mins[col]}-ball minimum, not rated" aria-label="Not rated, ${n} balls"><b>–</b><small>n = ${n}</small></td>`;
    }
    const cls = c.lab === "W" ? "mu-w" : c.lab === "S" ? "mu-s" : "mu-n", tag = c.lab === "W" ? "WEAKNESS" : c.lab === "S" ? "STRENGTH" : "";
    const rate = bat ? `SR ${f(c.rate, 0)} (own ${f(c.own_rate, 0)})` : `economy ${f(c.rate, 2)} (own ${f(c.own_rate, 2)})`;
    const tip = `Shown: ${f(c.d, 1, true)} ${unit} vs own average after shrinkage. Raw: ${f(c.raw - c.own, 1, true)} (${f(c.raw, 1, true)} per 100 vs own ${f(c.own, 1, true)}). ` +
      `90% interval ${f(c.lo, 1, true)} to ${f(c.hi, 1, true)}. ${rate}; dots ${f(c.dot, 0)}%, boundaries ${f(c.bnd, 0)}%, ${bat ? "dismissals" : "wickets"} ${f(c.dis, 1)}% of balls. ${c.n} balls.`;
    const shown = Math.abs(c.d) < 0.05 ? 0 : c.d;          // no "-0.0"
    return `<td class="mu-c ${cls}" title="${esc(tip)}"><b>${f(shown, 1, true)}</b><small>n = ${c.n}${tag ? ` · ${tag}` : ""}</small></td>`;
  };
  const body = m.dims.filter((d) => d.rows.length).map((d) => `<tr class="mu-dim"><th scope="rowgroup" colspan="3">${esc(d.title)}</th></tr>` +
    d.rows.map((r) => `<tr><th scope="row" class="mu-g">${esc(r.g)}</th>${cell(r.all, "all")}${cell(r.p, "p")}</tr>`).join("")).join("");
  return `<section class="pcard mu" id="matchups" aria-label="Matchups">${head}
    <p class="note">Each cell: ${unit} compared with ${esc(x.name)}'s own average in the same column, and the number of balls. Hover a cell for the raw value, the 90% interval, ${bat ? "strike rate" : "economy"}, dots, boundaries and ${bat ? "dismissals" : "wickets"}.</p>
    <div class="mu-legend"><span class="mu-key mu-w">Weakness</span><span class="mu-key mu-s">Strength</span><span class="mu-key mu-n">Not clear</span><span class="mu-key mu-na">– under minimum</span></div>
    <div class="mu-wrap"><table class="mu-t"><thead><tr><th scope="col">Matchup</th><th scope="col">All balls</th><th scope="col" class="mu-ph">Pressure balls</th></tr></thead><tbody>${body}</tbody></table></div>
    <ul class="mu-lines">${m.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>${foot}</section>`;
}
/* IPL season by season (Cricsheet), newest first, with a career total row */
function seasonTable(c, bat, num) {
  const rows = [...(c.by_season || [])].sort((a, b) => String(b.season).localeCompare(String(a.season)));
  if (!rows.length) return "";
  const cols = bat ? ["Season", "Team", "Mat", "Runs", "Balls", "SR", "4s", "6s", "Dot %"] : ["Season", "Team", "Mat", "Overs", "Wkts", "Econ", "Avg", "SR", "Dot %"];
  const cells = (r, t) => (bat
    ? (t ? [num(t.runs), num(t.balls), num(t.strike_rate, 1), num(t.fours), num(t.sixes), num(t.dot_pct, 1)] : ["–", "–", "–", "–", "–", "–"])
    : (t ? [esc(t.overs), num(t.wickets), num(t.economy, 2), num(t.average, 1), num(t.strike_rate, 1), num(t.dot_pct, 1)] : ["–", "–", "–", "–", "–", "–"]));
  const body = rows.map((r) => `<tr><td>${esc(r.season)}</td><td>${esc((r.teams || []).join(", "))}</td><td>${num(r.matches)}</td>${cells(r, bat ? r.batting : r.bowling).map((v) => `<td>${v}</td>`).join("")}</tr>`).join("");
  const tot = bat ? c.batting : c.bowling;
  const extra = bat ? (tot ? `HS ${esc(tot.high_score)} · 50s ${num(tot.fifties)} · 100s ${num(tot.hundreds)}` : "") : (tot ? `Best ${esc(tot.best_figures)} · 3-wkt hauls ${num(tot.three_wkt_hauls)}` : "");
  return `<h4 style="margin-top:20px">IPL seasons</h4><p class="note">${bat ? "Batting" : "Bowling"} in each IPL season.${extra ? ` Career: ${extra}.` : ""}</p>
    <div class="seasons-wrap"><table class="seasons"><thead><tr>${cols.map((h) => `<th scope="col">${/^[46]s$/.test(h) ? h : h.toUpperCase()}</th>`).join("")}</tr></thead>
    <tbody>${body}<tr class="total"><td>Career</td><td></td><td>${num(c.matches)}</td>${cells(null, tot).map((v) => `<td>${v}</td>`).join("")}</tr></tbody></table></div>`;
}
function renderProfile() {
  const el = $("p3"), role = R.role, bat = role === "bat", src = R.view.length ? R.view : R.pool;
  loadIPL(); loadMatchups();
  if (!src.length) { el.innerHTML = sec("No eligible players", "Lower the eligibility limits in the sidebar to see players."); return; }
  const names = [...src].sort((a, b) => a.rank - b.rank);
  if (!names.some((p) => p.pid === S.profile)) S.profile = names[0].pid;
  const x = R.pool.find((p) => p.pid === S.profile);
  const [RATE, , dp] = rateInfo(), noun = bat ? "batter" : "bowler";
  const team = x.ipl_2026_team !== "None" ? x.ipl_2026_team : "No IPL 2026 squad";
  const tier = x.rank <= 10 ? `Top-10 ${noun}` : x.rank <= 25 ? `Top-25 ${noun}` : `${noun[0].toUpperCase() + noun.slice(1)}s under pressure`;
  const chips = [[team, team === "Rajasthan Royals" ? "team rr" : "team"], [x.country, "country"], [x.style, "style"],
    [x.best_phase !== "Mixed" ? `Best in the ${x.best_phase.toLowerCase()}` : "No single best phase", "phase"]].filter(([t]) => t);
  const pr = profileOf(role, x.pid), d = x.delta;
  const debut = (pid) => { const c = IPL && IPL[String(pid)]; return c && c.first_match ? String(c.first_match).slice(0, 4) : "Not yet"; };
  const stat = (v, label, sub, cls = "") => `<div class="stat"><b class="${cls}" data-mo-key="ps:${label}">${v}</b><span>${label}</span><small>${sub}</small></div>`;
  el.innerHTML = `<div class="pick-row"><label class="lbl" for="pick">Player</label>${select("pick", names.map((p) => [p.pid, `${p.rank}. ${p.name}`]), S.profile, "Player")}</div>
    <section class="phero" aria-label="Player summary">
      ${portrait(x)}
      <div class="phero-text">
        <p class="kicker"><span class="kno">No. ${x.rank}</span>${tier}</p>
        <h2 class="pname">${esc(x.name)}</h2>
        ${metaLine(x)}
        ${metrics([
          { label: "Pressure rating", value: f(x.score), sub: `Rank ${x.rank} of ${R.pool.length}`, primary: true },
          { label: "Pressure balls", value: x.pn, sub: `${x.pw} ${bat ? "dismissals" : "wickets"}` },
          { label: "Top-10 share", value: pct(x.top10_share), sub: "of 1,000 resamples" }])}
        <dl class="pdet">
          <div><dt>IPL debut</dt><dd>${IPL_STATE === "ready" ? esc(debut(x.pid)) : "…"}</dd></div>
          <div><dt>Rated seasons</dt><dd>${x.first_season}-${x.last_season}</dd></div>
          <div><dt>Rated matches</dt><dd>${x.matches}</dd></div>
          <div><dt>Balls in the IPL</dt><dd>${pct(x.ipl_share)}</dd></div>
        </dl>
      </div>
    </section>
    <div class="stats">
      ${stat(f(x.pressure_wpa100, 2, true), "Win prob. added", "points per 100 pressure balls", x.pressure_wpa100 >= 0 ? "up" : "down")}
      ${stat(f(x.p_rv100, 1, true), "Pressure value", "runs added per 100 balls")}
      ${stat(f(x.n_rv100, 1, true), "Usual level", "per 100 normal balls")}
      ${stat(f(d, 1, true), "Pressure vs normal", d >= 0 ? "better under pressure" : "below own usual level", d >= 0 ? "up" : "down")}
      ${stat(pct(x.consistency), "Consistency", "pressure matches above par")}
      ${stat(f(x.pressure_rate, dp), `${RATE} under pressure`, `normal ${f(x.normal_rate, dp)}`)}
    </div>
    <section class="pcard"><div class="pgrid">
      <div><h3>${bat ? "Where the pressure runs go" : "Where batters score under pressure"}</h3>
        <p class="note">Share of runs on pressure balls by zone, inferred from the recorded shot type (no ball-tracking in the data)${bat && x.style === "Left-handed" ? "; drawn for a left-hander" : ""}.</p>
        ${wheelSVG(pr.zone, bat && x.style === "Left-handed")}</div>
      <div><h3>Under pressure, by phase</h3>
        <p class="note">${bat ? "Strike rate" : "Economy"} on pressure balls; the tick marks the normal level. ${bat ? "Higher" : "Lower"} is better.</p>
        ${phaseBars(pr.phase, role)}</div></div></section>
    ${matchupsHTML(x, bat)}
    ${iplCareer(x, bat)}
    ${sec("Pressure value by season", "Rated matches only: pressure and normal value per 100 balls.", true)}<div class="card"><div id="ss"></div></div>` +
    (x.score_lo !== null ? `<p class="note">Submitted rating ${f(x.official_score)}. In 90% of resampled versions of the data, it falls between ${f(x.score_lo)} and ${f(x.score_hi)}.</p>` : "") +
    `<section class="pdl" aria-label="Download this profile"><div><h4>Download ${esc(x.name)}'s profile</h4>
      <p>PDF of this page, or an Excel file with the summary, phases and season-by-season figures.</p></div>
      <div class="pdl-btns"><button type="button" class="exp-btn" id="pdl_pdf"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M9 15h6"/></svg>Download PDF</button>
        <button type="button" class="exp-btn" id="pdl_xlsx"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18"/></svg><span>Download Excel</span></button></div></section>`;
  $("pick").addEventListener("change", (e) => { S.profile = Number(e.target.value); renderTab(); });
  MO()?.feature(el.querySelector(".phero"), `${role}:${x.pid}`, "profile");
  MO()?.count(el.querySelector(":scope > .stats"));
  $("pdl_pdf").addEventListener("click", exportPDF);
  $("pdl_xlsx").addEventListener("click", () => exportPlayerExcel(x, role));
  const s = D["seasons_" + role].filter((r) => r.pid === x.pid).sort((a, b) => a.season - b.season);
  const l2 = layout(320); l2.xaxis.dtick = 1; l2.shapes = [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: 0, y1: 0, line: { color: C.LINE } }];
  plot("ss", [
    { type: "scatter", mode: "lines+markers", name: "Pressure", x: s.map((r) => r.season), y: s.map((r) => r.pressure_value), customdata: s.map((r) => r.pn),
      line: { color: C.PINK, width: 2.5 }, marker: { size: 8 }, hovertemplate: "%{x}: %{y:+.1f} (%{customdata} pressure balls)<extra>Pressure</extra>" },
    { type: "scatter", mode: "lines+markers", name: "Normal", x: s.map((r) => r.season), y: s.map((r) => r.normal_value),
      line: { color: C.BLUE, width: 1.5, dash: "dot" }, marker: { size: 6 }, hovertemplate: "%{x}: %{y:+.1f}<extra>Normal</extra>" }], l2);
}

function renderPressure() {
  const el = $("p4"), q = D.meta.pressure_q;
  const pv = D.pressure_validation || [], ps = D.pressure_validation_stratified || [];
  const pvCols = [["situation", "Ball type"], ["balls", "Balls"], ["strike_rate", "Strike rate"], ["dismissal_%", "Dismissal %"], ["dot_%", "Dot ball %"],
    ["boundary_%", "Boundary %"], ["avg_WP_swing_%", "Avg. swing in win chance (%)"]].filter(([k]) => pv.length && k in pv[0])
    .map(([key, label]) => ({ key, label, num: key !== "situation" }));
  const psRows = ps.map((r) => ({ ...r, innings: { 1: "Setting", 2: "Chasing" }[r.innings] ?? r.innings, phase: { PP: "Powerplay", MID: "Middle overs", DEATH: "Death overs" }[r.phase] ?? r.phase }));
  const psCols = [["innings", "Innings"], ["phase", "Phase"], ["sr_normal", "Strike rate (normal)"], ["sr_press", "Strike rate (pressure)"], ["dis_normal", "Dismissal % (normal)"],
    ["dis_press", "Dismissal % (pressure)"], ["dot_normal", "Dot % (normal)"], ["dot_press", "Dot % (pressure)"]].filter(([k]) => ps.length && k in ps[0])
    .map(([key, label]) => ({ key, label, num: !["innings", "phase"].includes(key) }));
  el.innerHTML = `<div class="two narrow-left"><div>${sec("Where pressure lives", "Each cell shows one over at one score of wickets lost.")}
      <label class="lbl" for="g_inn">Innings</label>${select("g_inn", [[1, "Setting (1st innings)"], [2, "Chasing (2nd innings)"]], S.gridInn, "Innings")}
      <label class="lbl" for="g_met">Show</label>${select("g_met", [["leverage", "Leverage"], ["pressure_share", "Share of pressure balls"]], S.gridMetric, "Show")}
      <p class="note">A <b>pressure ball</b> is one whose possible swing in win probability is in the top ${pct(q)} of all balls (leverage ≥ ${f(D.meta.threshold)}). Leverage 1.0 is an average ball.</p></div>
    <div class="card"><div id="heat"></div></div></div>` +
    (pv.length ? sec("Pressure balls vs normal balls", "Across all rated balls.", true) + table("t_pv", pv, pvCols) : "") +
    (ps.length ? sec("Like for like", "Same innings and phase, so the comparison is fair.", true) + table("t_ps", psRows, psCols) : "");
  $("g_inn").addEventListener("change", (e) => { S.gridInn = Number(e.target.value); renderTab(); });
  $("g_met").addEventListener("change", (e) => { S.gridMetric = e.target.value; renderTab(); });
  bindTables(el, renderTab);
  const g = D.grid.filter((r) => r.innings === S.gridInn), overs = [...new Set(g.map((r) => r.overid))].sort((a, b) => a - b),
    wk = [...new Set(g.map((r) => r.wickets_lost))].sort((a, b) => a - b), lev = S.gridMetric === "leverage";
  const z = wk.map((w) => overs.map((o) => { const c = g.find((r) => r.wickets_lost === w && r.overid === o); return c ? c[S.gridMetric] : null; }));
  const lay = layout(380, false); lay.xaxis = Object.assign(lay.xaxis, { showgrid: false, dtick: 1, title: { text: "Over", font: { color: C.MUTED, size: 12 } } });
  lay.yaxis = Object.assign(lay.yaxis, { showgrid: false, dtick: 1, title: { text: "Wickets lost", font: { color: C.MUTED, size: 12 } } });
  plot("heat", [{ type: "heatmap", x: overs, y: wk, z, colorscale: PINK_SCALE, zmin: 0, zmax: lev ? 3 : 1, xgap: 2, ygap: 2,
    colorbar: { title: { text: lev ? "Leverage" : "Share" }, outlinewidth: 0, tickfont: { color: C.MUTED, size: 11 } },
    hovertemplate: "Over %{x}, %{y} down: %{z:.2f}<extra></extra>" }], lay);
}

function targetsHTML() {
  const groups = auctionTargets(5); if (!groups.length) return "";
  const ord = (k) => k + (["th", "st", "nd", "rd"][(k % 100 - 20) % 10] || ["th", "st", "nd", "rd"][k % 100] || "th");
  const src = (p) => p.ipl_2026_team === "Rajasthan Royals" ? "Released by RR" : p.ipl_2026_team && p.ipl_2026_team !== "None"
    ? `Released by ${ABBR[p.ipl_2026_team] || p.ipl_2026_team}` : "No IPL 2026 squad";
  return sec("IPL 2027 auction targets", "Players in the auction pool (released, or without an IPL squad) who are best under pressure in the phases where RR rank in the bottom half. Value = runs added (batting) or saved (bowling) per 100 pressure balls in that phase.", true) +
    `<div class="tgt-grid">${groups.map(({ need, list }) => `<section class="tgt">
      <header><h4>${esc(need.role)} · ${esc(need.area)}</h4><p>RR ${ord(need.rr_rank_of_10)} of 10 · ${f(need.rr_value_per100, 1, true)} per 100 (league ${f(need.ipl_avg, 1, true)})</p></header>
      ${list.length ? `<ol>${list.map((p) => `<li><button type="button" class="plink tgt-row" data-pid="${p.pid}" title="Open ${esc(p.name)}'s profile">
        <span class="tgt-name"><b>${esc(p.name)}${p.overseas === "Yes" ? " <i>OS</i>" : ""}</b><small>${esc(src(p))} · #${Math.round(p.official_rank)} overall</small></span>
        <span class="tgt-val">${f(p.phase_value, 1, true)}<small>${p.phase_balls} balls</small></span></button></li>`).join("")}</ol>`
        : `<p class="note">No eligible auction-pool player with 30+ pressure balls in this phase.</p>`}</section>`).join("")}</div>
    <p class="note meta">Spencer Johnson (CSK) is left out until his release is confirmed. Retired players (MS Dhoni, Ajinkya Rahane) and traded players are not in the pool. Players with no IPL 2026 squad appear only if they register for the auction. OS = overseas. Context only: the submitted rankings ignore availability.</p>`;
}
function renderLens() {
  const el = $("p5"), role = R.role, pr = D.rr_profile || [], fit = D["rr_fit_" + role] || [], sq = D.rr_squad_pressure || [];
  el.innerHTML = (pr.length ? sec("Where RR win and lose under pressure", "IPL 2025-2026. Runs added per 100 pressure balls, with RR's rank among the 10 teams.") +
      `<div class="card"><div id="rr"></div></div><p class="note meta"><b>Pink</b> = RR rank in the bottom half of the league: the auction priorities. This view is context only; player availability never changes the rankings.</p>` : "") +
    relNote(rrReleased(), "Marked in the squad table below.") + tradeOutNote("Marked in the squad table below.") +
    tradeNote((x) => { const p = (D.players_bowl || []).concat(D.players_bat || []).find((q) => q.pid === x.pid && q.official_rank);
      return p ? `, rated #${Math.round(p.official_rank)} overall` : ", not enough pressure balls to rate"; }) +
    targetsHTML() +
    `<div class="two"><div>${sec("RR 2026 squad under pressure", "IPL 2025-2026 only. Players with 30 or more pressure balls.", true)}${table("t_sq", sq.map((r) => ({ ...r, ipl2027: rrReleased().includes(r.player) ? "Released" : (rrTradedOut().find((x) => x.name === r.player) ? "Traded to " + (ABBR[rrTradedOut().find((x) => x.name === r.player).to] || "") : "") })), [
      { key: "role", label: "Role" }, { key: "player", label: "Player" }, { key: "pressure_balls", label: "Pressure balls", num: true },
      { key: "pressure_value_per100", label: "Pressure value", num: true, fmt: (v) => f(v, 1, true), help: "Runs added per 100 pressure balls" },
      { key: "consistency", label: "Consistency", num: true, fmt: (v) => f(v, 2) },
      { key: "ipl2027", label: "IPL 2027", cls: (v) => (v ? "v-rel" : ""), help: "IPL 2027 moves: released by RR, or traded to another franchise (retention and trade records)" }], { height: 388 })}</div>
    <div>${sec(`Submitted top 10 ${S.role.toLowerCase()}`, "Availability and where each player fits.", true)}${table("t_fit", fit.map((r) => ({ ...r, ipl_2026_team: ["none", "None"].includes(r.ipl_2026_team) ? "No IPL 2026 squad" : r.ipl_2026_team })), [
      { key: "rank", label: "Rank", num: true }, { key: "player", label: "Player" }, { key: "country", label: "Country" }, { key: "overseas", label: "Overseas" },
      { key: "best_pressure_phase", label: "Best pressure phase" }, { key: "ipl_2026_team", label: "IPL 2026 team" }], { height: 388 })}</div></div>` +
    (fit.length ? `<details class="fit"><summary>How each pick fits RR</summary><div>${fit.map((r) => {
      // IPL 2027 availability from the loaded release lists and trades (the report keeps the IPL 2026 wording)
      const p = (D["players_" + role] || []).find((q) => q.name === r.player), av = p ? availability(p).text : r.status;
      return `<p><b>${r.rank}. ${esc(r.player)}</b>: ${esc(av)}. ${esc(r.rr_fit)}</p>`; }).join("")}</div></details>` : "");
  bindTables(el, renderTab);
  if (!pr.length) return;
  const labels = pr.map((r) => `${r.role} · ${r.area}`), vals = pr.map((r) => r.rr_value_per100);
  const lo = Math.min(...vals, 0), hi = Math.max(...vals, 0), pad = 0.12 * (hi - lo);
  const lay = layout(380, false, { margin: { l: 6, r: 96, t: 14, b: 8 } });
  lay.yaxis = Object.assign(lay.yaxis, { autorange: "reversed", showgrid: false, tickfont: { color: C.INK, size: 12.5 }, ticksuffix: "  " });
  lay.xaxis = Object.assign(lay.xaxis, { range: [lo - (lo < 0 ? pad : 0), hi + pad], title: { text: "Value per 100 pressure balls", font: { color: C.MUTED, size: 12 } } });
  lay.shapes = [{ type: "line", xref: "x", x0: 0, x1: 0, yref: "paper", y0: 0, y1: 1, line: { color: C.LINE } }];
  lay.annotations = [{ xref: "paper", x: 1, xshift: 14, xanchor: "left", yref: "paper", y: 1, yanchor: "bottom", showarrow: false, text: "<b>RR rank</b>", font: { size: 11.5, color: C.MUTED, family: FONT } },
    ...pr.map((r, i) => ({ xref: "paper", x: 1, xshift: 14, xanchor: "left", yref: "y", y: labels[i], showarrow: false,
      text: r.need ? `<b>${r.rr_rank_of_10}</b> of 10` : `${r.rr_rank_of_10} of 10`, font: { size: 12.5, color: r.need ? C.PINK_DEEP : C.INK, family: FONT } }))];
  plot("rr", [{ type: "bar", orientation: "h", x: vals, y: labels, marker: { color: pr.map((r) => (r.need ? C.PINK : C.MARK)) },
    text: vals.map((v) => f(v, 1, true)), textposition: "outside", cliponaxis: false, textfont: { color: C.MUTED, size: 11.5 },
    hovertemplate: "%{y}: %{x:+.1f} per 100 pressure balls<extra></extra>" }], lay);
}

/* attribution for Wikimedia Commons photos (required by their CC licences) */
function photoCredits() {
  const c = D.photo_credits || [];
  if (!c.length) return "";
  const link = (url, text) => (/^https:\/\//.test(url || "") ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));
  return `<details class="grp credits"><summary>Photo credits (${c.length} photos from Wikimedia Commons)</summary>
    <p class="note">Player photos are from Wikimedia Commons under the licences shown, cropped to a square. Players without a freely licensed photo show their initials.</p>
    <ul>${c.map((r) => `<li><b>${esc(r.player)}</b>: ${link(r.source, "photo")} by ${esc(r.artist)}, ${link(r.license_url, r.license)}</li>`).join("")}</ul></details>`;
}
const CHECK_GROUPS = { DQ: "Data quality", PR: "Pressure definition", BAT: "Batting figures", BWL: "Bowling figures", ML: "Model & statistics",
  EL: "Eligibility", RK: "Final ranking", ADV: "Extra robustness checks" };
const CHECK_STATUS = { PASS: ["Pass", "ok"], INFO: ["Info", "info"], LIMITATION: ["Limitation", "lim"], FAIL: ["Fail", "bad"], WARN: ["Warning", "lim"] };
/* "The brief, answered": the Round 1 report requirements in the brief's own words, each with how Halla BOL meets it,
   live numbers from the data, and a link to the tab that holds the evidence. */
function briefCards() {
  const m = D.meta, off = m.official, q = m.pressure_q, tr = D.test_results || [], sh = D.split_half || [];
  const pv = D.pressure_validation || [], P = pv.find((r) => r.situation === "Pressure"), N = pv.find((r) => r.situation === "Normal");
  const swing = P && N ? P["avg_WP_swing_%"] / N["avg_WP_swing_%"] : null;
  const elig = (r) => (D["players_" + r] || []).filter((p) => p.official_rank !== null).length;
  const top10 = (r) => (D["players_" + r] || []).filter((p) => p.official_rank !== null && p.official_rank <= 10);
  const firm = (r) => top10(r).filter((p) => p.top10_share >= 0.5).length;
  const sp = (k, r) => sh.find((x) => x.measure === k && x.role === r);
  const adv = (r) => { const x = tr.find((t) => t.id === "ADV-D" && t.rule.includes(`(${r})`)); const mm = x && x.detail.match(/Spearman (-?[\d.]+)/); return mm ? Number(mm[1]) : null; };
  const counts = {}; tr.forEach((x) => (counts[x.status] = (counts[x.status] || 0) + 1));
  const cards = [
    ["Pressure definition", "The match situations and indicators used, and why", 4, "Where Pressure Lives", [
      `A win-probability model scores every ball from <b>runs needed, balls left, wickets in hand and required rate</b> (score, balls and wickets batting first), with competition and season.`,
      `Each ball's <b>leverage</b> is how far the result could swing on it, measured before it is bowled. The top <b>${pct(q)}</b> of balls (leverage ${f(m.threshold)}+) are pressure balls.`,
      swing ? `Pressure balls carry <b>${f(swing, 1)}×</b> the win-probability swing of other balls, with more dismissals (${f(P["dismissal_%"], 1)}% vs ${f(N["dismissal_%"], 1)}%).` : "",
      "Why not fixed rules (last overs, required rate): they miss most high-stakes balls and flag decided games."]],
    ["Performance measurement", "Batting and bowling metrics, baselines and rating logic", 2, "Pressure vs Normal", [
      "<b>Run value</b> per ball: runs plus the change in expected runs, so a wicket costs runs. The same scale for batters and bowlers (sign reversed).",
      "Two baselines: the <b>league average in the same situation</b> (competition, innings, phase, pressure level, opposition) and the <b>player's own normal level</b>.",
      `Rating = ${Math.round(off.W_PRESSURE * 100)}% pressure value + ${Math.round(off.W_DELTA * 100)}% pressure vs normal + ${Math.round(off.W_CONSISTENCY * 100)}% consistency, each a z-score across eligible players.`]],
    ["Fair comparisons", "Sample sizes, eligibility, match contexts, IPL and T20I", 0, "Rankings", [
      `Small samples are pulled toward average (<b>empirical-Bayes shrinkage</b>, about ${Math.round(m.shrinkage.bat.kp)} / ${Math.round(m.shrinkage.bowl.kp)} pressure balls for batters / bowlers).`,
      `Eligible: <b>${off.MIN_P_BALLS}+ pressure balls and ${off.MIN_ALL_BALLS}+ balls</b> in total: ${elig("bat")} batters and ${elig("bowl")} bowlers. No recency or status filter.`,
      "Ratings use <b>IPL matches and T20Is between the 10 established nations</b>; opposition strength is adjusted; rain-revised targets respected.",
      adv("bat") !== null ? `IPL and T20I are combined with separate context baselines. Their pressure records agree only partly (batters ${f(adv("bat"), 2)}, bowlers ${f(adv("bowl"), 2)}), so T20I-heavy picks rest mainly on international evidence.` : ""]],
    ["Evidence for the top 10", "Results, comparisons, tables and charts behind the order", 0, "Rankings", [
      "Every pick's components (pressure value, vs normal, consistency) are in the Rankings table and each Player Profile.",
      `Independent cross-check: none of the 20 picks has negative <b>win probability added</b> on pressure balls (not an input to the rating).`,
      "Pressure vs Normal shows each pick under pressure against their usual level; How Sure Are We? shows the confidence range of every place."]],
    ["Reliability and limitations", "Consistency across matches, and where the model is less certain", 1, "How Sure Are We?", [
      `<b>1,000 resamples</b> of the matches: places 1–${Math.min(firm("bat"), firm("bowl"))} in each list make the top 10 in most resamples; the rest are close calls.`,
      sp("p_rv100", "bat") ? `Early vs late seasons (2022–24 vs 2025–26): pressure value carries over for bowlers (${f(sp("p_rv100", "bowl").spearman, 2)}) more than batters (${f(sp("p_rv100", "bat").spearman, 2)}).` : "",
      "Limits: weaker first-innings win model, no venue or batter-type match-up adjustment, no recency filter (an inactive player can rank)."]],
    ["Transparent and reproducible", "Someone else can follow and rebuild it", 7, "Checks below", [
      `One command (<code>bash run_all.sh</code>) rebuilds every number from the raw data pack; a clean rebuild reproduces results exactly.`,
      `<b>${tr.length} automated checks</b> run on every build: ${Object.entries(counts).map(([k, v]) => `${v} ${(CHECK_STATUS[k] || [k])[0].toLowerCase()}`).join(", ")}.`,
      "All settings live in one file (config.py) and are listed below."]],
    ["Data, not reputation", "Rankings supported by the supplied data", 0, "Rankings", [
      "Only the supplied ball-by-ball and supporting files are used. No external ratings, reputation, nationality or availability inputs.",
      "Retention, trades and photos are display information only and never reach a rating."]],
  ];
  return `<div class="m-brief">${cards.map(([title, ask, tab, tabName, pts], i) => `<article class="mb-card hue${i % 6}">
      <header><span class="m-num">${i + 1}</span><div><h4>${title}</h4><p>${ask}</p></div></header>
      <ul>${pts.filter(Boolean).map((x) => `<li>${x}</li>`).join("")}</ul>
      ${tab === 7 ? `<a class="mb-go" href="#m-checks">See the checks</a>` : `<button type="button" class="mb-go" data-goto="${tab}">See ${esc(tabName)}</button>`}</article>`).join("")}</div>`;
}
/* Models and data checks used, stated plainly (values from the pipeline settings and outputs) */
function modelsHTML() {
  const tr = D.test_results || [], dq = tr.filter((x) => x.id.startsWith("DQ")), dqPass = dq.filter((x) => x.status === "PASS").length;
  const pr = tr.filter((x) => x.id.startsWith("PR")), prPass = pr.filter((x) => x.status === "PASS").length;
  const models = [
    ["Win-probability model", "Machine learning: gradient-boosted decision trees (scikit-learn <code>HistGradientBoostingClassifier</code>), one model per innings",
     "Features: score or runs needed, balls left, wickets in hand, required run rate, IPL or T20I, season. Monotonic constraints keep it cricket-logical (more wickets in hand never lowers the win chance). 300 trees, depth 4."],
    ["Validation and calibration", "5-fold cross-validation grouped by match, then Platt scaling (logistic regression)",
     "Every match is predicted by a model that never saw it. Accuracy (Brier score, lower is better): 0.131 in chases, 0.224 batting first; 0.25 would be a coin flip."],
    ["Leverage (pressure)", "Expected win-probability swing of each ball, from the model above",
     "Each possible outcome (dot, 1, 2, 3, 4, 6, wicket) is weighted by how often it happens in that phase. Top 25% of legal balls = pressure balls."],
    ["Run expectancy", "Non-linear curve fit (SciPy <code>curve_fit</code>), Duckworth-Lewis-style resource curve",
     "Expected runs still to come for any balls-left and wickets-down state, scaled for each competition and season. Gives each ball's run value."],
    ["Fair ratings", "Empirical-Bayes shrinkage and an opposition-strength model (alternating shrunk averages, similar to ridge regression)",
     "Small samples are pulled toward average by an amount estimated from the data; value is adjusted for the strength of the opposing side."],
    ["Uncertainty", "Bootstrap (1,000 resamples of matches), split-half and sensitivity tests",
     "Confidence range and top-10 share for every player; early-vs-late seasons; different pressure cut-offs and weights."]];
  const checks = [
    ["Data quality", `${dqPass} of ${dq.length} checks pass`, "No duplicate balls; every player and match ID valid; no missing key fields; at most 6 legal balls an over; wides and no-balls not counted as legal; byes and leg-byes not charged to the bowler; batters in the playing XI and squad lists; super overs excluded; 2022 onwards only."],
    ["Score rebuild", "391 of 393 results match", "Scores rebuilt ball by ball reproduce the official winning margins (the 2 differences are recording quirks in the source)."],
    ["Outlier detection", "|z| > 3 screen, 0 left", "Extreme pressure records are flagged and investigated. Investigating the top of the list found a bowler leading on 72 balls against associate and A-team sides; that led to rating only IPL and T20Is between the 10 established nations. No player is beyond 3 standard deviations after it."],
    ["Pressure scenario tests", `${prPass} of ${pr.length} pass`, "Known match situations (tight chases, late defences, comfortable chases, early overs) are checked to land on the right side of the pressure line. One known limitation: early collapses batting first."],
    ["Match context", "Rules applied", "Rain-revised targets and shortened innings respected; no-results and super overs excluded."]];
  return `<div class="m-models"><h4 class="mm-h">Models used</h4><table class="mm-t"><thead><tr><th>Step</th><th>Model or method</th><th>What it does</th></tr></thead><tbody>${
    models.map(([a, b, c]) => `<tr><td><b>${a}</b></td><td>${b}</td><td>${c}</td></tr>`).join("")}</tbody></table>
    <h4 class="mm-h">Data checks and detection</h4><table class="mm-t"><thead><tr><th>Check</th><th>Result</th><th>What it does</th></tr></thead><tbody>${
    checks.map(([a, b, c]) => `<tr><td><b>${a}</b></td><td class="mm-r">${b}</td><td>${c}</td></tr>`).join("")}</tbody></table>
    <p class="note">No deep learning, no external data and no reputation inputs: every model is trained and tested on the supplied data pack only. Code: Python with pandas, scikit-learn and SciPy.</p></div>`;
}
function renderMethod() {
  const el = $("p7"), m = D.meta, off = m.official, q = m.pressure_q, tr = D.test_results || [], sh = D.split_half || [];
  S.checkFilter = S.checkFilter || "All";
  const counts = {}; tr.forEach((t) => (counts[t.status] = (counts[t.status] || 0) + 1));
  const steps = [
    ["Win chance for every ball", "A model trained on 867 IPL and T20I matches gives the batting side's chance of winning before every ball. It was tested on matches it never saw."],
    ["Spot the pressure balls", `For each ball we ask how far the result could swing. The ${pct(q)} of balls that could swing it most are <b>pressure balls</b>.`],
    ["Value each ball fairly", "Runs plus the change in expected runs, so a wicket costs runs. Each ball is compared with the average for the same match situation and the strength of the opposition."],
    ["Compare like with like", "Ratings use IPL matches and T20Is between the 10 established nations. Players with few balls are pulled towards average, so a lucky week can't top the list."],
    ["Build the rating", `Three parts, blended: how much they add under pressure (${Math.round(off.W_PRESSURE * 100)}%), how that compares with their usual level (${Math.round(off.W_DELTA * 100)}%) and how often they deliver (${Math.round(off.W_CONSISTENCY * 100)}%).`],
    ["Test it", "1,000 resampled versions of the data, an early-vs-late season split, and re-runs with different pressure cut-offs and weights."]];
  const settings = [
    ["Pressure balls", `Top ${pct(q)}`, `leverage ${f(m.threshold)} or more`],
    ["Weights", `${Math.round(off.W_PRESSURE * 100)} / ${Math.round(off.W_DELTA * 100)} / ${Math.round(off.W_CONSISTENCY * 100)}`, "pressure · vs normal · consistency"],
    ["Minimum sample", `${off.MIN_P_BALLS} / ${off.MIN_ALL_BALLS}`, "pressure balls · total balls"],
    ["Seasons", `${off.RECENT_FROM}-2026`, "no recency filter"],
    ["Matches used", "IPL + top T20Is", "between the 10 established nations"],
    ["Small samples", `${Math.round(m.shrinkage.bat.kp)} / ${Math.round(m.shrinkage.bowl.kp)}`, "balls of average added (batters / bowlers)"]];
  const groups = {}; tr.forEach((t) => { const g = t.id.split("-")[0]; (groups[g] = groups[g] || []).push(t); });
  const order = Object.keys(CHECK_GROUPS).filter((g) => groups[g]).concat(Object.keys(groups).filter((g) => !CHECK_GROUPS[g]));
  const shown = (t) => S.checkFilter === "All" || t.status === S.checkFilter;
  const pill = (st) => { const [lab, cls] = CHECK_STATUS[st] || [st, "info"]; return `<span class="cpill ${cls}">${lab}</span>`; };
  const checkGroups = order.map((g) => {
    const items = groups[g].filter(shown); if (!items.length) return "";
    const pass = groups[g].filter((t) => t.status === "PASS").length, issues = groups[g].some((t) => t.status !== "PASS" && t.status !== "INFO");
    return `<details class="cgroup hue${order.indexOf(g) % 6}"${issues || S.checkFilter !== "All" ? " open" : ""}><summary><span class="cg-name">${CHECK_GROUPS[g] || g}</span>
        <span class="cg-meta">${pass} of ${groups[g].length} pass</span></summary>
      <ul>${items.map((t) => `<li><span class="c-id">${esc(t.id)}</span><div class="c-main"><b>${esc(t.rule)}</b><span>${esc(t.detail)}</span></div>${pill(t.status)}</li>`).join("")}</ul></details>`;
  }).join("");
  const measure = { p_rv100: "Pressure value", n_rv100: "Normal value", delta: "Pressure vs normal", consistency: "Consistency", score: "Overall rating" };
  const stab = Object.keys(measure).map((k) => {
    const row = (role) => sh.find((r) => r.measure === k && r.role === role);
    const bar = (r, lab) => { if (!r) return ""; const v = Math.max(0, r.spearman);
      return `<div class="stab-bar"><span>${lab}</span><i><b style="width:${Math.min(100, v * 200).toFixed(0)}%"></b></i><em>${f(r.spearman, 2)}</em><small>${r.p_value < 0.05 ? "clear signal" : "weak signal"}</small></div>`; };
    return `<div class="stab-row hue${Object.keys(measure).indexOf(k)}"><h5>${measure[k]}</h5>${bar(row("bat"), "Batters")}${bar(row("bowl"), "Bowlers")}</div>`;
  }).join("");
  const nav = [["m-brief", "The brief, answered"], ["m-models", "Models and data checks"], ["m-how", "How it works"], ["m-set", "Settings"], ["m-checks", "Checks"], ["m-stab", "Does it last?"]].concat(D.photo_credits && D.photo_credits.length ? [["m-credits", "Photo credits"]] : []);
  const total = tr.length || 1;
  el.innerHTML = `<header class="m-head"><p class="kicker"><span class="kno">Method</span>How Halla BOL rates players</p>
      <h2>How the ratings work</h2>
      <p>How the Round 1 brief is answered, six steps from ball-by-ball data to one pressure rating, the settings used for the submission, and the ${tr.length} checks that run on every build.</p>
      <nav class="m-nav" aria-label="On this page">${nav.map(([id, t], i) => `<a href="#${id}"><span>${i + 1}</span>${t}</a>`).join("")}</nav></header>
    <section class="m-sec" id="m-brief"><h3>1. The brief, answered</h3>
      <p class="m-lead">What the SupeRR Selector Round 1 brief asks the methodology to cover, and how Halla BOL covers each point. The PDF report follows the same order.</p>
      ${briefCards()}</section>
    <section class="m-sec" id="m-models"><h3>2. Models and data checks</h3>
      <p class="m-lead">Which machine-learning and statistical models are used at each step, and how the data was checked before any rating.</p>
      ${modelsHTML()}</section>
    <section class="m-sec" id="m-how"><h3>3. How it works</h3>
      <ol class="m-steps">${steps.map(([t, d], i) => `<li class="hue${i}"><span class="m-num">${i + 1}</span><h4>${t}</h4><p>${d}</p></li>`).join("")}</ol></section>
    <section class="m-sec" id="m-set"><h3>4. Submitted settings</h3><p class="m-lead">Change any of these in the sidebar; the badge at the top shows when you're away from the submitted version.</p>
      <dl class="m-settings">${settings.map(([k, v, sub], i) => `<div class="hue${i}"><dt>${k}</dt><dd>${v}</dd><small>${sub}</small></div>`).join("")}</dl></section>
    <section class="m-sec" id="m-checks"><h3>5. Automated checks</h3>
      <div class="m-check-sum"><div class="cbar" role="img" aria-label="${Object.entries(counts).map(([k, v]) => `${v} ${(CHECK_STATUS[k] || [k])[0]}`).join(", ")}">
          ${["PASS", "INFO", "LIMITATION", "WARN", "FAIL"].filter((k) => counts[k]).map((k) => `<i class="${(CHECK_STATUS[k] || [0, "info"])[1]}" style="width:${(100 * counts[k] / total).toFixed(1)}%"></i>`).join("")}</div>
        <div class="cfilter" role="radiogroup" aria-label="Show checks">${["All", ...Object.keys(counts)].map((k) =>
          `<button type="button" role="radio" aria-checked="${S.checkFilter === k}" data-cf="${k}">${k === "All" ? "All" : (CHECK_STATUS[k] || [k])[0]} <span>${k === "All" ? tr.length : counts[k]}</span></button>`).join("")}</div></div>
      <div class="cgroups">${checkGroups}</div></section>
    <section class="m-sec" id="m-stab"><h3>6. Does pressure performance last?</h3>
      <p class="m-lead">We rated players on 2022-2024 only and again on 2025-2026 only. The score shows how well the early rating predicts the later one: 1 is perfectly, 0 is not at all. In sport, anything above 0.2 is a real, lasting signal.</p>
      <div class="stab">${stab}</div></section>
    ${D.photo_credits && D.photo_credits.length ? `<section class="m-sec" id="m-credits"><h3>7. Photo credits</h3>${photoCredits()}</section>` : ""}`;
  el.querySelectorAll("[data-cf]").forEach((b) => b.addEventListener("click", () => { S.checkFilter = b.dataset.cf; renderTab(); }));
  el.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => { S.tab = Number(b.dataset.goto); renderTab(true); $("tabs").scrollIntoView({ block: "start" }); }));
  el.querySelectorAll('a.mb-go[href^="#"]').forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); $(a.getAttribute("href").slice(1))?.scrollIntoView({ block: "start" }); }));
  el.querySelectorAll(".m-nav a").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); const t = $(a.getAttribute("href").slice(1));
    if (t) window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - 12, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }));
}


/* ------------------------------------------------------------------ How sure are we? (bootstrap uncertainty) */
function renderConfidence() {
  const el = $("p1"), role = R.role, label = S.role.toLowerCase();
  const rel = new Map((D["reliability_" + role] || []).map((r) => [r.pid, r]));
  const rows = D["players_" + role].filter((p) => p.official_rank !== null).sort((a, b) => a.official_rank - b.official_rank)
    .slice(0, 20).map((p) => ({ ...p, ...(rel.get(p.pid) || {}), rank: Math.round(p.official_rank) }));
  if (!rows.length) { el.innerHTML = sec("No bootstrap results", "Run the pipeline to build the reliability checks."); return; }
  const verdict = (s) => (s >= 0.6 ? "Strong case" : s >= 0.4 ? "Likely" : "Close call");
  const top = rows.slice(0, 10), out = rows.slice(10);
  const strong = top.filter((r) => r.top10_share >= 0.6).length, close = top.filter((r) => r.top10_share < 0.4);
  const rivals = [...out].sort((a, b) => b.top10_share - a.top10_share).slice(0, 2);
  const insight = `${strong} of the 10 submitted ${label} make the top 10 in at least 60% of resamples.` +
    (close.length ? ` ${close.map((r) => `#${r.rank} ${r.name}`).join(", ")} ${close.length > 1 ? "are close calls" : "is a close call"}` +
      (rivals.length ? `, level with the best challengers outside the list: ${rivals.map((r) => `#${r.rank} ${r.name} (${pct(r.top10_share)})`).join(", ")}.` : ".") : "");
  el.innerHTML = sec(`How sure are we? Submitted top 20 ${label}`, "Every rating carries sampling noise. We re-ran the ratings on 1,000 resampled versions of the matches to see how stable each place is.") +
    `<p class="note callout">${esc(insight)}</p>` +
    `<div class="card"><div id="conf"></div></div>
     <p class="note meta">Dot = submitted rating; line = the range it falls in for 90% of resamples. Pinker dot = more often in the top 10. The dashed line is the top-10 cut.</p>` +
    table("t_conf", rows.map((r) => ({ ...r, range: `${f(r.score_lo)} to ${f(r.score_hi)}`, ranks: `${Math.round(r.rank_lo)}–${Math.round(r.rank_hi)}`, verdict: verdict(r.top10_share) })), [
      { key: "rank", label: "Rank", num: true }, { key: "name", label: "Player" }, { key: "official_score", label: "Rating", num: true, fmt: (v) => f(v) },
      { key: "range", label: "90% range" }, { key: "top10_share", label: "Chance of top 10", prog: true, fmt: (v) => pct(v), help: "Share of 1,000 resamples in which the player finished in the top 10" },
      { key: "rank_median", label: "Typical rank", num: true, fmt: (v) => (v === null || v === undefined ? "" : String(Math.round(v))) },
      { key: "ranks", label: "Rank range (90%)" }, { key: "verdict", label: "Verdict", cls: (v) => "v-" + v.split(" ")[0].toLowerCase() }]);
  bindTables(el, renderTab);
  const y = rows.map((r) => r.rank), sc = rows.map((r) => r.official_score);
  const lay = layout(Math.max(300, 26 * rows.length + 90), false, { margin: { l: 6, r: 24, t: 10, b: 8 } });
  lay.yaxis = Object.assign(lay.yaxis, { autorange: "reversed", tickvals: y, ticktext: rows.map((r) => `${r.rank}. ${esc(r.name)}`), showgrid: false, tickfont: { color: C.INK, size: 12 } });
  lay.xaxis = Object.assign(lay.xaxis, { title: { text: "Pressure rating (90% range across resamples)", font: { color: C.MUTED, size: 12 } }, zeroline: true, zerolinecolor: C.LINE });
  lay.shapes = [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: 10.5, y1: 10.5, line: { color: C.PINK_DEEP, dash: "dash", width: 1 } }];
  lay.annotations = [{ xref: "paper", x: 1, xanchor: "right", y: 10.5, yanchor: "bottom", showarrow: false, text: "top-10 cut", font: { size: 11, color: C.PINK_DEEP } }];
  plot("conf", [{ type: "scatter", mode: "markers", x: sc, y, customdata: rows.map((r) => [r.name, r.score_lo, r.score_hi, r.top10_share]),
    error_x: { type: "data", symmetric: false, array: rows.map((r) => r.score_hi - r.official_score), arrayminus: rows.map((r) => r.official_score - r.score_lo), color: C.FADED, thickness: 2, width: 0 },
    marker: { size: 11, color: rows.map((r) => r.top10_share), colorscale: [[0, C.MARK], [1, C.PINK]], cmin: 0, cmax: 0.8, line: { width: 0 } },
    hovertemplate: "<b>%{customdata[0]}</b><br>Rating %{x:.2f}<br>90% range %{customdata[1]:.2f} to %{customdata[2]:.2f}<br>Top 10 in %{customdata[3]:.0%} of resamples<extra></extra>" }], lay);
}

/* ------------------------------------------------------------------ RR Auction Board (context only; rankings unchanged) */
function availability(p) {
  const st = D.retention[String(p.pid)] || PENDING, team = p.ipl_2026_team;
  const tr = (D.trades || []).find((x) => x.pid === p.pid), abbr = (n) => ABBR[n] || n;
  if ((D.retired || []).includes(p.pid)) return { text: "Retired", cls: "na", sign: false };
  if (tr && tr.to === "Rajasthan Royals") return { text: `Joins RR by trade from ${abbr(tr.from)}`, cls: "rr", sign: true };
  if (tr) return { text: `Traded to ${tr.to}`, cls: "na", sign: false };
  if (p.country === "Pakistan") return { text: "Not expected (no Pakistani player in the IPL since 2008)", cls: "na", sign: false };
  if (team === "Rajasthan Royals") return { text: st === RELEASED ? "Released by RR: buy back" : "Already at RR: retain", cls: "rr", sign: true };
  if (st === RETAINED) return { text: `Retained by ${team}`, cls: "na", sign: false };
  if (st === RELEASED) return { text: `Released by ${team}: auction target`, cls: "go", sign: true, pool: true };
  if (p.country === "Bangladesh") return { text: "Uncertain (no Bangladeshi player in IPL 2026)", cls: "maybe", sign: true };
  if ((!team || team === "None") && p.last_season <= 2024)
    return { text: `No rated match after the ${p.last_season} season: check the player is still active`, cls: "na", sign: false };
  if (!team || team === "None") return { text: "No IPL 2026 squad: auction target", cls: "go", sign: true, pool: true };
  return { text: `${team}: only if released`, cls: "maybe", sign: true };
}
/* IPL 2027 auction targets for the Squad Lens: for each phase where RR are bottom half under pressure, the eligible players
   who are actually in the auction pool (released by another franchise, released by RR, or without an IPL squad), best in that
   phase first. Context only: the same ratings re-sorted; nothing here changes a rank. */
function auctionTargets(n = 5) {
  const needs = (D.rr_profile || []).filter((r) => r.need && ["PP", "MID", "DEATH"].includes(r.key));
  return needs.map((need) => {
    const role = need.role === "Batting" ? "bat" : "bowl", ph = need.key.toLowerCase();
    const list = D["players_" + role].filter((p) => p.official_rank !== null && (p[ph + "_balls"] || 0) >= 30)
      .map((p) => ({ ...p, av: availability(p), phase_value: p[ph + "_value"], phase_balls: p[ph + "_balls"] }))
      .filter((p) => p.av.pool || (p.ipl_2026_team === "Rajasthan Royals" && isReleased(p.pid)))
      .sort((a, b) => b.phase_value - a.phase_value).slice(0, n);
    return { need, role, list };
  });
}
function renderAuction() {
  const el = $("p6"), needs = (D.rr_profile || []).filter((r) => r.need && ["PP", "MID", "DEATH"].includes(r.key));
  const pending = Object.values(D.retention).every((s) => s === PENDING);
  if (S.onlySign === undefined) S.onlySign = false;
  const cards = needs.map((n, i) => {
    const role = n.role === "Batting" ? "bat" : "bowl", ph = n.key.toLowerCase();
    let pool = D["players_" + role].filter((p) => p.official_rank !== null && (p[ph + "_balls"] || 0) >= 30)
      .map((p) => ({ ...p, phase_value: p[ph + "_value"], phase_balls: p[ph + "_balls"], av: availability(p) }));
    if (S.onlySign) pool = pool.filter((p) => p.av.sign);
    pool.sort((a, b) => b.phase_value - a.phase_value);
    const top = pool.slice(0, 6);
    const ord = (k) => k + (["th", "st", "nd", "rd"][(k % 100 - 20) % 10] || ["th", "st", "nd", "rd"][k % 100] || "th");
    return `<div class="need">
      <div class="need-head"><div><h3>${esc(n.role)} · ${esc(n.area)}</h3>
        <p>RR rank <b>${ord(n.rr_rank_of_10)} of 10</b> · ${f(n.rr_value_per100, 1, true)} runs per 100 pressure balls (league average ${f(n.ipl_avg, 1, true)})</p></div>
        <span class="need-tag">Need ${i + 1}</span></div>` +
      (top.length ? table("t_need" + i, top.map((p, j) => ({ ...p, pos: j + 1 })), [
        { key: "pos", label: "#", num: true },
        { key: "name", label: "Player", fmt: (v, r) => `${v}${r.overseas === "Yes" ? " (OS)" : ""}` },
        { key: "phase_value", label: "Value in this phase", num: true, fmt: (v) => f(v, 1, true), help: "Runs added per 100 pressure balls in this phase (shrunk for small samples)" },
        { key: "phase_balls", label: "Pressure balls", num: true },
        { key: "official_rank", label: "Overall rank", num: true, fmt: (v) => `#${Math.round(v)}` },
        { key: "country", label: "Country" },
        { key: "av", label: "Availability", fmt: (v) => v.text, cls: (v) => "av-" + v.cls }]) : `<p class="note">No eligible players with 30+ pressure balls in this phase${S.onlySign ? " who RR can sign" : ""}.</p>`) +
      `</div>`;
  }).join("");
  el.innerHTML = sec("RR Auction Board", "RR's weakest pressure phases (IPL 2025-2026) and the eligible players who add the most runs under pressure in exactly that phase.") +
    `<div class="board-bar"><label class="toggle"><input type="checkbox" id="only_sign"${S.onlySign ? " checked" : ""}> Only players RR can sign</label>
     <span class="note">${pending ? "IPL 2027 retention lists not loaded yet: availability is based on IPL 2026 squads." : "Availability uses the loaded IPL 2027 retention lists."} OS = overseas player.</span></div>` +
    cards + `<p class="note">Context only: this board re-sorts the same ratings by phase. It never changes the submitted rankings, which ignore team, nationality and availability.</p>`;
  $("only_sign").addEventListener("change", (e) => { S.onlySign = e.target.checked; renderTab(); });
  bindTables(el, renderTab);
}

const RENDER = [renderRankings, renderConfidence, renderScatter, renderProfile, renderPressure, renderLens, renderAuction, renderMethod, renderInternal];
/* Seamless re-render: hold the panel's height while it is rebuilt (no collapse, no scroll jump) and put keyboard focus
   back on the same control, so changing a dropdown, filter or sort never makes the page flicker or lose your place. */
function focusKey() {
  const a = document.activeElement;
  if (!a || a === document.body) return null;
  if (a.id) return "#" + CSS.escape(a.id);
  const pop = a.closest(".pop[id]");
  if (pop && a.matches("input[type=checkbox]")) return `#${CSS.escape(pop.id)} input[value="${CSS.escape(a.value)}"]`;
  if (pop && a.matches(".dd-btn")) return `#${CSS.escape(pop.id)} .dd-btn`;
  if (pop && a.dataset.a) return `#${CSS.escape(pop.id)} [data-a="${a.dataset.a}"]`;
  return null;
}
function stable(el, fn) {
  const key = focusKey(), y = window.scrollY;
  el.style.minHeight = el.offsetHeight + "px";
  fn();
  if (key) { const n = document.querySelector(key); if (n && n !== document.activeElement) n.focus({ preventScroll: true }); }
  if (window.scrollY !== y) window.scrollTo(0, y);
  requestAnimationFrame(() => { el.style.minHeight = ""; });
}
function fadeIn(...els) {
  for (const el of els) { if (!el) continue; el.classList.remove("enter"); void el.offsetWidth; el.classList.add("enter"); }
}
function renderTab(fresh = false) {
  document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", String(Number(b.dataset.tab) === S.tab)));
  for (let i = 0; i < RENDER.length; i++) $("p" + i).hidden = i !== S.tab;
  const ib = $("internal_btn"); if (ib) ib.setAttribute("aria-pressed", String(S.tab === 8));   // internal notes live behind the top-bar button
  const el = $("p" + S.tab);
  if (fresh === true) { RENDER[S.tab](); if (MO()) MO().panel(el); else fadeIn(el); } else stable(el, RENDER[S.tab]);
  MO()?.tabs();
}
function update() {
  R = compute();
  renderSidebar(); renderHeader(); renderTab();
}
function setRole(role) {
  if (role === S.role) return;
  S.role = role;
  Object.assign(S, { hand: "All", arm: "All", btype: "All", pace: "All", profile: null, spot: 0 });      // filters that only exist for one role
  S.styles.clear();
  try { const u = new URL(location.href); u.searchParams.set("role", role); history.replaceState(null, "", u); } catch (e) { /* URL is cosmetic */ }
  R = compute(); renderSidebar(); renderHeader(); renderTab(true);
  fadeIn($("head"), $("kpis"));
}

/* ------------------------------------------------------------------ events */
function bindStatic() {
  document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => setRole(b.dataset.role)));
  for (const k of ["w_p", "w_d", "w_c", "min_p", "min_b", "min_ipl", "top_n"]) $(k).addEventListener("input", (e) => { S[k] = Number(e.target.value); update(); });
  $("since").addEventListener("change", (e) => { S.since = Number(e.target.value); update(); });
  $("seasons").innerHTML = Object.keys(SEASON_OPTS).map((o) => `<option value="${o}">${o === "All" ? "All seasons" : o.includes("-") ? "Seasons " + o : "Season " + o}</option>`).join("");
  $("seasons").addEventListener("change", (e) => { S.seasons = e.target.value; update(); });
  $("competition").addEventListener("change", (e) => { S.competition = e.target.value; update(); });
  $("btype").addEventListener("change", (e) => { S.btype = e.target.value; update(); });
  $("hand").addEventListener("change", (e) => { if (R.role === "bat") S.hand = e.target.value; else S.arm = e.target.value; update(); });
  $("reset").addEventListener("click", () => {
    Object.assign(S, DEFAULTS, { ptype: "All", hand: "All", arm: "All", btype: "All", pace: "All", phase: "All", ret: "All", search: "" });
    S.countries.clear(); $("search").value = ""; $("seasons").value = "All"; $("competition").value = "All"; update();
  });
  let t = null;
  $("search").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { S.search = e.target.value; update(); }, 150); });
  document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => { const t = Number(b.dataset.tab); if (t === S.tab) return; S.tab = t; renderTab(true); }));
  $("tabs").addEventListener("keydown", (e) => {
    if (!["ArrowRight", "ArrowLeft"].includes(e.key)) return;
    const order = [...document.querySelectorAll("#tabs button")].map((b) => Number(b.dataset.tab)), i = order.indexOf(S.tab);   // on-screen order
    S.tab = order[(i + (e.key === "ArrowRight" ? 1 : order.length - 1)) % order.length]; renderTab(true); document.querySelector(`#tabs button[data-tab="${S.tab}"]`).focus();
  });
  // Sidebar: collapsible on desktop (remembered per browser), slide-in drawer on small screens
  const narrow = () => window.matchMedia("(max-width: 900px)").matches;
  const resizeCharts = () => setTimeout(() => document.querySelectorAll(".js-plotly-plot").forEach((p) => { if (p.offsetParent) Plotly.Plots.resize(p); }), 220);
  const setSide = (open, keyboard) => {
    if (narrow()) document.body.classList.toggle("side-open", open);
    else {
      document.body.classList.toggle("side-collapsed", !open);
      try { localStorage.setItem("hb_sidebar", open ? "open" : "closed"); } catch (e) { /* storage blocked: still works for this visit */ }
      resizeCharts();
    }
    syncSideButton();
    // move focus with the panel for keyboard users; after a mouse click, don't light up a focus ring
    if (keyboard) { if (open || !narrow()) $("side_close").focus(); else $("menu").focus(); } else document.activeElement?.blur?.();
  };
  // the bottom button collapses the panel to a logo-only strip (desktop) or closes the drawer (small screens)
  const syncSideButton = () => {
    const open = narrow() ? document.body.classList.contains("side-open") : !document.body.classList.contains("side-collapsed");
    const b = $("side_close"), label = open ? "Collapse panel" : "Expand panel";
    b.setAttribute("aria-expanded", String(open)); b.setAttribute("aria-label", label); b.title = label;
    $("menu").setAttribute("aria-expanded", String(open));
  };
  // desktop: the panel starts collapsed (logo strip) unless the viewer expanded it before; small screens keep the closed drawer
  // always start with the sidebar open on desktop, whatever was left last visit (small screens keep the closed drawer)
  document.body.classList.remove("side-collapsed");
  syncSideButton();
  $("menu").addEventListener("click", (e) => setSide(true, e.detail === 0));
  $("side_close").addEventListener("click", (e) => setSide(narrow() ? false : document.body.classList.contains("side-collapsed"), e.detail === 0));
  $("scrim").addEventListener("click", () => setSide(false));
  // collapsed rail: role shortcuts act in place; group shortcuts expand the panel and open that group
  document.querySelectorAll(".rail-btn").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.rail) { document.querySelector(`.seg button[data-role="${b.dataset.rail}"]`)?.click(); syncRail(); return; }
    if (b.hasAttribute("data-rail-reset")) { $("reset").click(); return; }
    const g = document.querySelectorAll("#side details.grp")[+b.dataset.open];
    setSide(true, false);
    if (g) { g.open = true; setTimeout(() => g.scrollIntoView({ block: "start", behavior: MO()?.reduced() ? "auto" : "smooth" }), 60); g.querySelector("summary")?.focus({ preventScroll: true }); }
  }));
  syncRail();
  // key-number cards: collapsible
  const setKpis = (open) => {
    document.body.classList.toggle("kpis-off", !open);
    const b = $("kpi_toggle"); b.setAttribute("aria-expanded", String(open));
    b.querySelector("span").textContent = open ? "Hide" : "Show";
    b.title = open ? "Hide the key numbers" : "Show the key numbers";
  };
  setKpis(true);                      // always start with the key numbers open; Hide closes them for this visit
  $("kpi_toggle").addEventListener("click", () => setKpis(document.body.classList.contains("kpis-off")));
  bindVoice(); bindChat();
}
function syncRail() { document.querySelectorAll(".rail-btn[data-rail]").forEach((b) => b.setAttribute("aria-pressed", String(!!S && b.dataset.rail === S.role))); }

/* voice search: browser speech recognition (Chrome / Edge, Indian English) types the spoken name into the search box */
function bindVoice() {
  const btn = $("mic"), box = $("search"), BASE = box.placeholder;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MSG = { "audio-capture": "No microphone found. Check your input device", "not-allowed": "Mic blocked. Allow it via the icon left of the address",
    "service-not-allowed": "Microphone blocked by the browser. Allow it for this site", "no-speech": "Didn't hear anything. Tap the mic and try again",
    "network": "Voice search needs internet. Type the name instead", "aborted": "Voice search stopped", "language-not-supported": "Indian English speech is not available in this browser" };
  let timer = null, rec = null;
  const status = (text, err) => { box.placeholder = text; btn.title = text; btn.classList.toggle("err", !!err); clearTimeout(timer);
    if (text !== BASE) timer = setTimeout(() => status(BASE, false), err ? 7000 : 3000); };
  btn.addEventListener("click", () => {
    if (!SR) { status("Voice search works in Chrome or Edge. Type the name instead", true); return; }
    if (rec) { rec.abort(); return; }
    rec = new SR(); rec.lang = "en-IN"; rec.interimResults = false; rec.maxAlternatives = 1;
    btn.classList.add("on"); status("Listening… say a player name", false);
    rec.onresult = (e) => {
      let t = e.results[0][0].transcript.trim().replace(/^(search( for)?|show( me)?|find|look up|player)\s+/i, "").replace(/[.?!]+$/, "");
      status(`Heard "${t}"`, false); box.value = t; S.search = t; update();
    };
    rec.onerror = (e) => { status(MSG[e.error] || "Voice search error: " + e.error, true); try { rec.abort(); } catch (x) { /* already stopped */ } };
    rec.onend = () => { btn.classList.remove("on"); rec = null; };
    try { rec.start(); } catch (x) { btn.classList.remove("on"); rec = null; status("Could not start the microphone. Try again", true); }
  });
}

/* chat: rule-based assistant (chat.js), answers only from this dashboard's data */
const CHAT = [];
function md(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[\s(·])\*(?!\s)(.+?)\*(?=[\s.,;:)!?·]|$)/g, "$1<i>$2</i>").replace(/(^|[\s(])_(.+?)_(?=[\s.,;:)!?]|$)/g, "$1<i>$2</i>").replace(/`(.+?)`/g, "<code>$1</code>");
  const out = []; let list = null;
  for (const line of String(text).split("\n")) {
    const ul = line.match(/^\s*[-*•]\s+(.*)/), ol = line.match(/^\s*\d+\.\s+(.*)/);
    if (ul || ol) {
      const tag = ul ? "ul" : "ol";
      if (!list || list.tag !== tag) { if (list) out.push(`</${list.tag}>`); out.push(`<${tag}>`); list = { tag }; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
    } else {
      if (list) { out.push(`</${list.tag}>`); list = null; }
      if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
  }
  if (list) out.push(`</${list.tag}>`);
  return out.join("");
}
/* welcome: a short introduction and four quiet suggestion rows.
   A row either asks its question straight away (q) or fills the box for the user to finish (fill). */
const CHAT_ICON = {
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  compare: '<path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/>' };
const CHAT_SUGGEST = [
  { label: "RR's most consistent batter", q: "Who is RR's most consistent batter?", icon: "person" },
  { label: "Compare two players", fill: "Compare ", icon: "compare" },
  { label: "What's a pressure ball?", q: "What does pressure ball mean?", icon: "info" },
  { label: "Where RR struggle", q: "Where does RR struggle most?", icon: "trend" }];
let CHAT_TYPING = false;
const chatIco = (n) => `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CHAT_ICON[n]}</svg>`;
function renderChat() {
  const box = $("chat_msgs"), empty = !CHAT.length && !CHAT_TYPING;
  box.classList.toggle("welcome", empty);
  box.innerHTML = empty
    ? `<div class="chat-hi"><h4>Let's talk cricket.</h4><p>Pressure ratings for IPL and T20I players, 2022–26.</p></div>
       <div class="chat-sugs">${CHAT_SUGGEST.map((s) =>
         `<button type="button" class="chat-sug" ${s.q ? `data-q="${esc(s.q)}"` : `data-fill="${esc(s.fill)}"`}>${esc(s.label)}</button>`).join("")}</div>`
    : CHAT.slice(-12).map(([who, t]) => who === "user"
        ? `<div class="m user"><span>${esc(t)}</span></div>`
        : `<div class="m bot"><span class="m-av" aria-hidden="true">HB</span><div class="m-body">${md(t)}</div></div>`).join("") +
      (CHAT_TYPING ? `<div class="m bot typing" aria-label="Halla BOL is typing"><span class="m-av" aria-hidden="true">HB</span><div class="m-body"><i></i><i></i><i></i></div></div>` : "");
  box.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => ask(b.dataset.q)));
  box.querySelectorAll("[data-fill]").forEach((b) => b.addEventListener("click", () => {
    const q = $("chat_q"); q.value = b.dataset.fill; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }));
  box.scrollTop = empty ? 0 : box.scrollHeight;
  $("chat_clear").hidden = empty;
  $("chat").querySelector(".chat-quick").hidden = empty;
}
function ask(q) {
  q = q.trim(); if (!q || CHAT_TYPING) return;
  let a;
  try {
    const ctx = { role: R.role, pool: R.pool, official: R.official, players: { bat: D.players_bat, bowl: D.players_bowl }, tests: D.test_results || [], rr_profile: D.rr_profile || [] };
    a = window.HBChat ? window.HBChat.answer(q, ctx) : "The assistant is still loading. Try again in a moment.";
  } catch (e) { a = "Sorry, I couldn't answer that. Try rephrasing, for example: Where does Hazlewood rank?"; }
  // show the question at once, a short typing indicator, then the answer (instant when reduced motion is on)
  CHAT.push(["user", q]); CHAT_TYPING = true; renderChat();
  const done = () => { CHAT_TYPING = false; CHAT.push(["assistant", a]); renderChat(); MO()?.msgs($("chat_msgs")); };
  if (MO()?.reduced()) done(); else setTimeout(done, 420);
}
function bindChat() {
  const panel = $("chat"), btn = $("chat_btn");
  const close = (refocus) => { btn.setAttribute("aria-expanded", "false"); (MO() ? MO().pop(panel, false) : Promise.resolve()).then(() => { panel.hidden = true; }); if (refocus) btn.focus(); };
  btn.addEventListener("click", () => { if (!panel.hidden) { close(false); return; } panel.hidden = false; btn.setAttribute("aria-expanded", "true"); MO()?.pop(panel, true); renderChat(); $("chat_q").focus(); });
  // voice questions: browser speech recognition (Chrome / Edge, Indian English); asks as soon as it hears you
  const mic = $("chat_mic"), qbox = $("chat_q"), BASE = qbox.placeholder, SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, tm = null;
  const say = (t, err) => { qbox.placeholder = t; mic.classList.toggle("err", !!err); clearTimeout(tm); if (t !== BASE) tm = setTimeout(() => say(BASE), err ? 6000 : 3000); };
  let finalText = "", silence = null, sent = false;
  const send = () => { clearTimeout(silence); const t = qbox.value.trim(); if (sent) return; sent = true;
    if (rec) { try { rec.stop(); } catch (x) { /* already stopped */ } }
    if (t) { qbox.value = ""; ask(t); } say(BASE); };
  mic.addEventListener("click", () => {
    if (!SR) { say("Voice works in Chrome or Edge. Type your question instead", true); return; }
    if (rec) { send(); return; }                       // tap again: send what was heard so far
    finalText = ""; sent = false; qbox.value = "";
    rec = new SR(); rec.lang = "en-IN"; rec.interimResults = true; rec.continuous = true; rec.maxAlternatives = 1;
    mic.classList.add("on"); mic.setAttribute("aria-label", "Stop and send"); say("Listening… speak your question, then pause");
    rec.onresult = (e) => {                            // keep typing while you speak; send after 1.5 s of silence
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += (finalText ? " " : "") + t.trim(); else interim += t;
      }
      qbox.value = (finalText + " " + interim).trim();
      clearTimeout(silence); silence = setTimeout(send, 1500);
    };
    rec.onerror = (e) => { if (e.error === "aborted") return;
      say(e.error === "not-allowed" || e.error === "service-not-allowed" ? "Microphone blocked. Allow it for this site" :
        e.error === "no-speech" ? "Didn't hear anything. Tap the mic and try again" : "Voice didn't work. Type your question instead", true); };
    rec.onend = () => { mic.classList.remove("on"); mic.setAttribute("aria-label", "Ask by voice"); rec = null; if (!sent && qbox.value.trim()) send(); };
    try { rec.start(); } catch (x) { mic.classList.remove("on"); rec = null; say("Couldn't start the microphone. Try again", true); }
  });
  $("chat_close").addEventListener("click", () => close(true));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) close(true); });
  panel.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => ask(b.dataset.q === "top5" ? `Top 5 ${S.role.toLowerCase()}` : b.dataset.q)));
  $("chat_form").addEventListener("submit", (e) => { e.preventDefault(); const i = $("chat_q"); ask(i.value); i.value = ""; });
  $("chat_clear").addEventListener("click", () => { CHAT.length = 0; renderChat(); });
}


/* ------------------------------------------------------------------ RR Internal: development notes for the current squad */
const INT_PHASES = [["PP", "pp", "powerplay"], ["MID", "mid", "middle overs"], ["DEATH", "death", "death overs"]];
function intRef(role) {      // comparison group: rated players with 100+ pressure balls and 200+ balls (the ranking pool)
  if (!INT_REF[role]) {
    const pool = D["players_" + role].filter((p) => p.pn >= 100 && p.balls >= 200), ids = new Set(pool.map((p) => p.pid));
    const t = D["profile_" + role], ph = {};
    INT_PHASES.forEach(([k]) => (ph[k] = { balls: 0, runs: 0, dots: 0, outs: 0, vals: [], rates: [] }));
    if (t) for (let i = 0; i < t.pid.length; i++) {
      if (t.kind[i] !== "phase" || !ids.has(t.pid[i]) || !ph[t.key[i]]) continue;
      const a = ph[t.key[i]]; a.balls += t.p_balls[i]; a.runs += t.p_runs[i]; a.dots += t.p_dots[i]; a.outs += t.p_outs[i];
    }
    INT_PHASES.forEach(([k, c]) => { ph[k].vals = pool.filter((p) => (p[c + "_balls"] || 0) >= 30 && p[c + "_value"] !== null).map((p) => p[c + "_value"]); });
    const col = (k) => pool.map((p) => p[k]).filter(isNum);
    INT_REF[role] = { pool, ph, p_rv100: col("p_rv100"), consistency: col("consistency"), delta: col("delta"),
      rateChange: pool.map((p) => p.pressure_rate - p.normal_rate).filter(isNum) };
  }
  return INT_REF[role];
}
const INT_REF = {};
const pctile = (arr, v) => (arr.length && isNum(v) ? Math.round(100 * arr.filter((a) => a <= v).length / arr.length) : null);

function intAssess(p, role) {
  const bat = role === "bat", ref = intRef(role), prof = profileOf(role, p.pid).phase;
  const strengths = [], gaps = [], work = [];
  const pv = pctile(ref.p_rv100, p.p_rv100), pc = pctile(ref.consistency, p.consistency), pdl = pctile(ref.delta, p.delta);
  const rate = (r, b) => (b ? (bat ? 100 * r / b : 6 * r / b) : null);
  // overall pressure value
  if (pv >= 70) strengths.push({ s: pv, t: `Pressure value <b>${f(p.p_rv100, 1, true)}</b> runs per 100 balls, better than ${pv}% of ${bat ? "batters" : "bowlers"}` });
  if (pv !== null && pv <= 35) gaps.push({ s: 50 - pv, t: `Pressure value <b>${f(p.p_rv100, 1, true)}</b> per 100 balls, below ${100 - pv}% of ${bat ? "batters" : "bowlers"} (median ${f(median(ref.p_rv100), 1, true)})`,
    w: bat ? "Raise run output when the game is tight: current value is below par" : "Concede fewer runs than par in tight overs" });
  // consistency
  if (pc >= 70) strengths.push({ s: pc, t: `Consistent: above par in <b>${pct(p.consistency)}</b> of pressure matches` });
  if (pc !== null && pc <= 35) gaps.push({ s: 50 - pc, t: `Above par in only <b>${pct(p.consistency)}</b> of pressure matches (median ${pct(median(ref.consistency))})`,
    w: "Repeatable contributions: deliver above par in more pressure matches, not just the big days" });
  // pressure vs own normal level
  if (p.delta >= 3 && pdl >= 65) strengths.push({ s: pdl, t: `Lifts under pressure: <b>${f(p.delta, 1, true)}</b> per 100 balls above own normal level` });
  if (p.delta <= -3) gaps.push({ s: 20 + Math.min(30, -p.delta), t: `Drops <b>${f(-p.delta, 1)}</b> runs per 100 balls below own normal level under pressure`,
    w: bat ? "Carry the normal-game tempo into high-pressure overs" : "Keep normal-game control when the match is tight" });
  // phases
  INT_PHASES.forEach(([k, c, name]) => {
    const balls = p[c + "_balls"] || 0, v = p[c + "_value"], ph = prof[k];
    if (balls < 30 || !isNum(v)) return;
    const vp = pctile(ref.ph[k].vals, v), L = ref.ph[k], lRate = rate(L.runs, L.balls), lDots = L.balls ? L.dots / L.balls : null, lOutRate = L.outs ? L.balls / L.outs : null;
    const myRate = ph ? rate(ph.p_runs, ph.p_balls) : null, myDots = ph && ph.p_balls ? ph.p_dots / ph.p_balls : null, myOutRate = ph && ph.p_outs ? ph.p_balls / ph.p_outs : null;
    const rateTxt = bat ? `strike rate ${f(myRate, 0)} (league ${f(lRate, 0)})` : `economy ${f(myRate, 2)} (league ${f(lRate, 2)})`;
    if (vp >= 75) strengths.push({ s: vp, t: `Strong in the ${name}: <b>${f(v, 1, true)}</b> per 100 pressure balls, ${rateTxt}` });
    if (vp !== null && vp <= 30) {
      // name the real cause: if the scoring rate / economy is fine, the value is being lost through wickets
      const rateOk = myRate !== null && lRate !== null && (bat ? myRate >= lRate : myRate <= lRate);
      const outTxt = myOutRate !== null && lOutRate !== null
        ? (bat ? `out every ${f(myOutRate, 0)} balls (league ${f(lOutRate, 0)})` : `one wicket every ${f(myOutRate, 0)} balls (league ${f(lOutRate, 0)})`)
        : (bat ? "" : "no wickets in this phase");
      const cause = rateOk && outTxt
        ? (bat ? `strike rate ${f(myRate, 0)} keeps up with the league's ${f(lRate, 0)}, but ${outTxt}`
               : `economy ${f(myRate, 2)} is in line with the league's ${f(lRate, 2)}, but only ${outTxt}`)
        : rateTxt;
      gaps.push({ s: 45 - vp, t: `Weak in the ${name}: <b>${f(v, 1, true)}</b> per 100 pressure balls over ${Math.round(balls)} balls; ${cause}` });
      if (rateOk && outTxt) {
        work.push(bat ? `Survival in the ${name}: ${outTxt}` : `Wicket-taking in the ${name}: ${outTxt}`);
      } else if (bat) {
        if (myDots !== null && lDots !== null && myDots > lDots + 0.03) work.push(`Strike rotation in the ${name}: ${pct(myDots)} dot balls under pressure vs league ${pct(lDots)}`);
        else if (myOutRate !== null && lOutRate !== null && myOutRate < lOutRate * 0.85) work.push(`Survival in the ${name}: out every ${f(myOutRate, 0)} pressure balls vs league ${f(lOutRate, 0)}`);
        else work.push(`Scoring rate in the ${name} under pressure: ${rateTxt}`);
      } else {
        if (myDots !== null && lDots !== null && myDots < lDots - 0.03) work.push(`Build dot-ball pressure in the ${name}: ${pct(myDots)} dots vs league ${pct(lDots)}`);
        else work.push(`${name[0].toUpperCase() + name.slice(1)} control under pressure: ${rateTxt}`);
      }
    }
  });
  // batting: dismissal rate; bowling: wicket rate and economy rise
  const all = INT_PHASES.reduce((a, [k]) => { const x = prof[k]; if (x) { a.b += x.p_balls; a.r += x.p_runs; a.o += x.p_outs; a.d += x.p_dots; } return a; }, { b: 0, r: 0, o: 0, d: 0 });
  const LA = INT_PHASES.reduce((a, [k]) => { const x = ref.ph[k]; a.b += x.balls; a.o += x.outs; a.d += x.dots; return a; }, { b: 0, o: 0, d: 0 });
  if (all.b >= 30 && all.o && LA.o) {
    const mine = all.b / all.o, lg = LA.b / LA.o;
    if (bat && mine < lg * 0.8) { gaps.push({ s: 18, t: `Dismissed every <b>${f(mine, 0)}</b> pressure balls (league every ${f(lg, 0)})` }); work.push(`Shot selection under pressure: lower the dismissal rate (out every ${f(mine, 0)} balls vs ${f(lg, 0)})`); }
    if (bat && mine > lg * 1.3) strengths.push({ s: 72, t: `Hard to dismiss under pressure: out every <b>${f(mine, 0)}</b> balls (league ${f(lg, 0)})` });
    if (!bat && mine < lg * 0.8) strengths.push({ s: 74, t: `Wicket-taker under pressure: a wicket every <b>${f(mine, 0)}</b> balls (league ${f(lg, 0)})` });
    if (!bat && mine > lg * 1.3) { gaps.push({ s: 18, t: `Few wickets under pressure: one every <b>${f(mine, 0)}</b> balls (league ${f(lg, 0)})` }); work.push(`Wicket threat in tight overs: one wicket every ${f(mine, 0)} pressure balls vs league ${f(lg, 0)}`); }
  }
  if (!bat && isNum(p.pressure_rate) && isNum(p.normal_rate)) {
    const rise = p.pressure_rate - p.normal_rate, lr = median(ref.rateChange);
    if (rise > lr + 0.5) gaps.push({ s: 16, t: `Economy rises under pressure: <b>${f(p.pressure_rate, 2)}</b> vs ${f(p.normal_rate, 2)} normally (league change ${f(lr, 2, true)})` });
    if (rise < lr - 0.5) strengths.push({ s: 70, t: `Tighter under pressure: economy <b>${f(p.pressure_rate, 2)}</b> vs ${f(p.normal_rate, 2)} normally` });
  }
  gaps.forEach((g) => { if (g.w && (!/run output|fewer runs/i.test(g.w) || !work.length)) work.push(g.w); });
  strengths.sort((a, b) => b.s - a.s); gaps.sort((a, b) => b.s - a.s);
  const phases = INT_PHASES.map(([k, c, name]) => ({ name, v: p[c + "_value"], balls: Math.round(p[c + "_balls"] || 0), med: median(ref.ph[k].vals) }));
  return { pv, pc, pdl, phases, strengths: strengths.slice(0, 3), gaps: gaps.slice(0, 3), work: [...new Set(work)].slice(0, 3) };
}

const INT_THEMES = [[/death/i, "Death overs"], [/middle/i, "Middle overs"], [/powerplay/i, "Powerplay"], [/wicket/i, "Wicket-taking"],
  [/survival|dismissal/i, "Survival"], [/repeatable/i, "Consistency"], [/normal-game/i, "Pressure drop-off"], [/run output|fewer runs/i, "Overall output"]];
const intTheme = (t) => (INT_THEMES.find(([re]) => re.test(t)) || [null, "Other"])[1];
const INT_STATUS = { priority: ["Priority", "Several clear gaps, below par"], watch: ["Watch", "Gaps worth working on"], strong: ["Strong", "No clear gaps, above most peers"], steady: ["Steady", "No clear gaps"] };
/* IPL 2027 retention: RR players released ahead of the auction (display only; never feeds a rating) */
const isReleased = (pid) => (D.retention || {})[String(pid)] === RELEASED;
const REL_TAG = `<span class="rel-tag" title="Released by Rajasthan Royals ahead of the IPL 2027 auction">Released</span>`;
const ABBR = { "Lucknow Super Giants": "LSG", "Chennai Super Kings": "CSK", "Mumbai Indians": "MI", "Royal Challengers Bengaluru": "RCB",
  "Kolkata Knight Riders": "KKR", "Sunrisers Hyderabad": "SRH", "Delhi Capitals": "DC", "Punjab Kings": "PBKS", "Gujarat Titans": "GT", "Rajasthan Royals": "RR" };
const tradeIn = (pid) => (D.trades || []).find((x) => x.pid === pid && x.to === "Rajasthan Royals");
const tradeTag = (tr) => `<span class="trade-tag" title="Traded from ${esc(tr.from)} to Rajasthan Royals for IPL 2027">Traded in · ${esc(ABBR[tr.from] || tr.from)}</span>`;
const tradeOut = (pid) => (D.trades || []).find((x) => x.pid === pid && x.from === "Rajasthan Royals");
const tradeOutTag = (tr) => `<span class="trade-tag out" title="Traded from Rajasthan Royals to ${esc(tr.to)} for IPL 2027">Traded out · ${esc(ABBR[tr.to] || tr.to)}</span>`;
function rrTradedOut() { return (D.trades || []).filter((x) => x.from === "Rajasthan Royals"); }
const tradeOutNote = (tail) => { const tr = rrTradedOut(); return tr.length
  ? `<p class="rel-note trade out"><span class="trade-tag out">Traded out</span><span><b>${tr.length} RR player${tr.length > 1 ? "s" : ""} traded away for IPL 2027:</b> ${tr.map((x) => `${esc(x.name)} (to ${esc(ABBR[x.to] || x.to)})`).join(", ")}.${tail ? " " + tail : ""}</span></p>` : ""; };
function rrTradedIn() { return (D.trades || []).filter((x) => x.to === "Rajasthan Royals"); }
const tradeNote = (extra) => { const tr = rrTradedIn(); return tr.length
  ? `<p class="rel-note trade"><span class="trade-tag">Traded in</span><span><b>${tr.length} players traded to RR for IPL 2027:</b> ${tr.map((x) => `${esc(x.name)} (from ${esc(ABBR[x.from] || x.from)}${extra ? extra(x) : ""})`).join(", ")}.</span></p>` : ""; };
function rrReleased() {
  const seen = new Map();
  for (const r of ["bat", "bowl"]) for (const p of D["players_" + r] || []) if (p.ipl_2026_team === "Rajasthan Royals" && isReleased(p.pid)) seen.set(p.pid, p.name);
  return [...seen.values()];
}
const relNote = (names, tail) => names.length
  ? `<p class="rel-note"><span class="rel-tag">Released</span><span><b>${names.length} RR players released for IPL 2027:</b> ${names.map(esc).join(", ")}.${tail ? " " + tail : ""}</span></p>` : "";
function intSquad() {
  const by = new Map();
  for (const role of ["bat", "bowl"]) for (const p of D["players_" + role]) {
    if ((p.ipl_2026_team !== "Rajasthan Royals" && !tradeIn(p.pid)) || p.pn < 30) continue;
    if (!by.has(p.pid)) by.set(p.pid, { pid: p.pid, name: p.name, country: p.country, roles: {} });
    by.get(p.pid).roles[role] = p;
  }
  return [...by.values()].map((x) => {
    const rs = Object.entries(x.roles).sort((a, b) => b[1].pn - a[1].pn).filter(([, p], i) => i === 0 || p.pn >= 50);
    const as = Object.fromEntries(rs.map(([role, p]) => [role, intAssess(p, role)]));
    const main = as[rs[0][0]], sev = Object.values(as).reduce((m, a) => Math.max(m, ...a.gaps.map((g) => g.s), 0), 0);
    const nGaps = main.gaps.length, gapScore = main.gaps.reduce((a, g) => a + g.s, 0), small = rs[0][1].pn < 100;
    // Priority: large combined gaps AND pressure value in the bottom third of the role; small samples are never more than Watch
    let status = gapScore >= 80 && (main.pv ?? 100) <= 35 ? "priority" : nGaps ? "watch" : (main.pv ?? 0) >= 60 ? "strong" : "steady";
    if (small && status === "priority") status = "watch";
    const work = rs.flatMap(([role]) => as[role].work.map((t) => ({ t, role })));
    return { ...x, rs, as, status, sev: gapScore, work, group: rs.length > 1 ? "All-rounder" : rs[0][0] === "bat" ? "Batter" : "Bowler",
      small: rs[0][1].pn < 100 };
  });
}
function intDetail(x) {
  const role = x.as[S.intRole] ? S.intRole : x.rs[0][0], p = x.roles[role], a = x.as[role], bat = role === "bat";
  const ref = intRef(role), elig = p.pn >= 100 && p.balls >= 200, file = (D.photos || {})[x.pid];
  const st = INT_STATUS[x.status];
  const pbar = (label, v, hint) => `<div class="ipct"><div class="ipct-top"><span>${label}</span><b>${v === null ? "–" : v}</b></div>
      <i aria-hidden="true"><b style="width:${v === null ? 0 : v}%"></b></i><small>${hint}</small></div>`;
  const span = Math.max(8, ...a.phases.filter((r) => isNum(r.v)).map((r) => Math.abs(r.v)), ...a.phases.map((r) => Math.abs(r.med || 0))) * 1.1;
  const phase = a.phases.map((r) => {
    if (!isNum(r.v) || r.balls < 30) return `<div class="iph-row muted"><span>${r.name[0].toUpperCase() + r.name.slice(1)}</span><em>Fewer than 30 pressure balls</em></div>`;
    const w = Math.min(50, 50 * Math.abs(r.v) / span), left = r.v >= 0 ? 50 : 50 - w, med = 50 + 50 * (r.med || 0) / span;
    return `<div class="iph-row"><span>${r.name[0].toUpperCase() + r.name.slice(1)}</span>
      <div class="iph-bar" role="img" aria-label="${r.name}: ${f(r.v, 1, true)} per 100 pressure balls, league median ${f(r.med, 1, true)}">
        <i class="${r.v >= (r.med || 0) ? "up" : "down"}" style="left:${left.toFixed(1)}%;width:${w.toFixed(1)}%"></i><u style="left:${med.toFixed(1)}%"></u></div>
      <b>${f(r.v, 1, true)}</b></div>`;
  }).join("");
  const li = (items, empty) => items.length ? `<ul>${items.map((i) => `<li>${i.t}</li>`).join("")}</ul>` : `<p class="iempty">${empty}</p>`;
  return `<div class="idet-head">
      ${file ? `<img src="players/${esc(file)}" alt="" width="96" height="120">` : `<span class="idet-ph" aria-hidden="true">${esc(x.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2))}</span>`}
      <div><p class="istatus ${x.status}"><i aria-hidden="true"></i>${st[0]}<span>· ${st[1]}</span></p>
        <h3>${esc(x.name)}</h3>${isReleased(x.pid) ? `<p class="idet-rel">${REL_TAG} Released by RR ahead of the IPL 2027 auction</p>` : ""}${tradeIn(x.pid) ? `<p class="idet-rel trade">${tradeTag(tradeIn(x.pid))} Joins RR for IPL 2027 from ${esc(tradeIn(x.pid).from)}</p>` : ""}${tradeOut(x.pid) ? `<p class="idet-rel trade out">${tradeOutTag(tradeOut(x.pid))} Leaves RR for ${esc(tradeOut(x.pid).to)} for IPL 2027</p>` : ""}
        <p class="pmeta"><span>${countryHTML(x.country)}</span><span>${x.group}</span><span>${p.pn} pressure balls</span>
          <span>${elig && p.official_rank ? `Rank ${Math.round(p.official_rank)} of ${ref.pool.length}` : "Not ranked"}</span></p></div></div>
    ${x.rs.length > 1 ? `<div class="iseg" role="radiogroup" aria-label="Role">${x.rs.map(([r]) => `<button type="button" role="radio" aria-checked="${r === role}" data-int-role="${r}">${r === "bat" ? "Batting" : "Bowling"}</button>`).join("")}</div>` : ""}
    ${p.pn < 100 ? `<p class="ismall">Small sample: ${p.pn} pressure balls. Treat these notes as an early signal.</p>` : ""}
    <section class="iblock"><h4>Development plan</h4>
      ${a.work.length ? `<ol class="iplan">${a.work.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>` : `<p class="iempty">No clear gap against the league. Keep the current level.</p>`}</section>
    <div class="ipcts">${pbar("Pressure value", a.pv, bat ? "runs added under pressure" : "runs saved under pressure")}${pbar("Consistency", a.pc, "matches above par")}${pbar("Vs own normal", a.pdl, "pressure minus normal level")}</div>
    <section class="iblock"><h4>By phase <small>runs ${bat ? "added" : "saved"} per 100 pressure balls · tick = league median</small></h4>${phase}</section>
    <div class="itwo"><section class="iblock"><h4>Working well</h4>${li(a.strengths, "Nothing stands out against the league yet.")}</section>
      <section class="iblock"><h4>Holding back</h4>${li(a.gaps, "No clear gap against the league.")}</section></div>`;
}
function renderInternal() {
  const el = $("p8"), squad = intSquad();
  if (!squad.length) { el.innerHTML = sec("Squad development review", "No current Rajasthan Royals players in the data."); return; }
  S.intFilter = S.intFilter || "All"; S.intSort = S.intSort || "priority";
  const order = { priority: 0, watch: 1, steady: 2, strong: 3 };
  const list = squad.filter((x) => S.intFilter === "All" || x.group === S.intFilter).sort((a, b) =>
    S.intSort === "name" ? a.name.localeCompare(b.name)
      : S.intSort === "value" ? (b.as[b.rs[0][0]].pv ?? -1) - (a.as[a.rs[0][0]].pv ?? -1)
      : order[a.status] - order[b.status] || b.sev - a.sev);
  if (!list.some((x) => x.pid === S.intSel)) S.intSel = list.length ? list[0].pid : null;
  // squad-wide themes: how many players each development theme applies to
  const themes = {};
  squad.forEach((x) => new Set(x.work.map((w) => intTheme(w.t))).forEach((t) => (themes[t] = (themes[t] || 0) + 1)));
  const topThemes = Object.entries(themes).filter(([t]) => t !== "Other" && t !== "Overall output").sort((a, b) => b[1] - a[1]).slice(0, 5);
  const nPri = squad.filter((x) => x.status === "priority").length, maxT = Math.max(1, ...topThemes.map(([, n]) => n));
  const counts = { All: squad.length, Batter: 0, "All-rounder": 0, Bowler: 0 }; squad.forEach((x) => counts[x.group]++);
  const row = (x) => {
    const file = (D.photos || {})[x.pid], a = x.as[x.rs[0][0]], st = INT_STATUS[x.status], focus = x.work[0];
    return `<button type="button" class="irow${x.pid === S.intSel ? " on" : ""}${isReleased(x.pid) || tradeOut(x.pid) ? " released" : ""}" data-int="${x.pid}" aria-pressed="${x.pid === S.intSel}">
      ${file ? `<img src="players/${esc(file)}" alt="" width="36" height="45" loading="lazy">` : `<span class="irow-ph" aria-hidden="true">${esc(x.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2))}</span>`}
      <span class="irow-main"><b>${esc(x.name)}${isReleased(x.pid) ? " " + REL_TAG : ""}${tradeIn(x.pid) ? " " + tradeTag(tradeIn(x.pid)) : ""}${tradeOut(x.pid) ? " " + tradeOutTag(tradeOut(x.pid)) : ""}</b><small>${x.group}${x.small ? " · small sample" : ""}</small>
        <em>${focus ? esc(focus.t) : "No clear gap: keep the current level"}</em></span>
      <span class="irow-side"><span class="istatus ${x.status}"><i aria-hidden="true"></i>${st[0]}</span>
        <span class="irow-pv" title="Pressure value percentile">${a.pv ?? "–"}<small>pct</small></span></span></button>`;
  };
  el.innerHTML = `<header class="int-head"><p class="kicker"><span class="kno">Internal</span>Rajasthan Royals · 2026 squad</p>
      <h2>Squad development review</h2>
      <p>How each player performs when the game is tight, and where to focus next. Compared with every rated player in the same role, on pressure balls from IPL and top T20Is, 2022-2026.</p></header>
    <section class="int-summary" aria-label="Squad summary">
      <dl class="int-kpis">
        <div><dt>Players reviewed</dt><dd>${squad.length}</dd><small>${counts.Batter} batters · ${counts["All-rounder"]} all-rounders · ${counts.Bowler} bowlers</small></div>
        <div class="hi"><dt>Priority players</dt><dd>${nPri}</dd><small>several clear gaps, below par</small></div>
        <div><dt>Most common focus</dt><dd class="txt">${topThemes.length ? esc(topThemes[0][0]) : "–"}</dd><small>${topThemes.length ? `${topThemes[0][1]} players` : ""}</small></div>
      </dl>
      <div class="int-themes"><h4>Squad focus areas</h4>
        ${topThemes.map(([t, n]) => `<div class="ith"><span>${esc(t)}</span><i aria-hidden="true"><b style="width:${(100 * n / maxT).toFixed(0)}%"></b></i><em>${n}</em></div>`).join("")}</div>
    </section>
    ${relNote(rrReleased(), "Their reviews stay below for reference.")}${tradeOutNote("Kept below for reference.")}${tradeNote()}
    <div class="int-tools">
      <div class="int-filter" role="radiogroup" aria-label="Show">${["All", "Batter", "All-rounder", "Bowler"].map((g) =>
        `<button type="button" role="radio" aria-checked="${S.intFilter === g}" data-int-filter="${g}">${g === "All" ? "All players" : g + "s"} <span>${counts[g]}</span></button>`).join("")}</div>
      ${select("int_sort", [["priority", "Sort: priority first"], ["value", "Sort: pressure value"], ["name", "Sort: name"]], S.intSort, "Sort players")}
    </div>
    <div class="int-grid">
      <div class="int-list" aria-label="Squad">${list.map(row).join("")}</div>
      <aside class="int-detail" id="int_detail" aria-live="polite">${S.intSel ? intDetail(squad.find((x) => x.pid === S.intSel)) : ""}</aside>
    </div>
    <p class="note int-foot">Percentiles compare the player with every rated player in the same role who has 100+ pressure balls (100 = best). <b>Priority</b>: several clear gaps in the main role and pressure value in the bottom third. <b>Watch</b>: gaps worth working on, or a small sample. <b>Strong</b>: no clear gap and above most peers. <b>Steady</b>: no clear gap. Team-level gaps are in RR Squad Lens.</p>`;
  const pick = (pid) => {
    S.intSel = pid; S.intRole = null;
    el.querySelectorAll(".irow").forEach((r) => { const on = Number(r.dataset.int) === pid; r.classList.toggle("on", on); r.setAttribute("aria-pressed", String(on)); });
    drawDetail();
    if (window.matchMedia("(max-width: 1100px)").matches) $("int_detail").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const drawDetail = () => {
    const d = $("int_detail"); d.innerHTML = intDetail(squad.find((x) => x.pid === S.intSel)); fadeIn(d);
    d.querySelectorAll("[data-int-role]").forEach((b) => b.addEventListener("click", () => { S.intRole = b.dataset.intRole; drawDetail(); }));
  };
  el.querySelectorAll(".irow").forEach((r) => r.addEventListener("click", () => pick(Number(r.dataset.int))));
  el.querySelectorAll("[data-int-filter]").forEach((b) => b.addEventListener("click", () => { S.intFilter = b.dataset.intFilter; renderTab(); }));
  $("int_sort").addEventListener("change", (e) => { S.intSort = e.target.value; renderTab(); });
  $("int_detail").querySelectorAll("[data-int-role]").forEach((b) => b.addEventListener("click", () => { S.intRole = b.dataset.intRole; drawDetail(); }));
}

/* ------------------------------------------------------------------ theme */
const theme = () => (document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
function syncTheme() {     // chart colours follow the CSS tokens of the active theme
  const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
  Object.assign(C, { PINK: v("--pink"), PINK_DEEP: v("--pink-deep"), PINK_SOFT: v("--pink-soft"), PINK_LINE: v("--pink-line"), INK: v("--ink"),
    MUTED: v("--muted"), LINE: v("--line"), GRID: v("--grid"), FADED: v("--faded"), INK_SOFT: v("--ink-soft"), CARD: v("--card"), MARK: v("--mark") || "#8FB0F3", BLUE: v("--blue") || "#2563EB", BLUE_INK: v("--blue-ink") || "#1D4ED8" });
  const dark = theme() === "dark";
  PINK_SCALE[0][1] = C.CARD; PINK_SCALE[1][1] = C.PINK_SOFT; PINK_SCALE[2][1] = dark ? "#A3336F" : "#F49AC8";
  PINK_SCALE[3][1] = C.PINK; PINK_SCALE[4][1] = dark ? "#FFC2E0" : "#7A0043";
  const sw = $("theme"); if (sw) { sw.setAttribute("aria-checked", String(dark)); $("theme_lbl").textContent = dark ? "Dark mode" : "Light mode"; }
}
function setTheme(t) {
  if (document.startViewTransition && MO() && !MO().reduced() && !setTheme.busy) {
    setTheme.busy = true;
    const vt = document.startViewTransition(() => applyTheme(t));
    vt.finished.finally(() => { setTheme.busy = false; });
    return;
  }
  applyTheme(t);
}
function applyTheme(t) {
  const root = document.documentElement;
  root.classList.add("no-tx");                 // switch instantly: no colour transitions smearing across the page
  root.setAttribute("data-theme", t);
  try { localStorage.setItem("hb_theme", t); } catch (e) { /* storage blocked: theme still applies for this visit */ }
  syncTheme(); renderTab();
  void root.offsetWidth; requestAnimationFrame(() => root.classList.remove("no-tx"));
}

/* ------------------------------------------------------------------ export: PDF (print view) and Excel (both rankings) */
function exportPDF() {
  const TABS = ["Rankings", "Player profile", "How sure are we?", "Pressure vs normal", "Where pressure lives", "RR squad lens", "RR auction board", "Method & tests", "RR internal: squad development"];
  const prof = S.tab === 3, x = prof ? R.pool.find((p) => p.pid === S.profile) : null;
  const date = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  const head = document.createElement("header"); head.className = "print-head";
  head.innerHTML = `<div class="ph-band"><img src="rr_logo.png" alt=""><div><b>Halla <span>BOL</span></b><small>Pressure ratings for Rajasthan Royals · SupeRR Selector S2</small></div>
      <div class="ph-date">${esc(date)}</div></div>
    <div class="ph-title"><p>${prof ? "Player pressure report" : esc(TABS[S.tab] || "Report")} · ${esc(S.role)}</p>
      <h1>${prof && x ? esc(x.name) : `Pressure ratings: ${esc(S.role.toLowerCase())}`}</h1>
      <p class="ph-meta">${prof && x ? `${esc(x.country)} · ${esc(x.ipl_2026_team !== "None" ? x.ipl_2026_team : "No IPL 2026 squad")} · rank ${x.rank} of ${R.pool.length} · ` : ""}${R.official ? "Submitted settings" : "Custom settings (differ from the submitted report)"} · IPL & top T20Is, 2022-2026</p></div>`;
  const foot = document.createElement("footer"); foot.className = "print-foot";
  foot.innerHTML = `<b>How to read this report.</b> A pressure ball is one of the 25% of balls whose result could swing the match most, measured from a win-probability model. Values are runs above (batters) or saved against (bowlers) an average player in the same match situation, per 100 balls, adjusted for opposition and sample size. The rating blends pressure value (60%), pressure vs usual level (15%) and consistency (25%).
    <br><span>Data: SupeRR Selector data pack (rated matches); IPL career figures from Cricsheet (CC BY). Generated by Halla BOL on ${esc(date)}.</span>`;
  const wrap = document.querySelector(".main .wrap"); wrap.prepend(head); wrap.append(foot);
  document.body.classList.add("printing"); if (prof) document.body.classList.add("print-profile");
  const charts = window.Plotly ? [...document.querySelectorAll(".panel:not([hidden]) .js-plotly-plot")] : [];
  charts.forEach((c) => { c.dataset.h = c.layout.height; const w = Math.min(680, c.getBoundingClientRect().width || 680);
    Plotly.relayout(c, { width: w, height: Math.min(+c.layout.height || 320, 250) }); });
  document.querySelectorAll(".main details").forEach((d) => { if (!d.open) { d.dataset.printOpened = "1"; d.open = true; } });
  const restore = () => { document.querySelectorAll('[data-print-opened="1"]').forEach((d) => { d.open = false; delete d.dataset.printOpened; });
    head.remove(); foot.remove(); document.body.classList.remove("printing", "print-profile"); window.removeEventListener("afterprint", restore);
    charts.forEach((c) => Plotly.relayout(c, { width: null, height: +c.dataset.h || null, autosize: true })); };
  window.addEventListener("afterprint", restore);
  const t = document.title; document.title = prof && x ? `Halla BOL - ${x.name} - pressure report` : `Halla BOL - ${S.role} - ${date}`;
  setTimeout(() => { window.print(); document.title = t; }, 60);   // let the cover band render before the dialog opens
}
let XLSX_P = null;
const loadXLSX = () => XLSX_P || (XLSX_P = new Promise((ok, bad) => {
  const sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
  sc.onload = () => ok(window.XLSX); sc.onerror = () => { XLSX_P = null; bad(new Error("load")); }; document.head.appendChild(sc);
}));
async function exportExcel() {
  const btn = $("exp_btn"), lab = $("exp_label"); btn.disabled = true; lab.textContent = "Preparing…";
  try {
    const X = await loadXLSX(), wb = X.utils.book_new(), keep = S.role;
    for (const role of ["Batters", "Bowlers"]) {
      S.role = role; const r = compute(), prevR = R; R = r;
      const cols = colsFor(), rows = r.view.map((p) => Object.fromEntries(cols.map((c) => [c.label, p[c.key] ?? ""])));
      const ws = X.utils.json_to_sheet(rows, { header: cols.map((c) => c.label) });
      ws["!cols"] = cols.map((c) => ({ wch: Math.max(8, Math.min(28, c.label.length + 2)) }));
      X.utils.book_append_sheet(wb, ws, role); R = prevR;
    }
    S.role = keep; R = compute();
    const off = D.meta.official, info = [["Halla BOL pressure ratings", ""], ["Exported", new Date().toLocaleString("en-IN")],
      ["Settings", R.official ? "Submitted settings" : "Custom settings (differ from the report)"],
      ["Weights (pressure / vs normal / consistency)", `${S.w_p} / ${S.w_d} / ${S.w_c}`], ["Minimum pressure balls", S.min_p], ["Minimum total balls", S.min_b],
      ["Seasons", S.seasons], ["Competition", S.competition], ["Submitted weights", `${off.W_PRESSURE * 100} / ${off.W_DELTA * 100} / ${off.W_CONSISTENCY * 100}`],
      ["Pressure ball", `Top ${Math.round(D.meta.pressure_q * 100)}% of balls by leverage`]];
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(info), "About");
    X.writeFile(wb, `halla_bol_pressure_ratings_${new Date().toISOString().slice(0, 10)}.xlsx`);
  } catch (e) {
    alert("Couldn't create the Excel file. Check your connection and try again; the CSV download in Rankings works offline.");
  } finally { btn.disabled = false; lab.textContent = "Export"; }
}

async function exportPlayerExcel(x, role) {
  const btn = $("pdl_xlsx"), lab = btn.querySelector("span"); btn.disabled = true; lab.textContent = "Preparing…";
  try {
    const X = await loadXLSX(), wb = X.utils.book_new(), bat = role === "bat", rate = bat ? "Strike rate" : "Economy", r2 = (v, d = 2) => (isNum(v) ? +v.toFixed(d) : "");
    const summary = [["Player", x.name], ["Country", x.country], ["IPL 2026 team", x.ipl_2026_team], ["Role", bat ? (x.bat_role || "Batter") : "Bowler"],
      ["Style", x.style || ""], ["Rank", `${x.rank} of ${R.pool.length}`], ["Pressure rating", r2(x.score)], ["Submitted rank", x.official_rank ?? ""],
      ["Pressure balls", x.pn], [bat ? "Dismissals under pressure" : "Wickets under pressure", x.pw],
      [`${rate} under pressure`, r2(x.pressure_rate)], [`${rate} normally`, r2(x.normal_rate)],
      ["Pressure value (runs per 100 balls vs par)", r2(x.p_rv100, 1)], ["Normal value (runs per 100 balls vs par)", r2(x.n_rv100, 1)],
      ["Pressure vs normal", r2(x.delta, 1)], ["Consistency (share of pressure matches above par)", r2(x.consistency)],
      ["Win probability added per 100 pressure balls", r2(x.pressure_wpa100)], ["Top-10 share (1,000 resamples)", r2(x.top10_share)],
      ["Rating range (90%)", x.score_lo !== null ? `${r2(x.score_lo)} to ${r2(x.score_hi)}` : ""], ["Best phase", x.best_phase],
      ["Rated seasons", `${x.first_season}-${x.last_season}`], ["Rated matches", x.matches], ["Share of balls in the IPL", r2(x.ipl_share)],
      [], ["Settings", R.official ? "Submitted settings" : "Custom settings"], ["Exported", new Date().toLocaleString("en-IN")]];
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(summary), "Summary");
    const ph = profileOf(role, x.pid).phase, rt = (r, b) => (b ? +(bat ? 100 * r / b : 6 * r / b).toFixed(2) : "");
    const phases = [["Phase", "Pressure balls", `${rate} (pressure)`, "Dot % (pressure)", bat ? "Dismissals" : "Wickets", "Normal balls", `${rate} (normal)`]]
      .concat([["PP", "Powerplay"], ["MID", "Middle overs"], ["DEATH", "Death overs"]].map(([k, n]) => { const p = ph[k] || {};
        return [n, p.p_balls || 0, rt(p.p_runs, p.p_balls), p.p_balls ? +(100 * p.p_dots / p.p_balls).toFixed(1) : "", p.p_outs || 0, p.n_balls || 0, rt(p.n_runs, p.n_balls)]; }));
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(phases), "By phase");
    const ss = D["seasons_" + role].filter((r) => r.pid === x.pid).sort((a, b) => a.season - b.season);
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(ss.map((r) => ({ Season: r.season, "Pressure balls": r.pn,
      "Pressure value per 100": r2(r.pressure_value, 1), "Normal value per 100": r2(r.normal_value, 1) }))), "Rated seasons");
    const c = IPL && IPL[String(x.pid)];
    if (c && c.by_season) X.utils.book_append_sheet(wb, X.utils.json_to_sheet(c.by_season.map((r) => { const t = bat ? r.batting : r.bowling;
      return Object.assign({ Season: r.season, Teams: (r.teams || []).join(", "), Matches: r.matches },
        bat ? { Runs: t ? t.runs : "", Balls: t ? t.balls : "", "Strike rate": t ? t.strike_rate : "", Fours: t ? t.fours : "", Sixes: t ? t.sixes : "" }
            : { Overs: t ? t.overs : "", Wickets: t ? t.wickets : "", Economy: t ? t.economy : "", Average: t ? t.average : "" }); })), "IPL seasons (Cricsheet)");
    X.writeFile(wb, `halla_bol_${x.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}.xlsx`);
  } catch (e) {
    alert("Couldn't create the Excel file. Check your connection and try again.");
  } finally { btn.disabled = false; lab.textContent = "Download Excel"; }
}

/* ------------------------------------------------------------------ boot */
async function boot() {
  const t0 = performance.now();
  try {
    D = await (await fetch("data/dashboard.json")).json();
  } catch (e) {
    $("loader").querySelector(".loader-sub").textContent = "Couldn't load the data. Refresh the page to try again.";
    return;
  }
  initState(); syncTheme(); bindStatic(); update();
  $("theme").addEventListener("click", () => setTheme(theme() === "dark" ? "light" : "dark"));
  // Export menu: PDF / Excel (keyboard: Enter/Space opens, arrows move, Escape closes)
  const eb = $("exp_btn"), em = $("exp_menu"), items = () => [...em.querySelectorAll('[role="menuitem"]')];
  const openMenu = (o, focusFirst) => { em.hidden = !o; eb.setAttribute("aria-expanded", String(o)); if (o && focusFirst) items()[0].focus(); };
  eb.addEventListener("click", (e) => { e.stopPropagation(); openMenu(em.hidden, e.detail === 0); });
  eb.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); openMenu(true, true); } });
  em.addEventListener("keydown", (e) => {
    const it = items(), i = it.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); it[(i + (e.key === "ArrowDown" ? 1 : it.length - 1)) % it.length].focus(); }
    else if (e.key === "Escape") { openMenu(false); eb.focus(); }
    else if (e.key === "Tab") openMenu(false);
  });
  document.addEventListener("click", (e) => { if (!em.hidden && !e.target.closest("#exp")) openMenu(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !em.hidden) { openMenu(false); eb.focus(); } });
  $("exp_pdf").addEventListener("click", () => { openMenu(false); exportPDF(); });
  $("exp_xlsx").addEventListener("click", () => { openMenu(false); exportExcel(); });
  $("internal_btn").addEventListener("click", () => {
    if (S.tab === 8) return;
    S.tab = 8; renderTab(true);
    const p = $("p8"); window.scrollTo({ top: Math.max(0, p.getBoundingClientRect().top + window.scrollY - 16) });
  });
  const wait = Math.max(0, 700 - (performance.now() - t0));      // loader shows for about a second, never longer than needed
  setTimeout(() => { $("loader").classList.add("out"); MO()?.intro(); setTimeout(() => $("loader").remove(), 320); }, wait);
}
if (typeof window !== "undefined") window.addEventListener("DOMContentLoaded", boot);
if (typeof module !== "undefined") module.exports = { zscore, tiebreak, rerate, seqRatio, compute,
  init: (d) => { D = d; initState(); return S; } };

/* Halla BOL web dashboard: a static port of app.py. Same rating maths, filters and views; runs fully in the browser.
   Data: data/dashboard.json (built by deploy/make_web.py). Charts: Plotly.js. Chat: chat.js (rule-based assistant). */
"use strict";

const C = { PINK: "#E5007D", PINK_DEEP: "#C90068", PINK_SOFT: "#FCEAF3", PINK_LINE: "#F5C7DF", INK: "#25222B", MUTED: "#77717D",
  LINE: "#EBE5EB", GRID: "#F2EDF2", FADED: "#D5CCD7", INK_SOFT: "#3B3442", CARD: "#FFFFFF" };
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

/* ------------------------------------------------------------------ formatting (matches Python format specs) */
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function f(v, d = 2, plus = false) {
  if (v === null || v === undefined || Number.isNaN(v)) return "n/a";
  const s = Number(v).toFixed(d);
  return plus && Number(v) >= 0 ? "+" + s : s;
}
const pct = (v) => (v === null || v === undefined) ? "n/a" : Math.round(v * 100) + "%";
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
  const keys = ["pn", "pv", "nn", "nv", "pr", "nr", "pw", "pwpa", "ipl_n", "pq", "pwin"];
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
    q.pressure_rate = k * a.pr / a.pn; q.normal_rate = k * a.nr / a.nn;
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
    ptype: "All", hand: "All", pace: "All", phase: "All", ret: "All", search: "", countries: new Set(), styles: new Set(),
    tab: 0, profile: null, testStatus: null, gridInn: 2, gridMetric: "leverage" };
}
const roleKey = () => (S.role === "Batters" ? "bat" : "bowl");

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
function kpis(items) {
  return `<div class="kpis" style="--n:${items.length}">` + items.map((k) => `<div class="kpi"><div class="kpi-label">${esc(k.label)}` +
    (k.help ? `<span class="q" title="${esc(k.help)}">?</span>` : "") + `</div><div class="kpi-value">${esc(k.value)}` +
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
    return `<td${cls ? ` class="${cls}"` : ""}>${esc(c.fmt ? c.fmt(v, r) : (v ?? ""))}</td>`;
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
  if (host.dataset.open === "1") setOpen(true);
  btn.addEventListener("click", (e) => { e.stopPropagation(); const o = body.hidden; setOpen(o); host.dataset.open = o ? "1" : ""; });
  body.addEventListener("click", (e) => e.stopPropagation());
  body.querySelectorAll("input").forEach((cb) => cb.addEventListener("change", () => {
    cb.checked ? chosen.add(cb.value) : chosen.delete(cb.value); onChange();
  }));
  body.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.a === "all") items.forEach((i) => chosen.add(i)); else chosen.clear();
    onChange();
  }));
}
if (typeof document !== "undefined") document.addEventListener("click", () => document.querySelectorAll(".pop").forEach((p) => {
  p.dataset.open = ""; const b = p.querySelector(".pop-body"); if (b) { b.hidden = true; p.querySelector(".dd-btn").setAttribute("aria-expanded", "false"); }
}));

/* ------------------------------------------------------------------ charts */
function layout(height, legend = true, extra = {}) {
  const axis = { showgrid: true, gridcolor: C.GRID, zeroline: false, linecolor: C.LINE, ticks: "", automargin: true,
    tickfont: { color: C.MUTED, size: 11 }, title: { font: { color: C.MUTED, size: 12 } } };
  return Object.assign({
    height, font: { family: FONT, size: 12, color: C.INK }, paper_bgcolor: C.CARD, plot_bgcolor: C.CARD,
    margin: { l: 6, r: 18, t: 14, b: 8 }, showlegend: legend, barcornerradius: 3,
    hoverlabel: { bgcolor: C.CARD, bordercolor: C.PINK_LINE, align: "left", font: { family: FONT, size: 12.5, color: C.INK } },
    legend: { orientation: "h", yanchor: "bottom", y: 1.0, xanchor: "right", x: 1, font: { size: 11.5, color: C.MUTED }, bgcolor: "rgba(0,0,0,0)" },
    xaxis: JSON.parse(JSON.stringify(axis)), yaxis: JSON.parse(JSON.stringify(axis)),
  }, extra);
}
function plot(id, traces, lay) { const el = $(id); if (el && window.Plotly) Plotly.react(el, traces, lay, PLOT_CFG); }

function rankingChart(id, rows, rateLabel, rateFmt) {
  const n = rows.length, names = rows.map((r) => r.name);
  const nameW = Math.round(Math.max(...names.map((s) => s.length)) * 7.6) + 12, rankW = 52, left = rankW + nameW + 10;
  const ys = rows.map((r) => "r" + r.rank);
  const cd = rows.map((r) => [r.name, r.country, r.ipl_2026_team, r.pn, r.p_rv100, r.consistency, r.pressure_rate, r.matches, r.overall_rank]);
  const hover = "<b>%{customdata[0]}</b><br>%{customdata[1]} · %{customdata[2]}<br>Pressure rating <b>%{x:.2f}</b><br>Matches %{customdata[7]}<br>" +
    "Pressure balls %{customdata[3]}<br>Overall rank #%{customdata[8]}<br>Pressure value %{customdata[4]:+.1f} per 100 balls<br>" +
    `Consistency %{customdata[5]:.2f}<br>${rateLabel} %{customdata[6]:${rateFmt}}<extra></extra>`;
  const lay = layout(Math.max(150, 36 * n + 80), false, { bargap: 0.38, margin: { l: left, r: 44, t: 8, b: 6 } });
  lay.yaxis = Object.assign(lay.yaxis, { categoryorder: "array", categoryarray: [...ys].reverse(), showgrid: false, linecolor: "rgba(0,0,0,0)", showticklabels: false, automargin: false });
  lay.xaxis = Object.assign(lay.xaxis, { title: { text: "Pressure rating", font: { color: C.MUTED, size: 12 } }, rangemode: "tozero", tickformat: ".1f" });
  lay.annotations = [];
  rows.forEach((r, i) => {
    const y = ys[i];
    lay.annotations.push({ xref: "paper", x: 0, xshift: -left - 2, xanchor: "left", yref: "y", y, showarrow: false, text: MEDAL[r.rank] || "", font: { size: 20, family: FONT } });
    lay.annotations.push({ xref: "paper", x: 0, xshift: -left + 22, xanchor: "left", yref: "y", y, showarrow: false, text: `<span style="color:${C.MUTED}">${r.rank}</span>`, font: { size: 13, family: FONT } });
    lay.annotations.push({ xref: "paper", x: 0, xshift: -left + rankW, xanchor: "left", yref: "y", y, showarrow: false,
      text: r.rank === 1 ? `<b>${esc(r.name)}</b>` : esc(r.name), font: { size: 13, color: C.INK, family: FONT } });
  });
  plot(id, [{ type: "bar", orientation: "h", x: rows.map((r) => r.score), y: ys, customdata: cd, hovertemplate: hover,
    marker: { color: rows.map((r) => (r.rank === 1 ? C.PINK_DEEP : C.PINK)) }, text: rows.map((r) => f(r.score)), textposition: "outside",
    cliponaxis: false, textfont: { color: C.INK, size: 12 } }], lay);
}

/* ------------------------------------------------------------------ render */
function renderSidebar() {
  document.querySelectorAll(".seg button").forEach((b) => { const on = b.dataset.role === S.role; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  for (const k of ["w_p", "w_d", "w_c", "min_p", "min_b", "min_ipl", "top_n"]) { $(k).value = S[k]; }
  $("min_p").min = D.meta.pool_min_pressure_balls;
  $("w_p_v").textContent = S.w_p; $("w_d_v").textContent = S.w_d; $("w_c_v").textContent = S.w_c;
  $("min_p_v").textContent = S.min_p; $("min_b_v").textContent = S.min_b; $("min_ipl_v").textContent = S.min_ipl + "%"; $("top_n_v").textContent = S.top_n;
  $("since").value = S.since; $("seasons").value = S.seasons; $("competition").value = S.competition;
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
  $("head").innerHTML = `<div><div class="crumb"><img src="rr_logo.png" alt="Rajasthan Royals logo"><span>Halla <span class="bol">BOL</span></span><span class="sep">|</span><span class="rr">Rajasthan Royals</span></div>
    <div class="title">Pressure Ratings <span>· ${esc(S.role)}</span></div><p class="sub">See how ${S.role.toLowerCase()} perform when the game gets tight. <em>${esc(ctxComp)} · ${esc(years)}</em></p></div>${status}`;
  const q = D.meta.pressure_q;
  $("kpis").outerHTML = kpis([
    { label: "Eligible players", value: R.pool.length, sub: `${S.min_p}+ pressure balls · since ${S.since}` },
    { label: "Players shown", value: R.view.length, sub: R.filtered ? "after your filters" : "no filters on" },
    { label: "Same as submitted top 10", value: R.overlap, unit: "/ 10", sub: R.overlap === 10 ? "matches the report" : "differs from the report",
      help: "How many players in the current top 10 are also in the submitted top 10" },
    { label: "Pressure balls", value: `Top ${pct(q)}`, sub: "biggest swings in win chance",
      help: `A pressure ball is one where the result could swing the most: the top ${pct(q)} of all balls (leverage ${f(D.meta.threshold)} or more)` },
  ]).replace('<div class="kpis"', '<section class="kpis" id="kpis" aria-label="Key numbers"').replace(/<\/div>$/, "</section>");
}

const rateInfo = () => (R.role === "bat" ? ["Strike rate", ".1f", 1] : ["Economy", ".2f", 2]);
function colsFor() {
  const [RATE, , dp] = rateInfo(), bat = R.role === "bat";
  const cols = [
    { key: "rank", label: "Rank", num: true },
    ...(R.filtered ? [{ key: "rank_in_view", label: "Filtered rank", num: true }] : []),
    { key: "name", label: "Player" }, { key: "country", label: "Country" }, { key: "ipl_2026_team", label: "IPL 2026 team" },
    { key: "retention_status", label: "IPL 2027 retention" }, { key: "style", label: bat ? "Hand" : "Style" }, { key: "best_phase", label: "Best phase" },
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
const shown = (rows) => rows.map((r) => ({ ...r, overall_rank: r.rank, rank: R.filtered ? r.rank_in_view : r.rank }));

function controlsHTML() {
  const bat = R.role === "bat";
  return `<div class="controls">
    ${select("c_view", [["Chart", "Chart view"], ["Leaderboard", "Leaderboard view"]], S.view, "View")}
    ${select("c_ptype", [["All", "All players"], ["Indian", "Indian players"], ["Overseas", "Overseas players"]], S.ptype, "Player Type")}
    ${bat ? select("c_hand", [["All", "Both hands"], ["Left-handed", "Left-handed"], ["Right-handed", "Right-handed"]], S.hand, "Batting Hand")
          : select("c_pace", [["All", "Pace and spin"], ["Pace", "Pace"], ["Spin", "Spin"]], S.pace, "Pace or Spin")}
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
  el.innerHTML = sec(`Top ${n} ${n !== 1 ? label : label.slice(0, -1)}`, "Player rankings based on the selected weights and filters.") +
    (R.fuzzy ? `<p class="note">${esc(R.fuzzy)}</p>` : "") + controlsHTML() +
    (S.view === "Chart" ? `<div class="card"><div class="chart" id="rank_chart"></div></div>` : leaderboardHTML(top)) +
    sec("Full table", "Every eligible player in your current view. Select a column header to sort.", true) +
    table("t_main", R.view, colsFor(), { height: 560 }) +
    `<div class="foot"><p class="note"><b>Rank</b> is the position among all eligible players; <b>Filtered rank</b> is the position inside your filters. Values are adjusted for match situation and opposition and shrunk for small samples. Raw strike rate and economy are shown for reference.</p>
     <button type="button" class="btn" id="dl">⤓ Download table (CSV)</button></div>`;
  bindControls();
  if (S.view === "Chart") rankingChart("rank_chart", top, `${RATE} under pressure`, fmt);
  bindTables(el, renderRankings);
  $("dl").addEventListener("click", () => downloadCSV(role));
}
function leaderboardHTML(rows) {
  const top = Math.max(...rows.map((r) => r.score));
  const body = rows.map((r) => {
    const k = r.rank, team = r.ipl_2026_team !== "None" ? r.ipl_2026_team : "No IPL 2026 squad";
    const w = top > 0 ? Math.max(4, 90 * r.score / top) : 4;
    return `<tr class="${k === 1 ? "first" : ""}"><td>${k <= 3 ? `<span class="medal" title="Rank ${k}">${MEDAL[k]}</span>` : `<span class="rank">${k}</span>`}</td>
      <td class="pl"><b>${esc(r.name)}</b><small>${esc(r.country)}${r.overall_rank !== k ? ` · overall #${r.overall_rank}` : ""}</small></td><td>${esc(team)}</td>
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

function renderScatter() {
  const el = $("p2");
  if (!R.view.length) { el.innerHTML = sec("No players match", "Loosen a filter or lower the eligibility limits in the sidebar."); return; }
  el.innerHTML = `<div class="two"><div>${sec("Pressure vs normal level", "Players above the dashed line do better under pressure than in normal situations.")}<div class="card"><div id="sc1"></div></div></div>
    <div>${sec("Reliability vs impact", "Top right: players who add the most runs and do it most often.")}<div class="card"><div id="sc2"></div></div></div></div>
    <p class="note">Dot size shows the number of pressure balls. Dotted lines mark the median player.</p>`;
  const topName = `Top ${S.top_n}`, maxPn = Math.max(...R.view.map((v) => v.pn));
  const groups = [[topName, C.PINK, (v) => v.rank <= S.top_n], ["Others", C.FADED, (v) => v.rank > S.top_n]];
  const mk = (xk, xl, yl) => groups.map(([name, color, fn]) => {
    const g = R.view.filter(fn);
    return { type: "scatter", mode: "markers", name, x: g.map((v) => v[xk]), y: g.map((v) => v.p_rv100), text: g.map((v) => v.name),
      customdata: g.map((v) => [v.country, v.pn]),
      marker: { color, size: g.map((v) => v.pn), sizemode: "area", sizeref: 2 * maxPn / (22 ** 2), sizemin: 0, line: { width: 0 } },
      hovertemplate: `<b>%{text}</b><br>${xl}=%{x}<br>${yl}=%{y}<br>Country=%{customdata[0]}<br>Pressure balls=%{customdata[1]}<extra></extra>` };
  });
  const v = R.view, lo = Math.min(...v.map((r) => r.n_rv100), ...v.map((r) => r.p_rv100)) - 2, hi = Math.max(...v.map((r) => r.n_rv100), ...v.map((r) => r.p_rv100)) + 2;
  const l1 = layout(470); l1.xaxis.title.text = "Normal situations · value per 100 balls"; l1.yaxis.title.text = "Pressure · value per 100 balls";
  plot("sc1", [...mk("n_rv100", "Normal situations · value per 100 balls", "Pressure · value per 100 balls"),
    { type: "scatter", mode: "lines", x: [lo, hi], y: [lo, hi], name: "Same as normal", hoverinfo: "skip", line: { dash: "dash", color: C.INK_SOFT, width: 1 } }], l1);
  const l2 = layout(470); l2.xaxis.title.text = "Reliability · share of pressure matches beating the average"; l2.yaxis.title.text = "Impact · pressure value per 100 balls";
  const mc = median(R.pool.map((p) => p.consistency)), mp = median(R.pool.map((p) => p.p_rv100));
  l2.shapes = [{ type: "line", xref: "x", x0: mc, x1: mc, yref: "paper", y0: 0, y1: 1, line: { dash: "dot", color: C.FADED } },
    { type: "line", yref: "y", y0: mp, y1: mp, xref: "paper", x0: 0, x1: 1, line: { dash: "dot", color: C.FADED } }];
  l2.annotations = [[1, 1, "Reliable match-winners", "right", "top"], [0, 1, "High impact, volatile", "left", "top"], [1, 0, "Steady, lower impact", "right", "bottom"],
    [0, 0, "Struggles under pressure", "left", "bottom"]].map(([x, y, t, xa, ya]) => ({ xref: "paper", yref: "paper", x, y, text: t, showarrow: false, xanchor: xa, yanchor: ya,
    font: { size: 11, color: t.startsWith("Reliable") ? C.PINK_DEEP : C.MUTED } }));
  plot("sc2", mk("consistency", "Reliability · share of pressure matches beating the average", "Impact · pressure value per 100 balls"), l2);
}

function renderProfile() {
  const el = $("p3"), role = R.role, src = R.view.length ? R.view : R.pool;
  if (!src.length) { el.innerHTML = sec("No eligible players", "Lower the eligibility limits in the sidebar to see players."); return; }
  const names = [...src].sort((a, b) => a.rank - b.rank);
  if (!names.some((p) => p.pid === S.profile)) S.profile = names[0].pid;
  const x = R.pool.find((p) => p.pid === S.profile);
  const [RATE, , dp] = rateInfo();
  const chips = [`#${x.rank}`, x.country, x.ipl_2026_team !== "None" ? x.ipl_2026_team : "No IPL 2026 squad", x.style,
    x.best_phase !== "Mixed" ? `Best in the ${x.best_phase.toLowerCase()}` : "No single best phase"].filter(Boolean);
  el.innerHTML = select("pick", names.map((p) => [p.pid, `${p.rank}. ${p.name}`]), S.profile, "Player") +
    `<div class="chips"><h2>${esc(x.name)}</h2>${chips.map((c, i) => `<span class="chip${i === 0 ? " pink" : ""}">${esc(c)}</span>`).join("")}</div>
    <p class="note meta">Seasons ${x.first_season}-${x.last_season} · ${x.matches} rated matches · ${pct(x.ipl_share)} of balls in the IPL</p>` +
    kpis([
      { label: "Rating", value: f(x.score), sub: x.official_rank !== null ? `submitted rank #${Math.round(x.official_rank)}` : "not in the submitted pool" },
      { label: "Pressure balls", value: x.pn, sub: `${x.pw} ${role === "bat" ? "dismissals" : "wickets"}` },
      { label: `${RATE} · pressure / normal`, value: `${f(x.pressure_rate, dp)} / ${f(x.normal_rate, dp)}`, sub: "raw, not adjusted" },
      { label: "Pressure value", value: f(x.p_rv100, 1, true), sub: `usual ${f(x.n_rv100, 1, true)} per 100 balls`, help: "Runs added per 100 pressure balls compared with others in the same situation" },
      { label: "Top-10 share", value: x.top10_share === null ? "n/a" : pct(x.top10_share), sub: "of 1,000 resamples", help: "How often the player made the top 10 when matches were resampled" },
    ]) +
    `<div class="two"><div>${sec("Pressure value by phase", "Runs added per 100 pressure balls. Labels show how many balls each value is based on.")}<div class="card"><div id="ph"></div></div></div>
     <div>${sec("Season by season", "Pressure and normal value per 100 balls.")}<div class="card"><div id="ss"></div></div></div></div>` +
    (x.score_lo !== null ? `<p class="note">Submitted rating ${f(x.official_score)}. In 90% of resampled versions of the data, it falls between ${f(x.score_lo)} and ${f(x.score_hi)}.</p>` : "");
  $("pick").addEventListener("change", (e) => { S.profile = Number(e.target.value); renderProfile(); });
  const vals = [x.pp_value, x.mid_value, x.death_value], balls = [x.pp_balls, x.mid_balls, x.death_balls].map((b) => Math.round(b || 0));
  const l1 = layout(340, false); l1.shapes = [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: 0, y1: 0, line: { color: C.LINE } }];
  plot("ph", [{ type: "bar", x: ["Powerplay", "Middle overs", "Death overs"], y: vals, marker: { color: vals.map((v) => ((v || 0) >= 0 ? C.PINK : C.FADED)) },
    text: balls.map((b) => `${b} balls`), textposition: "outside", cliponaxis: false, hovertemplate: "%{x}: %{y:+.1f} per 100 balls<extra></extra>" }], l1);
  const s = D["seasons_" + role].filter((r) => r.pid === x.pid).sort((a, b) => a.season - b.season);
  const l2 = layout(340); l2.xaxis.dtick = 1; l2.shapes = [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: 0, y1: 0, line: { color: C.LINE } }];
  plot("ss", [
    { type: "scatter", mode: "lines+markers", name: "Pressure", x: s.map((r) => r.season), y: s.map((r) => r.pressure_value), customdata: s.map((r) => r.pn),
      line: { color: C.PINK, width: 2.5 }, marker: { size: 8 }, hovertemplate: "%{x}: %{y:+.1f} (%{customdata} pressure balls)<extra>Pressure</extra>" },
    { type: "scatter", mode: "lines+markers", name: "Normal", x: s.map((r) => r.season), y: s.map((r) => r.normal_value),
      line: { color: C.INK_SOFT, width: 1.5, dash: "dot" }, marker: { size: 6 }, hovertemplate: "%{x}: %{y:+.1f}<extra>Normal</extra>" }], l2);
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
  $("g_inn").addEventListener("change", (e) => { S.gridInn = Number(e.target.value); renderPressure(); });
  $("g_met").addEventListener("change", (e) => { S.gridMetric = e.target.value; renderPressure(); });
  bindTables(el, renderPressure);
  const g = D.grid.filter((r) => r.innings === S.gridInn), overs = [...new Set(g.map((r) => r.overid))].sort((a, b) => a - b),
    wk = [...new Set(g.map((r) => r.wickets_lost))].sort((a, b) => a - b), lev = S.gridMetric === "leverage";
  const z = wk.map((w) => overs.map((o) => { const c = g.find((r) => r.wickets_lost === w && r.overid === o); return c ? c[S.gridMetric] : null; }));
  const lay = layout(380, false); lay.xaxis = Object.assign(lay.xaxis, { showgrid: false, dtick: 1, title: { text: "Over", font: { color: C.MUTED, size: 12 } } });
  lay.yaxis = Object.assign(lay.yaxis, { showgrid: false, dtick: 1, title: { text: "Wickets lost", font: { color: C.MUTED, size: 12 } } });
  plot("heat", [{ type: "heatmap", x: overs, y: wk, z, colorscale: PINK_SCALE, zmin: 0, zmax: lev ? 3 : 1, xgap: 2, ygap: 2,
    colorbar: { title: { text: lev ? "Leverage" : "Share" }, outlinewidth: 0, tickfont: { color: C.MUTED, size: 11 } },
    hovertemplate: "Over %{x}, %{y} down: %{z:.2f}<extra></extra>" }], lay);
}

function renderLens() {
  const el = $("p5"), role = R.role, pr = D.rr_profile || [], fit = D["rr_fit_" + role] || [], sq = D.rr_squad_pressure || [];
  el.innerHTML = (pr.length ? sec("Where RR win and lose under pressure", "IPL 2025-2026. Runs added per 100 pressure balls, with RR's rank among the 10 teams.") +
      `<div class="card"><div id="rr"></div></div><p class="note meta"><b>Pink</b> = RR rank in the bottom half of the league: the auction priorities. This view is context only; player availability never changes the rankings.</p>` : "") +
    `<div class="two"><div>${sec("RR 2026 squad under pressure", "IPL 2025-2026 only. Players with 30 or more pressure balls.", true)}${table("t_sq", sq, [
      { key: "role", label: "Role" }, { key: "player", label: "Player" }, { key: "pressure_balls", label: "Pressure balls", num: true },
      { key: "pressure_value_per100", label: "Pressure value", num: true, fmt: (v) => f(v, 1, true), help: "Runs added per 100 pressure balls" },
      { key: "consistency", label: "Consistency", num: true, fmt: (v) => f(v, 2) }], { height: 388 })}</div>
    <div>${sec(`Submitted top 10 ${S.role.toLowerCase()}`, "Availability and where each player fits.", true)}${table("t_fit", fit.map((r) => ({ ...r, ipl_2026_team: ["none", "None"].includes(r.ipl_2026_team) ? "No IPL 2026 squad" : r.ipl_2026_team })), [
      { key: "rank", label: "Rank", num: true }, { key: "player", label: "Player" }, { key: "country", label: "Country" }, { key: "overseas", label: "Overseas" },
      { key: "best_pressure_phase", label: "Best pressure phase" }, { key: "ipl_2026_team", label: "IPL 2026 team" }], { height: 388 })}</div></div>` +
    (fit.length ? `<details class="fit"><summary>How each pick fits RR</summary><div>${fit.map((r) => `<p><b>${r.rank}. ${esc(r.player)}</b>: ${esc(r.status)}. ${esc(r.rr_fit)}</p>`).join("")}</div></details>` : "");
  bindTables(el, renderLens);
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
  plot("rr", [{ type: "bar", orientation: "h", x: vals, y: labels, marker: { color: pr.map((r) => (r.need ? C.PINK : C.FADED)) },
    text: vals.map((v) => f(v, 1, true)), textposition: "outside", cliponaxis: false, textfont: { color: C.MUTED, size: 11.5 },
    hovertemplate: "%{y}: %{x:+.1f} per 100 pressure balls<extra></extra>" }], lay);
}

function renderMethod() {
  const el = $("p7"), q = D.meta.pressure_q, tr = D.test_results || [], sh = D.split_half || [];
  const counts = {}; tr.forEach((t) => (counts[t.status] = (counts[t.status] || 0) + 1));
  const statuses = Object.keys(counts).sort();
  if (!S.testStatus) S.testStatus = new Set(statuses);
  const measure = { p_rv100: "Pressure value", n_rv100: "Normal value", delta: "Pressure vs normal", consistency: "Consistency", score: "Overall rating" };
  el.innerHTML = `<div class="two wide-left"><div>${sec("How the ratings work")}<div class="method"><ol>
      <li><b>Win probability</b> for every ball, from a model tested on matches it never saw.</li>
      <li><b>Leverage</b>: how much the result could swing on that ball. The top ${pct(q)} are pressure balls.</li>
      <li><b>Ball value</b>: runs plus the change in expected runs, so a wicket costs runs. Compared with the league average in the same situation and adjusted for the strength of the opposition.</li>
      <li><b>Fair comparisons</b>: ratings use IPL matches and T20Is between the 10 established nations. Small samples are pulled toward average.</li>
      <li><b>Rating</b>: a weighted blend of pressure performance, pressure vs usual level, and consistency. Change the weights in the sidebar.</li>
      <li><b>Checks</b>: 1,000 bootstrap resamples, a 2022–24 vs 2025–26 split, and threshold and weight sensitivity tests.</li></ol></div></div>
    <div>${tr.length ? sec("Automated checks", `${tr.length} checks run on every build.`) + kpis(Object.entries(counts).map(([k, v]) => ({ label: k === "N/A" ? k : k[0] + k.slice(1).toLowerCase(), value: v }))) : ""}</div></div>` +
    (tr.length ? `<label class="lbl">Show checks with status</label><div class="pop" id="t_status" style="max-width:320px"></div><div style="height:12px"></div>` +
      table("t_tests", tr.filter((t) => S.testStatus.has(t.status)), [{ key: "id", label: "id" }, { key: "rule", label: "rule" },
        { key: "status", label: "status", cls: (v) => "st-" + v }, { key: "detail", label: "detail", wrap: true }], { height: 480 }) : "") +
    (sh.length ? sec("Does pressure performance last?", "How closely 2022-2024 ratings predict 2025-2026 ratings (Spearman: 1 means perfectly, 0 means not at all).", true) +
      table("t_sh", sh.map((r) => ({ ...r, measure: measure[r.measure] || r.measure, role: { bat: "Batters", bowl: "Bowlers" }[r.role] || r.role })), [
        { key: "measure", label: "Measure" }, { key: "role", label: "Role" }, { key: "players", label: "Players", num: true },
        { key: "spearman", label: "Spearman", num: true }, { key: "p_value", label: "p-value", num: true }]) : "");
  if (tr.length) checkPop($("t_status"), { label: "All statuses", items: statuses, chosen: S.testStatus, onChange: renderMethod, all: true });
  bindTables(el, renderMethod);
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
     <p class="note meta">Dot = submitted rating; line = the range it falls in for 90% of resamples. Darker pink = more often in the top 10. The dashed line is the top-10 cut.</p>` +
    table("t_conf", rows.map((r) => ({ ...r, range: `${f(r.score_lo)} to ${f(r.score_hi)}`, ranks: `${Math.round(r.rank_lo)}–${Math.round(r.rank_hi)}`, verdict: verdict(r.top10_share) })), [
      { key: "rank", label: "Rank", num: true }, { key: "name", label: "Player" }, { key: "official_score", label: "Rating", num: true, fmt: (v) => f(v) },
      { key: "range", label: "90% range" }, { key: "top10_share", label: "Chance of top 10", prog: true, fmt: (v) => pct(v), help: "Share of 1,000 resamples in which the player finished in the top 10" },
      { key: "rank_median", label: "Typical rank", num: true, fmt: (v) => (v === null || v === undefined ? "" : String(Math.round(v))) },
      { key: "ranks", label: "Rank range (90%)" }, { key: "verdict", label: "Verdict", cls: (v) => "v-" + v.split(" ")[0].toLowerCase() }]);
  bindTables(el, renderConfidence);
  const y = rows.map((r) => r.rank), sc = rows.map((r) => r.official_score);
  const lay = layout(Math.max(300, 26 * rows.length + 90), false, { margin: { l: 6, r: 24, t: 10, b: 8 } });
  lay.yaxis = Object.assign(lay.yaxis, { autorange: "reversed", tickvals: y, ticktext: rows.map((r) => `${r.rank}. ${esc(r.name)}`), showgrid: false, tickfont: { color: C.INK, size: 12 } });
  lay.xaxis = Object.assign(lay.xaxis, { title: { text: "Pressure rating (90% range across resamples)", font: { color: C.MUTED, size: 12 } }, zeroline: true, zerolinecolor: C.LINE });
  lay.shapes = [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: 10.5, y1: 10.5, line: { color: C.PINK_DEEP, dash: "dash", width: 1 } }];
  lay.annotations = [{ xref: "paper", x: 1, xanchor: "right", y: 10.5, yanchor: "bottom", showarrow: false, text: "top-10 cut", font: { size: 11, color: C.PINK_DEEP } }];
  plot("conf", [{ type: "scatter", mode: "markers", x: sc, y, customdata: rows.map((r) => [r.name, r.score_lo, r.score_hi, r.top10_share]),
    error_x: { type: "data", symmetric: false, array: rows.map((r) => r.score_hi - r.official_score), arrayminus: rows.map((r) => r.official_score - r.score_lo), color: C.FADED, thickness: 2, width: 0 },
    marker: { size: 11, color: rows.map((r) => r.top10_share), colorscale: [[0, "#F6D5E6"], [1, C.PINK_DEEP]], cmin: 0, cmax: 0.8, line: { width: 0 } },
    hovertemplate: "<b>%{customdata[0]}</b><br>Rating %{x:.2f}<br>90% range %{customdata[1]:.2f} to %{customdata[2]:.2f}<br>Top 10 in %{customdata[3]:.0%} of resamples<extra></extra>" }], lay);
}

/* ------------------------------------------------------------------ RR Auction Board (context only; rankings unchanged) */
function availability(p) {
  const st = D.retention[String(p.pid)] || PENDING, team = p.ipl_2026_team;
  if (p.country === "Pakistan") return { text: "Not expected (no Pakistani player in the IPL since 2008)", cls: "na", sign: false };
  if (team === "Rajasthan Royals") return { text: st === RELEASED ? "Released by RR: buy back" : "Already at RR: retain", cls: "rr", sign: true };
  if (st === RETAINED) return { text: `Retained by ${team}`, cls: "na", sign: false };
  if (st === RELEASED) return { text: `Released by ${team}: auction target`, cls: "go", sign: true };
  if (p.country === "Bangladesh") return { text: "Uncertain (no Bangladeshi player in IPL 2026)", cls: "maybe", sign: true };
  if ((!team || team === "None") && p.last_season <= 2024)
    return { text: `No match since ${p.last_season}: check he is still playing`, cls: "na", sign: false };
  if (!team || team === "None") return { text: "No IPL 2026 squad: auction target", cls: "go", sign: true };
  return { text: `${team}: only if released`, cls: "maybe", sign: true };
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
        { key: "name", label: "Player", fmt: (v, r) => `${v}${r.overseas === "Yes" ? "  ✈" : ""}` },
        { key: "phase_value", label: "Value in this phase", num: true, fmt: (v) => f(v, 1, true), help: "Runs added per 100 pressure balls in this phase (shrunk for small samples)" },
        { key: "phase_balls", label: "Pressure balls", num: true },
        { key: "official_rank", label: "Overall rank", num: true, fmt: (v) => `#${Math.round(v)}` },
        { key: "country", label: "Country" },
        { key: "av", label: "Availability", fmt: (v) => v.text, cls: (v) => "av-" + v.cls }]) : `<p class="note">No eligible players with 30+ pressure balls in this phase${S.onlySign ? " who RR can sign" : ""}.</p>`) +
      `</div>`;
  }).join("");
  el.innerHTML = sec("RR Auction Board", "RR's weakest pressure phases (IPL 2025-2026) and the eligible players who add the most runs under pressure in exactly that phase.") +
    `<div class="board-bar"><label class="toggle"><input type="checkbox" id="only_sign"${S.onlySign ? " checked" : ""}> Only players RR can sign</label>
     <span class="note">${pending ? "IPL 2027 retention lists not loaded yet: availability is based on IPL 2026 squads." : "Availability uses the loaded IPL 2027 retention lists."} ✈ = overseas player.</span></div>` +
    cards + `<p class="note">Context only: this board re-sorts the same ratings by phase. It never changes the submitted rankings, which ignore team, nationality and availability.</p>`;
  $("only_sign").addEventListener("change", (e) => { S.onlySign = e.target.checked; renderAuction(); });
  bindTables(el, renderAuction);
}

const RENDER = [renderRankings, renderConfidence, renderScatter, renderProfile, renderPressure, renderLens, renderAuction, renderMethod];
function renderTab() {
  document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", String(Number(b.dataset.tab) === S.tab)));
  for (let i = 0; i < RENDER.length; i++) $("p" + i).hidden = i !== S.tab;
  RENDER[S.tab]();
}
function update() {
  R = compute();
  renderSidebar(); renderHeader(); renderTab();
}

/* ------------------------------------------------------------------ events */
function bindStatic() {
  document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.role === S.role) return;
    const u = new URL(location.href); u.searchParams.set("role", b.dataset.role); location.href = u.toString();   // full reload, like the app
  }));
  for (const k of ["w_p", "w_d", "w_c", "min_p", "min_b", "min_ipl", "top_n"]) $(k).addEventListener("input", (e) => { S[k] = Number(e.target.value); update(); });
  $("since").addEventListener("change", (e) => { S.since = Number(e.target.value); update(); });
  $("seasons").innerHTML = Object.keys(SEASON_OPTS).map((o) => `<option value="${o}">${o === "All" ? "All seasons" : o.includes("-") ? "Seasons " + o : "Season " + o}</option>`).join("");
  $("seasons").addEventListener("change", (e) => { S.seasons = e.target.value; update(); });
  $("competition").addEventListener("change", (e) => { S.competition = e.target.value; update(); });
  $("reset").addEventListener("click", () => {
    Object.assign(S, DEFAULTS, { ptype: "All", hand: "All", pace: "All", phase: "All", ret: "All", search: "" });
    S.countries.clear(); $("search").value = ""; $("seasons").value = "All"; $("competition").value = "All"; update();
  });
  let t = null;
  $("search").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { S.search = e.target.value; update(); }, 150); });
  document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => { S.tab = Number(b.dataset.tab); renderTab(); }));
  $("tabs").addEventListener("keydown", (e) => {
    if (!["ArrowRight", "ArrowLeft"].includes(e.key)) return;
    S.tab = (S.tab + (e.key === "ArrowRight" ? 1 : RENDER.length - 1)) % RENDER.length; renderTab(); document.querySelector(`#tabs button[data-tab="${S.tab}"]`).focus();
  });
  // Sidebar: collapsible on desktop (remembered per browser), slide-in drawer on small screens
  const narrow = () => window.matchMedia("(max-width: 900px)").matches;
  const resizeCharts = () => setTimeout(() => document.querySelectorAll(".js-plotly-plot").forEach((p) => { if (p.offsetParent) Plotly.Plots.resize(p); }), 220);
  const setSide = (open) => {
    if (narrow()) document.body.classList.toggle("side-open", open);
    else {
      document.body.classList.toggle("side-collapsed", !open);
      try { localStorage.setItem("hb_side", open ? "open" : "closed"); } catch (e) { /* storage blocked: still works for this visit */ }
      resizeCharts();
    }
    $("menu").setAttribute("aria-expanded", String(open));
    if (open) $("side_close").focus(); else $("menu").focus();
  };
  try { if (localStorage.getItem("hb_side") === "closed" && !narrow()) document.body.classList.add("side-collapsed"); } catch (e) { /* ignore */ }
  $("menu").setAttribute("aria-expanded", String(!document.body.classList.contains("side-collapsed")));
  $("menu").addEventListener("click", () => setSide(true));
  $("side_close").addEventListener("click", () => setSide(false));
  $("scrim").addEventListener("click", () => setSide(false));
  bindVoice(); bindChat();
}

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
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[\s(])_(.+?)_(?=[\s.,;:)!?]|$)/g, "$1<i>$2</i>").replace(/`(.+?)`/g, "<code>$1</code>");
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
function renderChat() {
  const box = $("chat_msgs");
  box.innerHTML = CHAT.length ? CHAT.slice(-12).map(([who, t]) => who === "user" ? `<div class="m user"><span>${esc(t)}</span></div>` : `<div class="m">${md(t)}</div>`).join("")
    : md((window.HBChat && window.HBChat.HELP) || "Ask about players, ranks, matches, comparisons, the method, or RR's strengths and gaps.");
  box.scrollTop = box.scrollHeight;
  $("chat_clear").hidden = !CHAT.length;
}
function ask(q) {
  q = q.trim(); if (!q) return;
  let a;
  try {
    const ctx = { role: R.role, pool: R.pool, official: R.official, players: { bat: D.players_bat, bowl: D.players_bowl }, tests: D.test_results || [], rr_profile: D.rr_profile || [] };
    a = window.HBChat ? window.HBChat.answer(q, ctx) : "The assistant is still loading. Try again in a moment.";
  } catch (e) { a = "Sorry, I couldn't answer that. Try rephrasing, for example: Where does Hazlewood rank?"; }
  CHAT.push(["user", q], ["assistant", a]); renderChat();
}
function bindChat() {
  const panel = $("chat"), btn = $("chat_btn");
  btn.addEventListener("click", () => { const o = panel.hidden; panel.hidden = !o; btn.setAttribute("aria-expanded", String(o)); if (o) { renderChat(); $("chat_q").focus(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !panel.hidden) { panel.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.focus(); } });
  panel.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => ask(b.dataset.q === "top5" ? `Top 5 ${S.role.toLowerCase()}` : b.dataset.q)));
  $("chat_form").addEventListener("submit", (e) => { e.preventDefault(); const i = $("chat_q"); ask(i.value); i.value = ""; });
  $("chat_clear").addEventListener("click", () => { CHAT.length = 0; renderChat(); });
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
  initState(); bindStatic(); update();
  const wait = Math.max(0, 700 - (performance.now() - t0));      // loader shows for about a second, never longer than needed
  setTimeout(() => { $("loader").classList.add("out"); setTimeout(() => $("loader").remove(), 320); }, wait);
}
if (typeof window !== "undefined") window.addEventListener("DOMContentLoaded", boot);
if (typeof module !== "undefined") module.exports = { zscore, tiebreak, rerate, seqRatio, compute,
  init: (d) => { D = d; initState(); return S; } };

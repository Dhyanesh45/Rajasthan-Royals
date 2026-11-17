/* Halla BOL assistant: browser port of chat_assistant.py (rule-based, dashboard data only).
 *
 * answer(question, ctx) -> markdown string, identical to the Python answer() for the same inputs.
 * ctx = { role: "bat"|"bowl", pool: [...players with rank, score, sorted by rank], official: bool,
 *         players: { bat: [...], bowl: [...] }, tests: [{id, rule, status, detail}],
 *         rr_profile: [{role, area, key, rr_value_per100, ipl_avg, rr_rank_of_10, need}] }
 * Player records use null where pandas had NaN.
 */
(function () {
  "use strict";

  const ROLE_WORDS = {
    bat: ["batter", "batters", "batsman", "batsmen", "batting", "finisher", "opener", "strike rate"],
    bowl: ["bowler", "bowlers", "bowling", "economy", "wickets?", "spinner", "spinners", "pacer", "pacers", "seamer"],
  };
  const PHASES = [["powerplay", "Powerplay"], ["power play", "Powerplay"], ["middle", "Middle"], ["death", "Death"]];
  const STOP = new Set(["the", "a", "an", "is", "are", "of", "in", "and", "vs", "versus", "who", "what", "how", "many",
    "rank", "ranked", "rating", "compare", "with", "for", "me", "show", "tell", "about", "top", "best", "player",
    "players", "does", "do", "did", "his", "her", "where", "why", "matches", "played", "under", "pressure",
    "overseas", "indian", "team", "country", "number", "no", "one", "first"]);

  // ---------------------------------------------------------------- Python-compatible helpers

  // Python's str regexes are Unicode-aware (\b word boundaries, \d, \s); JS's are ASCII-only. Rewrite \b and \d.
  const W = "[\\p{L}\\p{N}_]";
  const BOUNDARY = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
  const reCache = new Map();
  function search(pattern, s) {
    let re = reCache.get(pattern);
    if (!re) {
      re = new RegExp(pattern.replace(/\\b/g, BOUNDARY).replace(/\\d/g, "\\p{Nd}"), "u");
      reCache.set(pattern, re);
    }
    return re.exec(s);
  }

  const isNaNish = (x) => x === null || x === undefined || (typeof x === "number" && Number.isNaN(x));

  // Exact decimal rounding of a double, half-to-even on the exact binary value (what Python's format() does;
  // Number.prototype.toFixed rounds exact ties away from zero).
  function pyFixed(x, digits, plus) {
    if (isNaNish(x)) return (plus ? "+" : "") + "nan";
    const neg = x < 0 || Object.is(x, -0);
    if (!Number.isFinite(x)) return (neg ? "-" : plus ? "+" : "") + "inf";
    const ax = Math.abs(x);
    const dv = new DataView(new ArrayBuffer(8));
    dv.setFloat64(0, ax);
    const hi = dv.getUint32(0), lo = dv.getUint32(4);
    const bexp = (hi >>> 20) & 0x7ff;
    let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
    let e;
    if (bexp === 0) e = -1074;
    else { mant |= 1n << 52n; e = bexp - 1075; }
    // ax = mant * 2^e = num / 10^scale
    let num, scale;
    if (e >= 0) { num = mant << BigInt(e); scale = 0; }
    else { num = mant * 5n ** BigInt(-e); scale = -e; }
    let q;
    if (scale <= digits) q = num * 10n ** BigInt(digits - scale);
    else {
      const div = 10n ** BigInt(scale - digits);
      q = num / div;
      const r2 = (num % div) * 2n;
      if (r2 > div || (r2 === div && q % 2n === 1n)) q += 1n;
    }
    let s = q.toString();
    if (digits > 0) {
      s = s.padStart(digits + 1, "0");
      s = s.slice(0, -digits) + "." + s.slice(-digits);
    }
    return (neg ? "-" : plus ? "+" : "") + s;
  }
  const f2 = (x) => pyFixed(x, 2);
  const pct0 = (x) => (isNaNish(x) ? "nan%" : pyFixed(x * 100, 0) + "%");
  const int = (x) => Math.trunc(x);
  const str = (x) => (isNaNish(x) ? "nan" : String(x));
  const pySplit = (s) => s.split(/\s+/).filter(Boolean);
  const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

  // numpy's default argsort (kind="quicksort": introsort, insertion sort below 16 elements). Not stable, and
  // pandas sort_values inherits its tie order, which decides which of two equal players is seen first.
  function npArgsort(v) {
    const n = v.length;
    const t = Array.from({ length: n }, (_, i) => i);
    if (n <= 1) return t;
    const swap = (i, j) => { const x = t[i]; t[i] = t[j]; t[j] = x; };
    const stack = [];
    let pl = 0, pr = n - 1;
    let cdepth = (31 - Math.clz32(n)) * 2;
    for (;;) {
      if (cdepth < 0) {
        heapsortRange(v, t, pl, pr - pl + 1);
      } else {
        while (pr - pl > 15) {
          const pm = pl + ((pr - pl) >> 1);
          if (v[t[pm]] < v[t[pl]]) swap(pm, pl);
          if (v[t[pr]] < v[t[pm]]) swap(pr, pm);
          if (v[t[pm]] < v[t[pl]]) swap(pm, pl);
          const vp = v[t[pm]];
          let pi = pl, pj = pr - 1;
          swap(pm, pj);
          for (;;) {
            do { ++pi; } while (v[t[pi]] < vp);
            do { --pj; } while (vp < v[t[pj]]);
            if (pi >= pj) break;
            swap(pi, pj);
          }
          swap(pi, pr - 1);
          cdepth -= 1;
          if (pi - pl < pr - pi) { stack.push([pi + 1, pr, cdepth]); pr = pi - 1; }
          else { stack.push([pl, pi - 1, cdepth]); pl = pi + 1; }
        }
        for (let i = pl + 1; i <= pr; i++) {
          const vi = t[i], x = v[vi];
          let j = i;
          while (j > pl && x < v[t[j - 1]]) { t[j] = t[j - 1]; j--; }
          t[j] = vi;
        }
      }
      if (!stack.length) break;
      [pl, pr, cdepth] = stack.pop();
    }
    return t;
  }

  // numpy aheapsort on t[start .. start+n-1] (1-based indexing as in numpy).
  function heapsortRange(v, t, start, n) {
    const a = (k) => t[start + k - 1];
    const set = (k, val) => { t[start + k - 1] = val; };
    let i, j, tmp;
    for (let l = n >> 1; l > 0; --l) {
      tmp = a(l);
      for (i = l, j = l << 1; j <= n;) {
        if (j < n && v[a(j)] < v[a(j + 1)]) j += 1;
        if (v[tmp] < v[a(j)]) { set(i, a(j)); i = j; j += j; } else break;
      }
      set(i, tmp);
    }
    for (; n > 1;) {
      tmp = a(n); set(n, a(1)); n -= 1;
      for (i = 1, j = 2; j <= n;) {
        if (j < n && v[a(j)] < v[a(j + 1)]) j++;
        if (v[tmp] < v[a(j)]) { set(i, a(j)); i = j; j += j; } else break;
      }
      set(i, tmp);
    }
  }

  // pandas Series/DataFrame.sort_values(key, ascending) for one column, NaN last (pandas nargsort).
  function sortValues(rows, key, ascending = true) {
    const vals = rows.map((r) => r[key]);
    let idx = [], nan = [];
    vals.forEach((x, i) => (isNaNish(x) ? nan : idx).push(i));
    if (!ascending) idx = idx.reverse();
    let order = npArgsort(idx.map((i) => vals[i])).map((k) => idx[k]);
    if (!ascending) order = order.reverse();
    return order.concat(nan).map((i) => rows[i]);
  }

  // difflib.SequenceMatcher(None, a, b).ratio(), ported from CPython (no junk function; autojunk on).
  function seqRatio(a, b) {
    a = Array.from(a); b = Array.from(b);
    const n = b.length;
    const b2j = new Map();
    b.forEach((ch, i) => { if (!b2j.has(ch)) b2j.set(ch, []); b2j.get(ch).push(i); });
    const popular = new Set();
    if (n >= 200) {
      const ntest = Math.floor(n / 100) + 1;
      for (const [ch, idxs] of b2j) if (idxs.length > ntest) popular.add(ch);
      for (const ch of popular) b2j.delete(ch);
    }
    function longest(alo, ahi, blo, bhi) {
      let besti = alo, bestj = blo, bestsize = 0;
      let j2len = new Map();
      for (let i = alo; i < ahi; i++) {
        const newj2len = new Map();
        for (const j of b2j.get(a[i]) || []) {
          if (j < blo) continue;
          if (j >= bhi) break;
          const k = (j2len.get(j - 1) || 0) + 1;
          newj2len.set(j, k);
          if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
        }
        j2len = newj2len;
      }
      // isbjunk is always false here; popular elements may still extend a match (as in CPython).
      while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++; }
      while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++;
      return [besti, bestj, bestsize];
    }
    let matches = 0;
    const queue = [[0, a.length, 0, n]];
    while (queue.length) {
      const [alo, ahi, blo, bhi] = queue.pop();
      const [i, j, k] = longest(alo, ahi, blo, bhi);
      if (k) {
        matches += k;
        if (alo < i && blo < j) queue.push([alo, i, blo, j]);
        if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
      }
    }
    const len = a.length + n;
    return len ? (2.0 * matches) / len : 1.0;
  }

  // ---------------------------------------------------------------- assistant logic (mirrors chat_assistant.py)

  function fmtRankList(rows, n, roleLabel) {
    const out = rows.slice(0, n).map((r) =>
      `${int(r.rank)}. **${r.name}** · ${str(r.country)} · rating ${f2(r.score)} · ${int(r.matches)} matches`);
    return out.length ? out.join("\n") : `No ${roleLabel.toLowerCase()} match that.`;
  }

  function roleIn(q, dflt) {
    for (const role of ["bat", "bowl"]) {
      if (ROLE_WORDS[role].some((w) => search(`\\b${w}\\b`, q))) return role;
    }
    return dflt;
  }

  // Value of a Unicode decimal digit (Python's int() accepts any Nd digit, e.g. Arabic-Indic). Nd digits come in
  // contiguous runs that start at zero, so the value is the offset from the start of the run, mod 10.
  function digitValue(ch) {
    let cp = ch.codePointAt(0);
    const start = cp;
    while (/\p{Nd}/u.test(String.fromCodePoint(cp - 1))) cp--;
    return (start - cp) % 10;
  }

  function topN(q, dflt = 5) {
    const m = search("\\btop\\s*(\\d{1,2})\\b", q);
    if (!m) return dflt;
    const n = Array.from(m[1]).reduce((acc, ch) => acc * 10 + digitValue(ch), 0);
    return Math.max(1, Math.min(n, 25));
  }

  function findPlayers(q, names) {
    const ql = q.toLowerCase();
    const out = names.filter((n) => ql.includes(n.toLowerCase()));
    const taken = new Set(out.flatMap((n) => pySplit(n.toLowerCase())));
    const words = (ql.match(/[a-z]+/g) || []).filter((w) => w.length > 3 && !STOP.has(w) && !taken.has(w));
    for (const w of words) {
      const hit = names.find((n) => pySplit(n.toLowerCase()).includes(w) && !out.includes(n));
      if (hit !== undefined) {
        out.push(hit);
        pySplit(hit.toLowerCase()).forEach((t) => taken.add(t));
      }
    }
    for (const w of words.filter((w) => !taken.has(w))) {
      let best = null, score = 0.0;
      for (const n of names) {
        const s = Math.max(...pySplit(n.toLowerCase()).map((t) => seqRatio(w, t)));
        if (s > score) { best = n; score = s; }
      }
      if (score >= 0.8 && !out.includes(best)) out.push(best);
    }
    return out;
  }

  function rankingFor(ctx, role) {
    if (role === ctx.role) return [ctx.pool, ctx.official ? "submitted settings" : "current settings"];
    const sub = ctx.players[role].filter((r) => !isNaNish(r.official_rank))
      .map((r) => Object.assign({}, r, { rank: int(r.official_rank), score: r.official_score }));
    return [sortValues(sub, "rank"), "submitted settings"];
  }

  function profile(r, role, where) {
    const rate = role === "bat" ? "Strike rate" : "Economy";
    const fmt = (x) => pyFixed(x, role === "bat" ? 1 : 2);
    const team = r.ipl_2026_team !== "None" ? str(r.ipl_2026_team) : "no IPL 2026 squad";
    const sub = !isNaNish(r.official_rank) && r.official_rank ? ` (submitted rank #${int(r.official_rank)})` : "";
    const lines = [
      `**${r.name}** · ${str(r.country)} · ${team}`,
      `- Rank **#${int(r.rank)}** under ${where}${sub}, rating **${f2(r.score)}**`,
      `- ${int(r.matches)} rated matches, ${int(r.pn)} pressure balls`,
      `- Pressure value ${pyFixed(r.p_rv100, 1, true)} per 100 balls (normal ${pyFixed(r.n_rv100, 1, true)}); consistency ${f2(r.consistency)}`,
      `- ${rate} ${fmt(r.pressure_rate)} under pressure vs ${fmt(r.normal_rate)} normally (raw)`,
      `- Best pressure phase: ${String(r.best_phase).toLowerCase()}`,
    ];
    if (!isNaNish(r.top10_share)) lines.push(`- Made the top 10 in ${pct0(r.top10_share)} of 1,000 resamples`);
    return lines.join("\n");
  }

  function why(r, pool) {
    const parts = [["p_rv100", "pressure performance"], ["delta", "pressure vs normal"], ["consistency", "consistency"]]
      .map(([col, label]) => {
        // NaN comparisons are false in pandas, and null < x would be truthy in JS, so guard both sides.
        const below = pool.filter((p) => !isNaNish(p[col]) && !isNaNish(r[col]) && p[col] < r[col]).length;
        return `${label}: better than ${pct0(below / pool.length)} of eligible players`;
      });
    return "Why: " + parts.join("; ") + ".";
  }

  const place = (k) => `${k}${k === 1 ? "st" : k === 2 ? "nd" : k === 3 ? "rd" : "th"} of 10`;
  const area = (r) => (["PP", "MID", "DEATH"].includes(r.key)
    ? `${r.role.toLowerCase()} in the ${r.area}` : `${r.role.toLowerCase()}: ${r.area}`);
  const verdict = (r) => (r.need ? "weakness" : "strength");

  function rrAnswer(q, ctx) {
    const p = ctx.rr_profile;
    if (search("fix|fill|solve|target|buy|sign|pick|who (can|could|should|would)|which .*(player|batter|bowler)", q)) {
      const out = ["Players who fill RR's pressure gaps (best in that phase, current ranking):"];
      for (const r of p.filter((x) => x.need)) {
        const role = r.role === "Batting" ? "bat" : "bowl";
        const [pool] = rankingFor(ctx, role);
        const phase = { PP: "Powerplay", MID: "Middle", DEATH: "Death" }[r.key];
        const cand = ["PP", "MID", "DEATH"].includes(r.key)
          ? pool.filter((x) => x.best_phase === phase) : pool.filter((x) => x.pace_spin === r.key);
        const names = cand.slice(0, 3).map((x) => `${x.name} (#${int(x.rank)})`).join(", ") || "no eligible player";
        out.push(`- **${capitalize(area(r))}** (${place(r.rr_rank_of_10)}): ${names}`);
      }
      return out.join("\n");
    }
    let rows = p;
    if (search("\\bbat|batting|batter", q)) rows = rows.filter((r) => r.role === "Batting");
    else if (search("\\bbowl|bowling|bowler", q)) rows = rows.filter((r) => r.role === "Bowling");
    for (const [k, key] of [["powerplay", "PP"], ["power play", "PP"], ["middle", "MID"], ["death", "DEATH"], ["pace", "Pace"], ["spin", "Spin"]]) {
      if (q.includes(k)) { rows = rows.filter((r) => r.key === key); break; }
    }
    if (rows.length > 0 && rows.length <= 2) {
      return rows.map((r) => `RR ${area(r)}: **${place(r.rr_rank_of_10)}**, a ${verdict(r)}. `
        + "(IPL 2025-2026 under pressure; 1st of 10 is the best team.)").join("\n");
    }
    const strong = p.filter((r) => !r.need), weak = p.filter((r) => r.need);
    return "RR under pressure, IPL 2025-2026 (1st of 10 = best team):\n\n**Weaknesses**\n"
      + weak.map((r) => `- ${capitalize(area(r))}: ${place(r.rr_rank_of_10)}`).join("\n")
      + "\n\n**Strengths**\n" + strong.map((r) => `- ${capitalize(area(r))}: ${place(r.rr_rank_of_10)}`).join("\n");
  }

  const METHOD = {
    pressure: "A **pressure ball** is one where the result could swing the most. A win-probability model scores every "
      + "ball by how far the result could move on it (its leverage); the top 25% of balls are pressure balls. "
      + "So a death over in a one-sided game is not pressure, but a tight middle over can be.",
    rating: "The **rating** blends three things, each compared with other players in the same situation: "
      + "pressure performance (60%), pressure vs the player's normal level (15%) and consistency (25%). "
      + "Ball value counts runs plus the cost of wickets, adjusted for opposition, and small samples are pulled "
      + "toward average. You can change the weights in the sidebar.",
    eligibility: "**Eligibility:** at least 100 pressure balls and 200 balls in total. Ratings use IPL matches and "
      + "T20Is between the 10 established nations. Nationality, current team and auction availability never "
      + "change a ranking (Unstop guidance).",
    fair: "**Fair comparisons:** every ball is compared with what other players did in the same innings, phase and "
      + "pressure level; opponent strength is adjusted; small samples are shrunk; matches against associate and "
      + "A-team sides are left out of ratings.",
  };

  const HELP = "I answer from this dashboard's data only. Try:\n"
    + "- *Who is the top batter?* · *Top 5 overseas bowlers*\n"
    + "- *Where does Hazlewood rank?* · *How many matches has Rinku Singh played?*\n"
    + "- *Compare Head and Rickelton* · *Why is Krunal Pandya ranked first?*\n"
    + "- *Best death-overs bowlers* · *Top batters from Australia*\n"
    + "- *What is a pressure ball?* · *How is the rating calculated?* · *Where are RR weak?*";

  const UNMATCHED = "I couldn't match that to the data.";

  function isUnmatched(text) {
    return text.startsWith(UNMATCHED) || text === HELP;
  }

  // pandas value_counts(): counts descending; ties keep first-appearance order (via numpy's sort, as above).
  function valueCounts(values) {
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
    const rows = [...counts].map(([k, c]) => ({ k, c }));
    return sortValues(rows, "c", false);
  }

  function answer(question, ctx) {
    const q = (question || "").trim().toLowerCase();
    if (!q) return HELP;
    const role = roleIn(q, ctx.role);
    const roleLabel = role === "bat" ? "Batters" : "Bowlers";

    // ---- methodology questions
    if (search("\\bpressure ball|what is pressure|define pressure|leverage\\b", q)) return METHOD.pressure;
    if (search("how .*(rating|ranking|score).*(calculat|work|made)|methodolog|how do you rate", q)) return METHOD.rating;
    if (search("eligib|minimum|qualif", q)) return METHOD.eligibility;
    if (search("\\bfair|opposition|associate", q)) return METHOD.fair;
    if (search("\\btest", q)) {
      const t = ctx.tests;
      if (t !== null && t !== undefined) {
        return `${t.length} automated checks: ` + valueCounts(t.map((x) => x.status)).map(({ k, c }) => `${c} ${k}`).join(", ") + ".";
      }
    }
    // "RR's most consistent batter" asks for a PLAYER inside RR, not the team profile: answered by the list logic below
    const rrTeam = search("\\brr\\b|rr's|rajasthan|royals|our (team|side|squad)", q);
    const rrPlayer = rrTeam && search("\\b(most|best|top|who)\\b.*\\b(batter|bowler|batsman|player|spinner|pacer)s?\\b", q)
      && !search("fix|fill|solve|target|buy|sign|pick|weak|struggl|strong", q);
    if (!rrPlayer && search("\\brr\\b|rajasthan|royals|our (team|side|squad)", q) && ctx.rr_profile !== null && ctx.rr_profile !== undefined) {
      const rr = rrAnswer(q, ctx);
      if (rr) return rr;
    }

    const [pool, where] = rankingFor(ctx, role);
    const other = role === "bat" ? "bowl" : "bat";
    const [otherRank] = rankingFor(ctx, other);
    const rest = ["bat", "bowl"].flatMap((r) => sortValues(ctx.players[r], "matches", false).map((x) => x.name));
    const namesAll = sortValues(pool, "rank").map((x) => x.name).concat(otherRank.map((x) => x.name), rest);
    const found = findPlayers(q, [...new Set(namesAll)]);

    // ---- player questions
    if (found.length && !rrPlayer) {
      const locate = (name) => {
        for (const r of [role].concat(["bat", "bowl"].filter((x) => x !== role))) {
          const [pl, wh] = rankingFor(ctx, r);
          const hit = pl.find((x) => x.name === name);
          if (hit) return [hit, r, wh, pl];
        }
        return [null, null, null, null];
      };

      if (found.length >= 2 || search("compare|\\bvs\\b|versus|better", q)) {
        if (found.length >= 2) {
          const rows = found.slice(0, 2).map(locate);
          if (rows.every((r) => r[0] !== null)) {
            const [[a, ra], [b, rb]] = rows;
            const win = a.score >= b.score ? a : b;
            return `**${a.name}** #${int(a.rank)} · rating ${f2(a.score)} · ${int(a.matches)} matches · `
              + `pressure value ${pyFixed(a.p_rv100, 1, true)}\n\n`
              + `**${b.name}** #${int(b.rank)} · rating ${f2(b.score)} · ${int(b.matches)} matches · `
              + `pressure value ${pyFixed(b.p_rv100, 1, true)}\n\n`
              + `On this data, **${win.name}** rates higher under pressure.`
              + (ra === rb ? "" : " (They are rated in different lists: one batting, one bowling.)");
          }
        }
      }
      const [r, rRole, wh, pl] = locate(found[0]);
      if (r === null) {
        return `**${found[0]}** is in the data but not in the eligible list under the current settings `
          + "(not enough pressure balls, or filtered out).";
      }
      if (search("\\bmatches|games|played\\b", q)) {
        return `**${r.name}** has played **${int(r.matches)}** rated matches (${int(r.pn)} pressure balls).`;
      }
      let text = profile(r, rRole, wh);
      if (search("\\bwhy|how come|reason", q)) text += "\n\n" + why(r, pl);
      return text;
    }

    // ---- list questions (top N, filtered)
    let d = pool.slice();
    const labels = [];
    if (rrPlayer) { d = d.filter((x) => x.ipl_2026_team === "Rajasthan Royals"); labels.push("at RR"); }
    if (search("\\boverseas|foreign\\b", q)) {
      d = d.filter((x) => x.overseas === "Yes"); labels.push("overseas");
    } else if (search("\\bindian|india\\b", q) && !search("from india", q)) {
      d = d.filter((x) => x.overseas === "No"); labels.push("Indian");
    }
    // Python iterates a set here (hash order) before a stable sort by length; first-appearance order is used
    // instead, which only matters if a question names two countries of the same length.
    const countries = [...new Set(ctx.players[role].map((x) => x.country))]
      .sort((x, y) => Array.from(y).length - Array.from(x).length);  // Array.prototype.sort is stable
    for (const c of countries) {
      if (q.includes(c.toLowerCase()) && c !== "India") {
        d = d.filter((x) => x.country === c); labels.push(`from ${c}`);
        break;
      }
    }
    if (search("from india", q)) {
      d = d.filter((x) => x.country === "India"); labels.push("from India");
    }
    for (const [k, v] of PHASES) {
      if (q.includes(k)) {
        d = d.filter((x) => x.best_phase === v); labels.push(`best in the ${v.toLowerCase()}`);
        break;
      }
    }
    // what "best" means: a specific measure if the question names one, otherwise the overall pressure rating
    const bat = role === "bat";
    const METRICS = [
      ["\\beconom", !bat ? { key: "pressure_rate", asc: true, label: "economy under pressure", fmt: (x) => pyFixed(x.pressure_rate, 2) + ` (normal ${pyFixed(x.normal_rate, 2)})` } : null],
      ["strike ?rate|\\bsr\\b|fastest|hitter", bat ? { key: "pressure_rate", asc: false, label: "strike rate under pressure", fmt: (x) => pyFixed(x.pressure_rate, 1) + ` (normal ${pyFixed(x.normal_rate, 1)})` } : null],
      ["wicket", !bat ? { key: "pw", asc: false, label: "wickets under pressure", fmt: (x) => `${int(x.pw)} in ${int(x.pn)} pressure balls` } : null],
      ["consisten|reliab", { key: "consistency", asc: false, label: "consistency", fmt: (x) => `above par in ${pct0(x.consistency)} of pressure matches` }],
      ["impact|pressure value|runs added", { key: "p_rv100", asc: false, label: "pressure value", fmt: (x) => `${pyFixed(x.p_rv100, 1, true)} per 100 pressure balls` }]];
    let metric = null;
    for (const [re, m] of METRICS) if (m && search(re, q)) { metric = m; break; }
    if (metric) d = d.slice().sort((a, b) => (metric.asc ? a[metric.key] - b[metric.key] : b[metric.key] - a[metric.key]));
    const asksList = search("\\btop\\s*\\d|\\b(batters|bowlers|batsmen|players|spinners|pacers|list|all|ranking|rankings)\\b", q);
    const asksBest = search("\\b(best|top|number one|no\\.? ?1|first|greatest|leader|most|highest|lowest|tightest|cheapest)\\b", q);
    if (asksBest && !asksList && d.length) {          // one player: answer with that player, not a list
      const r = d[0], what = metric ? metric.label : "pressure rating";
      const quals = labels.map((l) => l.replace(/^best in the /, "in the "));
      const lead = `The best ${bat ? "batter" : "bowler"}${quals.length ? " " + quals.join(" ") : ""} by **${what}** is **${r.name}**`
        + (metric ? `: ${metric.fmt(r)}.` : `, rated ${f2(r.score)}.`);
      const next = d.slice(1, 3).map((x) => `${x.name}${metric ? ` (${metric.fmt(x).split(" (")[0]})` : ` (${f2(x.score)})`}`).join(", ");
      return lead + "\n\n" + profile(r, role, where) + (next ? `\n\nNext best: ${next}.` : "");
    }
    if (search("\\btop|best|number one|no\\.? ?1|first|leader|rank|who", q) || labels.length || metric) {
      const n = topN(q);
      const head = `Top ${n} ${roleLabel.toLowerCase()}` + (labels.length ? " " + labels.join(" ") : "") + (metric ? ` by ${metric.label}` : "") + ` (${where}):`;
      if (metric) return head + "\n" + d.slice(0, n).map((r, i) => `${i + 1}. **${r.name}** · ${str(r.country)} · ${metric.fmt(r)}`).join("\n");
      return head + "\n" + fmtRankList(d, n, roleLabel);
    }
    return UNMATCHED + "\n\n" + HELP;
  }

  const api = { answer, isUnmatched, UNMATCHED, HELP };
  if (typeof window !== "undefined") window.HBChat = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();

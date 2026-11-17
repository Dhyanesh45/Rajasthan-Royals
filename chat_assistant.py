"""Halla BOL assistant: answers questions about the dashboard using only its own data and methodology rules.

No external AI service and no reputation: every answer is read from the ratings the dashboard shows.
Rules it follows (same as the methodology):
  * rankings come only from the data; availability, nationality and franchise never change a rank
  * pressure = the balls where the result could swing most (top 25% by leverage)
  * ratings use IPL matches and T20Is between the 10 established nations, shrunk for small samples
answer(question, ctx) -> markdown string. ctx is built by app.py (see build_context there).
"""
import difflib
import re

ROLE_WORDS = {"bat": ("batter", "batters", "batsman", "batsmen", "batting"),
              "bowl": ("bowler", "bowlers", "bowling")}
PHASES = {"powerplay": "Powerplay", "power play": "Powerplay", "middle": "Middle", "death": "Death"}
STOP = {"the", "a", "an", "is", "are", "of", "in", "and", "vs", "versus", "who", "what", "how", "many", "rank",
        "ranked", "rating", "compare", "with", "for", "me", "show", "tell", "about", "top", "best", "player",
        "players", "does", "do", "did", "his", "her", "where", "why", "matches", "played", "under", "pressure",
        "overseas", "indian", "team", "country", "number", "no", "one", "first"}


def _fmt_rank_list(df, n, role_label):
    rows = [f"{int(r['rank'])}. **{r['name']}** · {r.country} · rating {r.score:.2f} · {int(r.matches)} matches"
            for _, r in df.head(n).iterrows()]
    return "\n".join(rows) if rows else f"No {role_label.lower()} match that."


def _role_in(q, default):
    for role, words in ROLE_WORDS.items():
        if any(re.search(rf"\b{w}\b", q) for w in words):
            return role
    return default


def _top_n(q, default=5):
    m = re.search(r"\btop\s*(\d{1,2})\b", q)
    return max(1, min(int(m.group(1)), 25)) if m else default


def find_players(q, names):
    """Players named in the question. `names` is ordered by priority (current list by rank first), so an ambiguous
    word such as a shared first name resolves to the highest-ranked player. Exact name parts first, then close
    matches for voice-style typos."""
    ql = q.lower()
    out = [n for n in names if n.lower() in ql]                       # full names
    taken = {t for n in out for t in n.lower().split()}
    words = [w for w in re.findall(r"[a-z]+", ql) if len(w) > 3 and w not in STOP and w not in taken]
    for w in words:                                                    # any exact name part (first or last)
        hit = next((n for n in names if w in n.lower().split() and n not in out), None)
        if hit:
            out.append(hit)
            taken |= set(hit.lower().split())
    for w in [w for w in words if w not in taken]:                     # close matches (misheard names)
        best, score = None, 0.0
        for n in names:
            s_ = max(difflib.SequenceMatcher(None, w, t).ratio() for t in n.lower().split())
            if s_ > score:
                best, score = n, s_
        if score >= 0.8 and best not in out:
            out.append(best)
    return out


def _ranking_for(ctx, role):
    """Live ranking for the role on screen; submitted ranking for the other role."""
    if role == ctx["role"]:
        return ctx["pool"], "current settings" if not ctx["official"] else "submitted settings"
    other = ctx["players"][role]
    sub = other[other.official_rank.notna()].copy()
    sub["rank"], sub["score"] = sub.official_rank.astype(int), sub.official_score
    return sub.sort_values("rank"), "submitted settings"


def _profile(r, role, where):
    rate = "Strike rate" if role == "bat" else "Economy"
    fmt = "{:.1f}" if role == "bat" else "{:.2f}"
    team = r.ipl_2026_team if r.ipl_2026_team != "None" else "no IPL 2026 squad"
    sub = f" (submitted rank #{int(r.official_rank)})" if r.get("official_rank") == r.get("official_rank") and r.get("official_rank") else ""
    lines = [f"**{r['name']}** · {r.country} · {team}",
             f"- Rank **#{int(r['rank'])}** under {where}{sub}, rating **{r.score:.2f}**",
             f"- {int(r.matches)} rated matches, {int(r.pn)} pressure balls",
             f"- Pressure value {r.p_rv100:+.1f} per 100 balls (normal {r.n_rv100:+.1f}); consistency {r.consistency:.2f}",
             f"- {rate} {fmt.format(r.pressure_rate)} under pressure vs {fmt.format(r.normal_rate)} normally (raw)",
             f"- Best pressure phase: {r.best_phase.lower()}"]
    if r.get("top10_share") == r.get("top10_share") and r.get("top10_share") is not None:
        lines.append(f"- Made the top 10 in {r.top10_share:.0%} of 1,000 resamples")
    return "\n".join(lines)


def _why(r, pool):
    parts = []
    for col, label in (("p_rv100", "pressure performance"), ("delta", "pressure vs normal"), ("consistency", "consistency")):
        pct = (pool[col] < r[col]).mean()
        parts.append(f"{label}: better than {pct:.0%} of eligible players")
    return "Why: " + "; ".join(parts) + "."


def _place(k):
    return f"{k}{'st' if k == 1 else 'nd' if k == 2 else 'rd' if k == 3 else 'th'} of 10"


def _area(r):
    return f"{r.role.lower()} in the {r.area}" if r.key in ("PP", "MID", "DEATH") else f"{r.role.lower()}: {r.area}"


def _verdict(r):
    return "weakness" if r.need else "strength"


def rr_answer(q, ctx):
    """RR questions: profile, a specific area, or which players fill RR's gaps. 1st of 10 = best."""
    p = ctx["rr_profile"]
    if re.search(r"fix|fill|solve|target|buy|sign|pick|who (can|could|should|would)|which .*(player|batter|bowler)", q):
        out = ["Players who fill RR's pressure gaps (best in that phase, current ranking):"]
        for r in p[p.need].itertuples():
            role = "bat" if r.role == "Batting" else "bowl"
            pool, _ = _ranking_for(ctx, role)
            if r.key in ("PP", "MID", "DEATH"):
                cand = pool[pool.best_phase == {"PP": "Powerplay", "MID": "Middle", "DEATH": "Death"}[r.key]]
            else:
                cand = pool[pool.pace_spin == r.key]
            names = ", ".join(f"{x['name']} (#{int(x['rank'])})" for _, x in cand.head(3).iterrows()) or "no eligible player"
            out.append(f"- **{_area(r).capitalize()}** ({_place(r.rr_rank_of_10)}): {names}")
        return "\n".join(out)
    rows = p
    if re.search(r"\bbat|batting|batter", q):
        rows = rows[rows.role == "Batting"]
    elif re.search(r"\bbowl|bowling|bowler", q):
        rows = rows[rows.role == "Bowling"]
    for k, key in (("powerplay", "PP"), ("power play", "PP"), ("middle", "MID"), ("death", "DEATH"), ("pace", "Pace"), ("spin", "Spin")):
        if k in q:
            rows = rows[rows.key == key]
            break
    if 0 < len(rows) <= 2:
        return "\n".join(f"RR {_area(r)}: **{_place(r.rr_rank_of_10)}**, a {_verdict(r)}. "
                         f"(IPL 2025-2026 under pressure; 1st of 10 is the best team.)" for r in rows.itertuples())
    strong = [r for r in p.itertuples() if not r.need]
    weak = [r for r in p.itertuples() if r.need]
    return ("RR under pressure, IPL 2025-2026 (1st of 10 = best team):\n\n**Weaknesses**\n"
            + "\n".join(f"- {_area(r).capitalize()}: {_place(r.rr_rank_of_10)}" for r in weak)
            + "\n\n**Strengths**\n" + "\n".join(f"- {_area(r).capitalize()}: {_place(r.rr_rank_of_10)}" for r in strong))



METHOD = {
    "pressure": ("A **pressure ball** is one where the result could swing the most. A win-probability model scores every "
                 "ball by how far the result could move on it (its leverage); the top 25% of balls are pressure balls. "
                 "So a death over in a one-sided game is not pressure, but a tight middle over can be."),
    "rating": ("The **rating** blends three things, each compared with other players in the same situation: "
               "pressure performance (60%), pressure vs the player's normal level (15%) and consistency (25%). "
               "Ball value counts runs plus the cost of wickets, adjusted for opposition, and small samples are pulled "
               "toward average. You can change the weights in the sidebar."),
    "eligibility": ("**Eligibility:** at least 100 pressure balls and 200 balls in total. Ratings use IPL matches and "
                    "T20Is between the 10 established nations. Nationality, current team and auction availability never "
                    "change a ranking (Unstop guidance)."),
    "fair": ("**Fair comparisons:** every ball is compared with what other players did in the same innings, phase and "
             "pressure level; opponent strength is adjusted; small samples are shrunk; matches against associate and "
             "A-team sides are left out of ratings."),
}

HELP = ("I answer from this dashboard's data only. Try:\n"
        "- *Who is the top batter?* · *Top 5 overseas bowlers*\n"
        "- *Where does Hazlewood rank?* · *How many matches has Rinku Singh played?*\n"
        "- *Compare Head and Rickelton* · *Why is Krunal Pandya ranked first?*\n"
        "- *Best death-overs bowlers* · *Top batters from Australia*\n"
        "- *What is a pressure ball?* · *How is the rating calculated?* · *Where are RR weak?*")


UNMATCHED = "I couldn't match that to the data."


def is_unmatched(text):
    """True when the data assistant could not answer, so an open-ended model may try."""
    return text.startswith(UNMATCHED) or text == HELP


def answer(question, ctx):
    q = (question or "").strip().lower()
    if not q:
        return HELP
    role = _role_in(q, ctx["role"])
    role_label = "Batters" if role == "bat" else "Bowlers"

    # ---- methodology questions
    if re.search(r"\bpressure ball|what is pressure|define pressure|leverage\b", q):
        return METHOD["pressure"]
    if re.search(r"how .*(rating|ranking|score).*(calculat|work|made)|methodolog|how do you rate", q):
        return METHOD["rating"]
    if re.search(r"eligib|minimum|qualif", q):
        return METHOD["eligibility"]
    if re.search(r"\bfair|opposition|associate", q):
        return METHOD["fair"]
    if re.search(r"\btest", q):
        t = ctx.get("tests")
        if t is not None:
            c = t.status.value_counts().to_dict()
            return f"{len(t)} automated checks: " + ", ".join(f"{v} {k}" for k, v in c.items()) + "."
    rr_team = re.search(r"\brr\b|rr's|rajasthan|royals|our (team|side|squad)", q)
    rr_player = bool(rr_team and re.search(r"\b(most|best|top|who)\b.*\b(batter|bowler|batsman|player|spinner|pacer)s?\b", q)
                     and not re.search(r"fix|fill|solve|target|buy|sign|pick|weak|struggl|strong", q))
    if not rr_player and re.search(r"\brr\b|rajasthan|royals|our (team|side|squad)", q) and ctx.get("rr_profile") is not None:
        rr = rr_answer(q, ctx)
        if rr:
            return rr

    pool, where = _ranking_for(ctx, role)
    other = "bowl" if role == "bat" else "bat"
    other_rank, _ = _ranking_for(ctx, other)
    rest = [n_ for r_ in ("bat", "bowl") for n_ in ctx["players"][r_].sort_values("matches", ascending=False).name]
    names_all = list(pool.sort_values("rank").name) + list(other_rank.name) + rest
    found = find_players(q, list(dict.fromkeys(names_all)))

    # ---- player questions
    if found and not rr_player:
        def locate(name):
            for r_ in ([role] + [x for x in ("bat", "bowl") if x != role]):
                pl, wh = _ranking_for(ctx, r_)
                hit = pl[pl.name == name]
                if len(hit):
                    return hit.iloc[0], r_, wh, pl
            return None, None, None, None

        if len(found) >= 2 or re.search(r"compare|\bvs\b|versus|better", q):
            if len(found) >= 2:
                rows = [locate(n) for n in found[:2]]
                if all(r[0] is not None for r in rows):
                    (a, ra, wa, _), (b, rb, wb, _) = rows
                    win = a if a.score >= b.score else b
                    return (f"**{a['name']}** #{int(a['rank'])} · rating {a.score:.2f} · {int(a.matches)} matches · "
                            f"pressure value {a.p_rv100:+.1f}\n\n"
                            f"**{b['name']}** #{int(b['rank'])} · rating {b.score:.2f} · {int(b.matches)} matches · "
                            f"pressure value {b.p_rv100:+.1f}\n\n"
                            f"On this data, **{win['name']}** rates higher under pressure."
                            + ("" if ra == rb else " (They are rated in different lists: one batting, one bowling.)"))
        r, r_role, wh, pl = locate(found[0])
        if r is None:
            return (f"**{found[0]}** is in the data but not in the eligible list under the current settings "
                    "(not enough pressure balls, or filtered out).")
        if re.search(r"\bmatches|games|played\b", q):
            return f"**{r['name']}** has played **{int(r.matches)}** rated matches ({int(r.pn)} pressure balls)."
        text = _profile(r, r_role, wh)
        if re.search(r"\bwhy|how come|reason", q):
            text += "\n\n" + _why(r, pl)
        return text

    # ---- list questions (top N, filtered)
    d = pool.copy()
    labels = []
    if rr_player:
        d, _ = d[d.ipl_2026_team == "Rajasthan Royals"], labels.append("at RR")
    if re.search(r"\boverseas|foreign\b", q):
        d, _ = d[d.overseas == "Yes"], labels.append("overseas")
    elif re.search(r"\bindian|india\b", q) and not re.search(r"from india", q):
        d, _ = d[d.overseas == "No"], labels.append("Indian")
    for c in sorted(set(ctx["players"][role].country), key=len, reverse=True):
        if c.lower() in q and c != "India":
            d, _ = d[d.country == c], labels.append(f"from {c}")
            break
    if re.search(r"from india", q):
        d, _ = d[d.country == "India"], labels.append("from India")
    for k, v in PHASES.items():
        if k in q:
            d, _ = d[d.best_phase == v], labels.append(f"best in the {v.lower()}")
            break
    # what "best" means: a specific measure if the question names one, otherwise the overall pressure rating
    bat = role == "bat"
    metrics = [
        (r"\beconom", None if bat else dict(key="pressure_rate", asc=True, label="economy under pressure",
                                            fmt=lambda x: f"{x.pressure_rate:.2f} (normal {x.normal_rate:.2f})")),
        (r"strike ?rate|\bsr\b|fastest|hitter", dict(key="pressure_rate", asc=False, label="strike rate under pressure",
                                                     fmt=lambda x: f"{x.pressure_rate:.1f} (normal {x.normal_rate:.1f})") if bat else None),
        (r"wicket", None if bat else dict(key="pw", asc=False, label="wickets under pressure",
                                          fmt=lambda x: f"{int(x.pw)} in {int(x.pn)} pressure balls")),
        (r"consisten|reliab", dict(key="consistency", asc=False, label="consistency",
                                   fmt=lambda x: f"above par in {x.consistency * 100:.0f}% of pressure matches")),
        (r"impact|pressure value|runs added", dict(key="p_rv100", asc=False, label="pressure value",
                                                    fmt=lambda x: f"{x.p_rv100:+.1f} per 100 pressure balls")),
    ]
    metric = next((m for rx, m in metrics if m and re.search(rx, q)), None)
    if metric:
        d = d.sort_values(metric["key"], ascending=metric["asc"], kind="stable")
    asks_list = re.search(r"\btop\s*\d|\b(batters|bowlers|batsmen|players|spinners|pacers|list|all|ranking|rankings)\b", q)
    asks_best = re.search(r"\b(best|top|number one|no\.? ?1|first|greatest|leader|most|highest|lowest|tightest|cheapest)\b", q)
    if asks_best and not asks_list and len(d):                 # one player: answer with that player, not a list
        r = d.iloc[0]
        what = metric["label"] if metric else "pressure rating"
        quals = [re.sub(r"^best in the ", "in the ", l) for l in labels]
        lead = (f"The best {'batter' if bat else 'bowler'}{(' ' + ' '.join(quals)) if quals else ''} by **{what}** is **{r['name']}**"
                + (f": {metric['fmt'](r)}." if metric else f", rated {r.score:.2f}."))
        nxt = ", ".join(f"{x['name']} ({metric['fmt'](x).split(' (')[0]})" if metric else f"{x['name']} ({x.score:.2f})"
                        for _, x in d.iloc[1:3].iterrows())
        return lead + "\n\n" + _profile(r, role, where) + (f"\n\nNext best: {nxt}." if nxt else "")
    if re.search(r"\btop|best|number one|no\.? ?1|first|leader|rank|who", q) or labels or metric:
        n = _top_n(q)
        head = (f"Top {n} {role_label.lower()}" + (" " + " ".join(labels) if labels else "")
                + (f" by {metric['label']}" if metric else "") + f" ({where}):")
        if metric:
            return head + "\n" + "\n".join(f"{i + 1}. **{x['name']}** · {x.country} · {metric['fmt'](x)}"
                                              for i, (_, x) in enumerate(d.head(n).iterrows()))
        return head + "\n" + _fmt_rank_list(d, n, role_label)
    return UNMATCHED + "\n\n" + HELP

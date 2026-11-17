"""Halla BOL: Pressure Ratings dashboard (Streamlit).

Run locally:   .venv/bin/streamlit run app.py
Data comes from output/dashboard/ (built by src/s09_dashboard_data.py, part of run_all.sh).
Presentation lives in dashboard_ui.py; this file holds data loading, the live rating and the page layout.
"""
import json
import re
from pathlib import Path

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

import dashboard_ui as ui
import sys
sys.path.insert(0, str(Path(__file__).parent / "src"))
import retention   # noqa: E402  IPL 2027 retention records (display metadata, never used in scoring)

ROOT = Path(__file__).parent
OUT = ROOT / "output"
DASH = OUT / "dashboard"
TIE_GAP = 0.01

st.set_page_config(page_title="Halla BOL · Pressure Ratings", page_icon="🏏", layout="wide",
                   initial_sidebar_state="expanded")
ui.inject_css()


def password_gate():
    """Private access when hosted: set HB_PASSWORD on the host. Locally (no HB_PASSWORD) the app opens directly."""
    import hmac
    import os
    secret = os.environ.get("HB_PASSWORD", "")
    if not secret or st.session_state.get("hb_auth"):
        return
    _, mid, _ = st.columns([1, 1.1, 1])
    with mid:
        ui.html('<div style="height:12vh"></div>')
        ui.brand_card("Private preview", "This dashboard uses Rajasthan Royals proprietary data. Enter the access password.")
        with st.form("hb_login", border=False):
            pw = st.text_input("Password", type="password")
            if st.form_submit_button("Open dashboard", type="primary", width="stretch"):
                if hmac.compare_digest(pw.encode(), secret.encode()):
                    st.session_state["hb_auth"] = True
                    st.rerun()
                st.error("Wrong password. Try again, or ask the dashboard owner for access.")
    st.stop()


password_gate()


# ------------------------------------------------------------------ data (unchanged logic)
@st.cache_data
def load():
    players = {r: pd.read_parquet(DASH / f"players_{r}.parquet") for r in ("bat", "bowl")}
    seasons = {r: pd.read_parquet(DASH / f"seasons_{r}.parquet") for r in ("bat", "bowl")}
    seasons["matches"] = {r: pd.read_parquet(DASH / f"matches_{r}.parquet") for r in ("bat", "bowl")}
    grid = pd.read_parquet(DASH / "leverage_grid.parquet")
    meta = json.loads((DASH / "meta.json").read_text())
    extra = {}
    for name in ("rr_profile", "rr_squad_pressure", "rr_fit_bat", "rr_fit_bowl", "pressure_validation",
                 "pressure_validation_stratified", "split_half", "sensitivity", "test_results", "wpa_crosscheck"):
        f = OUT / f"{name}.csv"
        if f.exists():
            extra[name] = pd.read_csv(f, keep_default_na=False) if name == "test_results" else pd.read_csv(f)
    for r in ("bat", "bowl"):     # bootstrap rank ranges (1,000 resamples), same file the web build uses
        f = OUT / f"reliability_{r}.csv"
        if f.exists():
            extra[f"reliability_{r}"] = pd.read_csv(f)[["pid", "rank_median", "rank_lo", "rank_hi", "top10_share", "top20_share"]]
    return players, seasons, grid, meta, extra


players, seasons, grid, meta, extra = load()


def retention_key():
    f = retention.FILE
    return str(f), (f.stat().st_mtime if f.exists() else 0.0)


@st.cache_data(show_spinner=False)
def load_retention(key):
    """{player_id: status} from data/retention_ipl2027.csv. The key holds the file's path and modified time,
    so an updated file is picked up on the next interaction without restarting the dashboard."""
    return retention.status_map(key[0])
OFF = meta["official"]


def zscore(s):
    return (s - s.mean()) / s.std()


def tiebreak(df):
    """Same rule as the pipeline: ratings within 0.01 ordered by bootstrap top-10 share."""
    order = list(df.index)
    share = df.top10_share.fillna(0)
    changed = True
    while changed:
        changed = False
        for i in range(len(order) - 1):
            a, c = order[i], order[i + 1]
            if abs(df.at[a, "score"] - df.at[c, "score"]) < TIE_GAP and share[a] < share[c]:
                order[i], order[i + 1] = c, a
                changed = True
    return df.loc[order]


# ------------------------------------------------------------------ sidebar
DEFAULTS = {"w_p": int(OFF["W_PRESSURE"] * 100), "w_d": int(OFF["W_DELTA"] * 100), "w_c": int(OFF["W_CONSISTENCY"] * 100),
            "min_p": OFF["MIN_P_BALLS"], "min_b": OFF["MIN_ALL_BALLS"], "since": OFF["RECENT_FROM"]}
for k, v in DEFAULTS.items():
    st.session_state.setdefault(k, v)
FILTER_DEFAULTS = {"seasons_sel": "All", "competition": "All"}          # change the ratings -> "Custom settings"
VIEW_FILTERS = {"ptype_sel": "All", "hand_sel": "All", "arm_sel": "All", "btype_sel": "All", "pace_sel": "All", "phase_sel": "All", "ret_sel": "All", "search_q": ""}   # countries: one checkbox each (cty_<name>)
for _k, _v in VIEW_FILTERS.items():
    st.session_state.setdefault(_k, _v)
for k, v in {"min_ipl": 0, "top_n": 10, "view": "Chart", **FILTER_DEFAULTS}.items():
    st.session_state.setdefault(k, v)
# role lives in the URL (?role=Bowlers) so a full page reload keeps it
_qp_role = st.query_params.get("role", "Batters")
st.session_state.setdefault("role", _qp_role if _qp_role in ("Batters", "Bowlers") else "Batters")
first_load = not st.session_state.get("_loaded", False)
st.session_state["_loaded"] = True
if first_load:
    ui.loader()
    ui.entrance()


def switch_role():
    """Switching Batters/Bowlers reloads the whole page: filters, tab and scroll start fresh."""
    st.query_params["role"] = st.session_state.get("role") or "Batters"
    st.session_state["_reload"] = True


def reset():
    for k, v in {**DEFAULTS, **FILTER_DEFAULTS, **VIEW_FILTERS}.items():
        st.session_state[k] = v
    clear_countries()


def clear_countries():
    for c in COUNTRIES:
        st.session_state[f"cty_{c}"] = False


def select_all_countries():
    for c in COUNTRIES:
        st.session_state[f"cty_{c}"] = True


sb = st.sidebar
with sb:
    ui.brand()
    role_label = st.segmented_control("Rankings for", ["Batters", "Bowlers"], key="role", on_change=switch_role,
                                      label_visibility="collapsed", width="stretch") or "Batters"
if st.session_state.pop("_reload", False):
    ui.reload_page()
    st.stop()
role = "bat" if role_label == "Batters" else "bowl"
P = players[role].set_index("pid")

with sb.expander("Rating weights", expanded=True, icon=":material/tune:"):
    for _k, _lab, _help in (("w_p", "Pressure Performance", "Runs added on pressure balls, compared with other players in the same situation"),
                            ("w_d", "Pressure vs Normal Level", "How much better or worse the player is under pressure than in normal situations"),
                            ("w_c", "Consistency", "Share of pressure matches where the player beat the average for that situation")):
        ui.slider_row(_lab, st.session_state[_k], _help)
        st.slider(_lab, 0, 100, key=_k, help=_help, label_visibility="collapsed")
    w_p, w_d, w_c = st.session_state.w_p, st.session_state.w_d, st.session_state.w_c
    tot = w_p + w_d + w_c
    if tot == 0:
        st.caption("All weights are at zero. Ranking by pressure performance only.")
        w_p, tot = 100, 100
    ui.html(f'<div class="hb-weights"><span>Pressure <b>{w_p/tot:.0%}</b></span><span>Vs normal <b>{w_d/tot:.0%}</b></span>'
            f'<span>Consistency <b>{w_c/tot:.0%}</b></span></div>')

with sb.expander("Eligibility", expanded=True, icon=":material/rule:"):
    ui.slider_row("Minimum Pressure Balls", st.session_state.min_p)
    min_p = st.slider("Minimum Pressure Balls", meta["pool_min_pressure_balls"], 400, step=10, key="min_p", label_visibility="collapsed")
    ui.slider_row("Minimum Total Balls", st.session_state.min_b)
    min_b = st.slider("Minimum Total Balls", 0, 1500, step=50, key="min_b", label_visibility="collapsed")
    since = st.selectbox("Played In or After", [2022, 2023, 2024, 2025, 2026], key="since")

official = ((w_p, w_d, w_c, min_p, min_b, since) == tuple(DEFAULTS.values())
            and all(st.session_state[k] == v for k, v in FILTER_DEFAULTS.items()))
sb.button("Reset to submitted settings", on_click=reset, disabled=official, width="stretch", icon=":material/restart_alt:")

with sb.expander("More filters", expanded=False, icon=":material/filter_list:"):
    # Batting hand (batters) and pace or spin (bowlers) sit in the main filter row; the detailed style stays here.
    styles = (st.multiselect("Bowling Style", sorted(P["style"].dropna().unique()), placeholder="All styles")
              if role == "bowl" else [])
    ui.slider_row("Minimum Share of Balls in IPL", f"{st.session_state.min_ipl}%")
    min_ipl = st.slider("Minimum Share of Balls in IPL", 0, 100, step=10, format="%d%%", key="min_ipl", label_visibility="collapsed")
with sb.expander("Display", expanded=False, icon=":material/view_list:"):
    ui.slider_row("Players in Chart", st.session_state.top_n)
    top_n = st.slider("Players in Chart", 5, 50, key="top_n", label_visibility="collapsed")

# ------------------------------------------------------------------ filter bar: seasons + competition
@st.cache_data
def all_countries():
    """Every national side in the data pack (A-teams folded into their country) plus any country in the ratings.
    Read from output/dashboard/countries.json (written by s09) so the hosted app needs no raw data-pack files."""
    teams = set(json.loads((DASH / "countries.json").read_text()))
    for r in ("bat", "bowl"):
        teams |= set(players[r].country)
    return sorted(teams)


SEASON_OPTS = {"All": (2022, 2026), "2025-2026": (2025, 2026), "2024-2026": (2024, 2026),
               "2026": (2026, 2026), "2025": (2025, 2025), "2024": (2024, 2024), "2023": (2023, 2023), "2022": (2022, 2022)}
COMP_OPTS = {"All": "All competitions", "IPL": "Domestic (IPL)", "T20I": "International (T20I)"}
head_slot = st.empty()
with st.container(key="hb_filterbar"):
    s1, s2, f1, f2 = st.columns([2.6, 0.55, 1.35, 1.5], gap="small", vertical_alignment="center")
    with s1:
        st.text_input("Search player", key="search_q", label_visibility="collapsed",
                      placeholder="Search player, or tap the mic and say a name")
    with s2:
        ui.voice_search_button()
    with f1:
        st.selectbox("Seasons", list(SEASON_OPTS), key="seasons_sel", label_visibility="collapsed",
                     format_func=lambda o: "All seasons" if o == "All" else f"Seasons {o}" if "-" in o else f"Season {o}")
    with f2:
        st.selectbox("Competition", list(COMP_OPTS), key="competition", label_visibility="collapsed",
                     format_func=lambda o: COMP_OPTS[o])

sel_seasons, sel_comp = st.session_state.seasons_sel, st.session_state.competition


def rerate(P, M, seasons, comp, sh, prior, role):
    """Re-rate from match-level rows for a season / competition subset. Same formulas and shrinkage as the pipeline."""
    lo, hi = SEASON_OPTS[seasons]
    m = M[M.season.between(lo, hi)]
    if comp != "All":
        m = m[m.competition == comp]
    a = m.groupby("pid")[["pn", "pv", "nn", "nv", "pr", "nr", "pw", "pwpa", "ipl_n", "pl", "nl", "pq", "pwin"]].sum()
    a["matches"] = m.groupby("pid").size()
    a["last_season"] = m.groupby("pid").season.max()
    a = a[(a.pn > 0) & (a.nn > 0)]
    q = pd.DataFrame(index=a.index)
    q["pn"], q["nn"], q["balls"], q["pw"] = a.pn, a.nn, a.pn + a.nn, a.pw
    q["p_rv100"] = 100 * a.pv / (a.pn + sh["kp"])
    q["n_rv100"] = 100 * a.nv / (a.nn + sh["kn"])
    q["delta"] = q.p_rv100 - q.n_rv100
    q["consistency"] = (a.pwin + sh["league"] * prior) / (a.pq + prior)
    q["pressure_wpa100"] = 100 * a.pwpa / a.pn
    q["ipl_share"] = a.ipl_n / q.balls
    if role == "bat":
        q["pressure_rate"], q["normal_rate"] = 100 * a.pr / a.pn, 100 * a.nr / a.nn
    else:                                   # economy = runs charged per 6 legal balls (wides/no-balls are not legal balls)
        q["pressure_rate"], q["normal_rate"] = 6 * a.pr / a.pl, 6 * a.nr / a.nl
    q["matches"], q["last_season"] = a.matches, a.last_season
    keep = [c for c in P.columns if c not in q.columns]
    return P[keep].join(q, how="inner")


if (sel_seasons, sel_comp) != ("All", "All"):
    P = rerate(P, seasons["matches"][role], sel_seasons, sel_comp, meta["shrinkage"][role], meta["consistency_prior"], role)

# ------------------------------------------------------------------ rating (live, unchanged logic)
elig = (P.pn >= min_p) & (P.balls >= min_b) & (P.last_season >= since)
pool = P[elig].copy()
pool["score"] = (w_p / tot) * zscore(pool.p_rv100) + (w_d / tot) * zscore(pool.delta) + (w_c / tot) * zscore(pool.consistency)
pool = tiebreak(pool.sort_values("score", ascending=False))
# Retention is attached only after scoring and ranking, so it can never change a rating or an overall rank.
pool["retention_status"] = pool.index.map(load_retention(retention_key())).fillna(retention.PENDING)
pool["rank"] = np.arange(1, len(pool) + 1)

m = pd.Series(True, index=pool.index)
ss = st.session_state
COUNTRIES = all_countries()
chosen_countries = [c for c in COUNTRIES if ss.get(f"cty_{c}")]
if chosen_countries and len(chosen_countries) < len(COUNTRIES): m &= pool.country.isin(chosen_countries)
if ss.ptype_sel == "Indian": m &= pool.overseas == "No"
if ss.ptype_sel == "Overseas": m &= pool.overseas == "Yes"
if role == "bat" and ss.hand_sel != "All": m &= pool["style"] == ss.hand_sel
if role == "bowl" and ss.pace_sel != "All": m &= pool.pace_spin == ss.pace_sel
if role == "bowl" and ss.arm_sel != "All":
    m &= pool["style"].fillna("").str.contains(ss.arm_sel, case=False, regex=False)
if role == "bat" and ss.btype_sel != "All": m &= pool.bat_role == ss.btype_sel
if styles: m &= pool["style"].isin(styles)
if ss.phase_sel != "All": m &= pool.best_phase == ss.phase_sel
if ss.ret_sel != "All": m &= pool.retention_status == ss.ret_sel
m &= pool.ipl_share * 100 >= min_ipl
search = ss.search_q.strip()
fuzzy_note = None
if search:
    hit = pool.name.str.contains(search, case=False, regex=False)
    if not (hit & m).any():   # voice input often mishears names: fall back to the closest-sounding names
        import difflib
        def _sim(name):
            q = search.lower()
            return max([difflib.SequenceMatcher(None, q, name.lower()).ratio()]
                       + [difflib.SequenceMatcher(None, q, t).ratio() for t in name.lower().split()])
        sc = pool.name.map(_sim)
        hit = sc >= 0.72
        if (hit & m).any():
            fuzzy_note = f'No exact match for "{search}". Showing the closest names.'
    m &= hit
view = pool[m].copy()
view["rank_in_view"] = np.arange(1, len(view) + 1)
view["player_type"] = np.where(view.overseas == "Yes", "Overseas", "Indian")
filtered = len(view) < len(pool)

RATE = "Strike rate" if role == "bat" else "Economy"
RATE_FMT = ".1f" if role == "bat" else ".2f"
COLS = {"rank": "Rank", "rank_in_view": "Filtered rank", "name": "Player", "country": "Country",
        "ipl_2026_team": "IPL 2026 team", "retention_status": "IPL 2027 retention", "style": "Hand" if role == "bat" else "Style", "best_phase": "Best phase",
        "matches": "Matches", "pn": "Pressure balls", "pressure_rate": f"{RATE} (pressure)", "normal_rate": f"{RATE} (normal)",
        "pw": "Dismissals" if role == "bat" else "Wickets", "p_rv100": "Pressure value", "n_rv100": "Normal value",
        "delta": "Pressure vs normal", "consistency": "Consistency", "pressure_wpa100": "Win probability added",
        "score": "Rating", "official_rank": "Submitted rank", "top10_share": "Top-10 share"}


def shown(df):
    """Rows for the chart and leaderboard: every player keeps the overall rank, even when filtered or searched."""
    d = df.copy()
    d["overall_rank"] = d["rank"]
    return d


def list_title(n, label):
    """'Top N' only when nothing narrows the list; a search or filter never turns someone into No. 1."""
    one = label if n != 1 else label[:-1]
    if search:
        return "Search result" if n == 1 else f"Search results: {n} {one.lower()}"
    if filtered:
        return f"{n} {one.lower()} in your filters"
    return f"Top {n} {one.lower()}"


RANK_NOTE = ("Numbers are each player's overall rank among all eligible players." if filtered
             else "Player rankings based on the selected weights and filters.")


def table(df):
    t = df[list(COLS)].rename(columns=COLS)
    if not filtered or search:          # a search shows the real rank only
        t = t.drop(columns=["Filtered rank"])
    num = lambda f, h=None: st.column_config.NumberColumn(format=f, help=h)
    return st.dataframe(
        t, hide_index=True, width="stretch", height=min(38 * len(t) + 40, 560),
        column_config={
            "Rank": num("%d"), "Filtered rank": num("%d"), "Pressure balls": num("%d"),
            "Matches": num("%d", "Rated matches the player " + ("batted in" if role == "bat" else "bowled in")
                           + ": IPL and T20Is between established nations, 2022-2026"),
            "Consistency": st.column_config.ProgressColumn(format="%.2f", min_value=0, max_value=1,
                                                           help="Share of pressure matches where the player beat the average for that situation"),
            "Top-10 share": st.column_config.ProgressColumn(format="percent", min_value=0, max_value=1,
                                                            help="How often the player made the top 10 in 1,000 resamples"),
            "Rating": num("%.2f"),
            f"{RATE} (pressure)": num("%.1f" if role == "bat" else "%.2f"),
            f"{RATE} (normal)": num("%.1f" if role == "bat" else "%.2f"),
            "Pressure value": num("%+.1f", "Runs added per 100 pressure balls, compared with other players in the same situation"),
            "Normal value": num("%+.1f", "Runs added per 100 normal balls, compared with other players in the same situation"),
            "Pressure vs normal": num("%+.1f"),
            "Win probability added": num("%+.2f", "Win-probability points added per 100 pressure balls"),
            "Submitted rank": num("%d"),
        })


# ------------------------------------------------------------------ header + KPIs
_ctx_comp = {"All": "IPL & T20I", "IPL": "IPL", "T20I": "T20I"}[sel_comp]
_ctx_years = "2022-2026" if sel_seasons == "All" else sel_seasons
with head_slot.container():
    ui.header("Pressure Ratings", role_label, f"See how {role_label.lower()} perform when the game gets tight.",
              f"{_ctx_comp} · {_ctx_years}", official)
sub_top = set(P.index[P.official_rank <= 10])
overlap = len(sub_top & set(pool.index[:10]))
ui.kpis([
    {"label": "Eligible players", "value": len(pool), "sub": f"{min_p}+ pressure balls · since {since}", "tone": "pink", "icon": "users"},
    {"label": "Players shown", "value": len(view), "sub": "after your filters" if filtered else "no filters on", "tone": "blue", "icon": "eye"},
    {"label": "Same as submitted top 10", "value": overlap, "unit": "/ 10",
     "sub": "matches the report" if overlap == 10 else "differs from the report",
     "tone": "green" if overlap == 10 else "amber", "icon": "check" if overlap == 10 else "alert",
     "help": "How many players in the current top 10 are also in the submitted top 10"},
    {"label": "Pressure balls", "value": f"Top {meta['pressure_q']:.0%}", "sub": "biggest swings in win chance", "tone": "purple", "icon": "bolt",
     "help": f"A pressure ball is one where the result could swing the most: the top {meta['pressure_q']:.0%} of all balls (leverage {meta['threshold']:.2f} or more)"},
])

def rankings_controls():
    """View + separate filters (players, country, phase, team) + bar colour. Always shown, even with no results."""
    with st.container(key="hb_controls"):
        v1, v2, vh, vx, v3, v4, v5 = st.columns([1.0, 1.0, 1.0, 1.0, 1.05, 1.0, 1.25], gap="small", vertical_alignment="center")
        with v1:
            view_mode = st.selectbox("View", ["Chart", "Leaderboard"], key="view", label_visibility="collapsed",
                                     format_func=lambda v: f"{v} view")
        with v2:
            st.selectbox("Player Type", ["All", "Indian", "Overseas"], key="ptype_sel", label_visibility="collapsed",
                         format_func=lambda o: "All players" if o == "All" else f"{o} players")
        with vh:
            if role == "bat":
                st.selectbox("Batting Hand", ["All", "Left-handed", "Right-handed"], key="hand_sel", label_visibility="collapsed",
                             format_func=lambda o: "Both hands" if o == "All" else o)
            else:
                st.selectbox("Pace or Spin", ["All", "Pace", "Spin"], key="pace_sel", label_visibility="collapsed",
                             format_func=lambda o: "Pace and spin" if o == "All" else o)
        with vx:
            if role == "bat":
                st.selectbox("Batter Type", ["All", "Wicket-keeper", "Pure batter"], key="btype_sel", label_visibility="collapsed",
                             format_func=lambda o: {"All": "All batters", "Wicket-keeper": "Wicket-keepers", "Pure batter": "Pure batters"}[o])
            else:
                st.selectbox("Bowling Arm", ["All", "Right-arm", "Left-arm"], key="arm_sel", label_visibility="collapsed",
                             format_func=lambda o: "Both arms" if o == "All" else o)
        with v3:
            n = len(chosen_countries)
            label = ("All countries" if n in (0, len(COUNTRIES)) else chosen_countries[0] if n == 1
                     else f"{chosen_countries[0]} +{n - 1}")
            with st.container(key="hb_cty"):
                with st.popover(label, width="stretch", key="countries_pop"):
                    a, b = st.columns(2)
                    a.button("Select all", on_click=select_all_countries, key="countries_all_btn", width="stretch")
                    b.button("Clear", on_click=clear_countries, key="countries_clear_btn", width="stretch")
                    with st.container(height=300, border=False, key="hb_cty_list"):
                        for c in COUNTRIES:
                            st.checkbox(c, key=f"cty_{c}")
        with v4:
            st.selectbox("Best Phase", ["All", "Powerplay", "Middle", "Death", "Mixed"], key="phase_sel",
                         label_visibility="collapsed",
                         format_func=lambda o: "All phases" if o == "All" else f"Best in {o.lower()}" if o != "Mixed" else "Mixed phases")
        with v5:
            st.selectbox("Retention Status", ["All"] + retention.STATUSES, key="ret_sel", label_visibility="collapsed",
                         format_func=lambda o: "Retention: all players" if o == "All" else o,
                         help="IPL 2027 retention. Every player is Pending / Unknown until the official lists are loaded. "
                              "Filters the list shown only; ratings never change.")
    return view_mode


TAB_NAMES = ["Rankings", "Player Profile", "Methodology and Tests", "How Sure Are We?", "Pressure vs Normal",
             "Where Pressure Lives", "RR Squad Lens", "RR Auction Board"]          # same order as the web dashboard
T = dict(zip(TAB_NAMES, st.tabs(TAB_NAMES)))

# ------------------------------------------------------------------ 1. rankings
with T["Rankings"]:
    if view.empty:
        ui.section("No players match", "Change a filter above, or lower the eligibility limits in the sidebar.")
        rankings_controls()
        if ss.ret_sel != "All" and (pool.retention_status == retention.PENDING).all():
            ui.note("IPL 2027 retention lists have not been loaded yet, so every player is <b>Pending / Unknown</b>. "
                    "Choose <b>Retention: all players</b> to see everyone.")
        _missing = [c for c in chosen_countries if c not in set(P.country)]
        if chosen_countries and len(_missing) == len(chosen_countries):
            ui.note(f"No rated {role_label.lower()} from {', '.join(_missing)}. Ratings use IPL matches and T20Is between the 10 "
                    "established nations, so players who only appear in associate or A-team matches are not rated.")
    else:
        _n = min(top_n, len(view))
        ui.section(list_title(_n, role_label), RANK_NOTE)
        if fuzzy_note:
            ui.note(fuzzy_note)
        view_mode = rankings_controls()
        if view_mode == "Chart":
            fig = ui.ranking_chart(shown(view.head(top_n)), rate_label=f"{RATE} under pressure", rate_fmt=RATE_FMT)
            st.plotly_chart(fig, width="stretch", config={"displayModeBar": False, "responsive": True})
        else:
            ui.leaderboard(shown(view.head(top_n)))

        ui.section("Full table", "Every eligible player in your current view. Select a column header to sort.", space=True)
        table(view)
        c1, c2 = st.columns([3, 1], vertical_alignment="center")
        with c1:
            ui.note("<b>Rank</b> is the position among all eligible players; <b>Filtered rank</b> is the position inside "
                    "your filters. Values are adjusted for match situation and opposition and shrunk for small samples. "
                    "Raw strike rate and economy are shown for reference.")
        with c2:
            st.download_button("Download table (CSV)", view[list(COLS)].rename(columns=COLS).to_csv(index=False),
                               file_name=f"halla_bol_pressure_{role}.csv", mime="text/csv", width="stretch",
                               icon=":material/download:")

# ------------------------------------------------------------------ 2. scatter + matrix
with T["Pressure vs Normal"]:
    if view.empty:
        ui.section("No players match", "Loosen a filter or lower the eligibility limits in the sidebar.")
    else:
        v = view.assign(group=np.where(view["rank"] <= top_n, f"Top {top_n}", "Others"))
        cmap = {f"Top {top_n}": ui.PINK, "Others": ui.FADED}
        hover = {"group": False, "country": True, "pn": True, "name": False}
        a, b = st.columns(2, gap="medium")
        with a:
            ui.section("Pressure vs normal level", "Players above the dashed line do better under pressure than in normal situations.")
            f = px.scatter(v, x="n_rv100", y="p_rv100", size="pn", color="group", hover_name="name", hover_data=hover,
                           color_discrete_map=cmap, size_max=22, category_orders={"group": [f"Top {top_n}", "Others"]},
                           labels={"n_rv100": "Normal situations · value per 100 balls",
                                   "p_rv100": "Pressure · value per 100 balls", "pn": "Pressure balls", "country": "Country"})
            lo, hi = min(v.n_rv100.min(), v.p_rv100.min()) - 2, max(v.n_rv100.max(), v.p_rv100.max()) + 2
            f.add_trace(go.Scatter(x=[lo, hi], y=[lo, hi], mode="lines", line=dict(dash="dash", color=ui.INK_SOFT, width=1),
                                   name="Same as normal", hoverinfo="skip"))
            f.update_traces(marker=dict(line=dict(width=0)), selector=dict(mode="markers"))
            st.plotly_chart(ui.style_fig(f, height=470), width="stretch", config={"displayModeBar": False})
        with b:
            ui.section("Reliability vs impact", "Top right: players who add the most runs and do it most often.")
            f = px.scatter(v, x="consistency", y="p_rv100", size="pn", color="group", hover_name="name", hover_data=hover,
                           color_discrete_map=cmap, size_max=22, category_orders={"group": [f"Top {top_n}", "Others"]},
                           labels={"consistency": "Reliability · share of pressure matches beating the average",
                                   "p_rv100": "Impact · pressure value per 100 balls", "pn": "Pressure balls", "country": "Country"})
            f.add_vline(x=pool.consistency.median(), line_dash="dot", line_color=ui.FADED)
            f.add_hline(y=pool.p_rv100.median(), line_dash="dot", line_color=ui.FADED)
            for x, y, t, xa, ya in ((1, 1, "Reliable match-winners", "right", "top"), (0, 1, "High impact, volatile", "left", "top"),
                                    (1, 0, "Steady, lower impact", "right", "bottom"), (0, 0, "Struggles under pressure", "left", "bottom")):
                f.add_annotation(xref="paper", yref="paper", x=x, y=y, text=t, showarrow=False, xanchor=xa, yanchor=ya,
                                 font=dict(size=11, color=ui.PINK_DEEP if t.startswith("Reliable") else ui.MUTED))
            f.update_traces(marker=dict(line=dict(width=0)), selector=dict(mode="markers"))
            st.plotly_chart(ui.style_fig(f, height=470), width="stretch", config={"displayModeBar": False})
        ui.note("Dot size shows the number of pressure balls. Dotted lines mark the median player.")

# ------------------------------------------------------------------ 3. player profile
with T["Player Profile"]:
    names = (view if not view.empty else pool).sort_values("rank")
    if names.empty:
        ui.section("No eligible players", "Lower the eligibility limits in the sidebar to see players.")
    else:
        pick = st.selectbox("Player", names.index, format_func=lambda i: f"{int(names.at[i, 'rank'])}. {names.at[i, 'name']}")
        x = pool.loc[pick]
        ui.player_head(x["name"], [f"#{int(x['rank'])}", x.country, x.ipl_2026_team if x.ipl_2026_team != "None" else "No IPL 2026 squad",
                                   x["style"], f"Best in the {x.best_phase.lower()}" if x.best_phase != "Mixed" else "No single best phase"])
        ui.html(f'<div class="hb-note hb-meta">Seasons {x.first_season}-{x.last_season} · {int(x.matches)} rated matches · '
                f'{x.ipl_share:.0%} of balls in the IPL</div>')
        rate_txt = (f"{x.pressure_rate:.1f} / {x.normal_rate:.1f}" if role == "bat" else f"{x.pressure_rate:.2f} / {x.normal_rate:.2f}")
        ui.kpis([
            {"label": "Rating", "value": f"{x.score:.2f}", "accent": True,
             "sub": "submitted rank #" + str(int(x.official_rank)) if not pd.isna(x.official_rank) else "not in the submitted pool"},
            {"label": "Pressure balls", "value": int(x.pn), "sub": f"{int(x.pw)} {'dismissals' if role == 'bat' else 'wickets'}"},
            {"label": f"{RATE} · pressure / normal", "value": rate_txt, "sub": "raw, not adjusted"},
            {"label": "Pressure value", "value": f"{x.p_rv100:+.1f}", "sub": f"usual {x.n_rv100:+.1f} per 100 balls",
             "help": "Runs added per 100 pressure balls compared with others in the same situation"},
            {"label": "Top-10 share", "value": "n/a" if pd.isna(x.top10_share) else f"{x.top10_share:.0%}",
             "sub": "of 1,000 resamples", "help": "How often the player made the top 10 when matches were resampled"},
        ])
        a, b = st.columns(2, gap="medium")
        with a:
            ui.section("Pressure value by phase", "Runs added per 100 pressure balls. Labels show how many balls each value is based on.")
            ph = pd.DataFrame({"Phase": ["Powerplay", "Middle overs", "Death overs"],
                               "Value": [x.pp_value, x.mid_value, x.death_value],
                               "Balls": [int(x.pp_balls), int(x.mid_balls), int(x.death_balls)]})
            f = go.Figure(go.Bar(x=ph.Phase, y=ph.Value, marker_color=[ui.PINK if (v or 0) >= 0 else ui.FADED for v in ph.Value],
                                 text=[f"{b} balls" for b in ph.Balls], textposition="outside", cliponaxis=False,
                                 hovertemplate="%{x}: %{y:+.1f} per 100 balls<extra></extra>"))
            f.add_hline(y=0, line_color=ui.LINE)
            st.plotly_chart(ui.style_fig(f, height=340, legend=False), width="stretch", config={"displayModeBar": False})
        with b:
            ui.section("Season by season", "Pressure and normal value per 100 balls.")
            s = seasons[role][seasons[role].pid == pick]
            f = go.Figure()
            f.add_trace(go.Scatter(x=s.season, y=s.pressure_value, name="Pressure", mode="lines+markers",
                                   line=dict(color=ui.PINK, width=2.5), marker=dict(size=8), customdata=s.pn,
                                   hovertemplate="%{x}: %{y:+.1f} (%{customdata} pressure balls)<extra>Pressure</extra>"))
            f.add_trace(go.Scatter(x=s.season, y=s.normal_value, name="Normal", mode="lines+markers",
                                   line=dict(color=ui.BLUE, width=1.5, dash="dot"), marker=dict(size=6),
                                   hovertemplate="%{x}: %{y:+.1f}<extra>Normal</extra>"))
            f.add_hline(y=0, line_color=ui.LINE)
            f.update_xaxes(dtick=1)
            st.plotly_chart(ui.style_fig(f, height=340), width="stretch", config={"displayModeBar": False})
        if not pd.isna(x.score_lo):
            ui.note(f"Submitted rating {x.official_score:.2f}. In 90% of resampled versions of the data, it falls between {x.score_lo:.2f} and {x.score_hi:.2f}.")

# ------------------------------------------------------------------ 4. pressure explorer
with T["Where Pressure Lives"]:
    a, b = st.columns([1, 3], gap="large")
    with a:
        ui.section("Where pressure lives", "Each cell shows one over at one score of wickets lost.")
        inn = st.selectbox("Innings", [1, 2], index=1, format_func=lambda i: "Setting (1st innings)" if i == 1 else "Chasing (2nd innings)")
        metric = st.selectbox("Show", ["leverage", "pressure_share"], index=0,
                              format_func=lambda s: "Leverage" if s == "leverage" else "Share of pressure balls")
        ui.note(f"A <b>pressure ball</b> is one whose possible swing in win probability is in the top "
                f"{meta['pressure_q']:.0%} of all balls (leverage ≥ {meta['threshold']:.2f}). Leverage 1.0 is an average ball.")
    with b:
        g = grid[grid.innings == inn].pivot(index="wickets_lost", columns="overid", values=metric)
        f = px.imshow(g, aspect="auto", origin="lower", color_continuous_scale=ui.PINK_SCALE,
                      zmin=0, zmax=3 if metric == "leverage" else 1,
                      labels=dict(x="Over", y="Wickets lost", color="Leverage" if metric == "leverage" else "Share"))
        f.update_traces(xgap=2, ygap=2, hovertemplate="Over %{x}, %{y} down: %{z:.2f}<extra></extra>")
        f = ui.style_fig(f, height=380, legend=False)
        f.update_xaxes(showgrid=False, dtick=1); f.update_yaxes(showgrid=False, dtick=1)
        st.plotly_chart(f, width="stretch", config={"displayModeBar": False})
    if "pressure_validation" in extra:
        ui.section("Pressure balls vs normal balls", "Across all rated balls.")
        st.dataframe(extra["pressure_validation"].rename(columns={"situation": "Ball type", "balls": "Balls", "strike_rate": "Strike rate", "dismissal_%": "Dismissal %", "dot_%": "Dot ball %", "boundary_%": "Boundary %", "avg_WP_swing_%": "Avg. swing in win chance (%)"}), hide_index=True, width="stretch")
    if "pressure_validation_stratified" in extra:
        ui.section("Like for like", "Same innings and phase, so the comparison is fair.")
        st.dataframe(extra["pressure_validation_stratified"].assign(innings=lambda d: d.innings.map({1: "Setting", 2: "Chasing"}), phase=lambda d: d.phase.map({"PP": "Powerplay", "MID": "Middle overs", "DEATH": "Death overs"})).rename(columns={"innings": "Innings", "phase": "Phase", "sr_normal": "Strike rate (normal)", "sr_press": "Strike rate (pressure)", "dis_normal": "Dismissal % (normal)", "dis_press": "Dismissal % (pressure)", "dot_normal": "Dot % (normal)", "dot_press": "Dot % (pressure)"}), hide_index=True, width="stretch")

# ------------------------------------------------------------------ 5. RR lens
with T["RR Squad Lens"]:
    if "rr_profile" in extra:
        ui.section("Where RR win and lose under pressure", "IPL 2025-2026. Runs added per 100 pressure balls, with RR's rank among the 10 teams.")
        pr = extra["rr_profile"].copy()
        pr["label"] = pr.role + " · " + pr.area
        f = go.Figure(go.Bar(x=pr.rr_value_per100, y=pr.label, orientation="h",
                             marker_color=[ui.PINK if n else ui.MARK for n in pr.need],
                             text=pr.rr_value_per100.map(lambda v: f"{v:+.1f}"), textposition="outside", cliponaxis=False,
                             textfont=dict(color=ui.MUTED, size=11.5),
                             hovertemplate="%{y}: %{x:+.1f} per 100 pressure balls<extra></extra>"))
        f = ui.style_fig(f, height=380, legend=False)
        f.update_yaxes(autorange="reversed", showgrid=False, tickfont=dict(color=ui.INK, size=12.5), ticksuffix="  ")
        f.add_vline(x=0, line_color=ui.LINE)
        lo, hi = min(pr.rr_value_per100.min(), 0), max(pr.rr_value_per100.max(), 0)
        pad = 0.12 * (hi - lo)
        f.update_xaxes(range=[lo - pad * (lo < 0), hi + pad], title_text="Value per 100 pressure balls")
        # RR's league rank as one aligned column on the right, instead of labels scattered at the bar ends
        f.update_layout(margin=dict(r=96))
        f.add_annotation(xref="paper", x=1, xshift=14, xanchor="left", yref="paper", y=1, yanchor="bottom", showarrow=False,
                         text="<b>RR rank</b>", font=dict(size=11.5, color=ui.MUTED, family=ui.FONT))
        for lab, rk, nd in zip(pr.label, pr.rr_rank_of_10, pr.need):
            f.add_annotation(xref="paper", x=1, xshift=14, xanchor="left", yref="y", y=lab, showarrow=False,
                             text=f"<b>{rk}</b> of 10" if nd else f"{rk} of 10",
                             font=dict(size=12.5, color=ui.PINK_DEEP if nd else ui.INK, family=ui.FONT))
        st.plotly_chart(f, width="stretch", config={"displayModeBar": False})
        ui.caption("<b>Pink</b> = RR rank in the bottom half of the league: the auction priorities. "
                   "This view is context only; player availability never changes the rankings.")
    a, b = st.columns(2, gap="medium")
    LENS_H = 35 * 11 + 3          # both tables the same height: header + 10 rows (the squad table scrolls beyond that)
    if "rr_squad_pressure" in extra:
        with a:
            ui.section("RR 2026 squad under pressure", "IPL 2025-2026 only. Players with 30 or more pressure balls.", space=True)
            sq = extra["rr_squad_pressure"].rename(columns={"role": "Role", "player": "Player", "pressure_balls": "Pressure balls",
                                                            "pressure_value_per100": "Pressure value", "consistency": "Consistency"})
            st.dataframe(sq, hide_index=True, width="stretch", height=LENS_H,
                         column_config={"Pressure balls": st.column_config.NumberColumn(format="%d"),
                                        "Pressure value": st.column_config.NumberColumn(format="%+.1f", help="Runs added per 100 pressure balls"),
                                        "Consistency": st.column_config.NumberColumn(format="%.2f")})
    fit = extra.get(f"rr_fit_{role}")
    if fit is not None:
        with b:
            ui.section(f"Submitted top 10 {role_label.lower()}", "Availability and where each player fits.", space=True)
            st.dataframe(fit[["rank", "player", "country", "overseas", "best_pressure_phase", "ipl_2026_team"]]
                         .rename(columns={"rank": "Rank", "player": "Player", "country": "Country", "overseas": "Overseas",
                                          "best_pressure_phase": "Best pressure phase", "ipl_2026_team": "IPL 2026 team"})
                         .replace({"IPL 2026 team": {"none": "No IPL 2026 squad", "None": "No IPL 2026 squad"}}),
                         hide_index=True, width="stretch", height=LENS_H)
        ui.html('<div style="height:8px"></div>')
        with st.expander("How each pick fits RR", icon=":material/groups:"):
            for r in fit.itertuples():
                st.markdown(f"**{r.rank}. {r.player}**: {r.status}. {r.rr_fit}")

# ------------------------------------------------------------------ How sure are we? (bootstrap uncertainty, as on the web)
with T["How Sure Are We?"]:
    rel = extra.get(f"reliability_{role}")
    sub = players[role][players[role].official_rank.notna()].sort_values("official_rank").head(20)
    if rel is None or sub.empty:
        ui.section("No bootstrap results", "Run the pipeline to build the reliability checks.")
    else:
        rows = sub.drop(columns=["top10_share"]).merge(rel, on="pid", how="left")
        rows["rank"] = rows.official_rank.round().astype(int)
        verdict = lambda s: "Strong case" if s >= 0.6 else "Likely" if s >= 0.4 else "Close call"
        top, rest = rows.head(10), rows.iloc[10:]
        strong = int((top.top10_share >= 0.6).sum())
        close = top[top.top10_share < 0.4]
        rivals = rest.sort_values("top10_share", ascending=False).head(2)
        lab = role_label.lower()
        insight = f"{strong} of the 10 submitted {lab} make the top 10 in at least 60% of resamples."
        if len(close):
            insight += (" " + ", ".join(f"#{r.rank} {r.name}" for r in close.itertuples())
                        + (" are close calls" if len(close) > 1 else " is a close call"))
            insight += (", level with the best challengers outside the list: "
                        + ", ".join(f"#{r.rank} {r.name} ({r.top10_share:.0%})" for r in rivals.itertuples()) + "."
                        if len(rivals) else ".")
        ui.section(f"How sure are we? Submitted top 20 {lab}",
                   "Every rating carries sampling noise. We re-ran the ratings on 1,000 resampled versions of the matches to see how stable each place is.")
        ui.note(insight)
        ylab = [f"{r.rank}. {r.name}" for r in rows.itertuples()]
        fig = go.Figure(go.Scatter(
            x=rows.official_score, y=ylab, mode="markers",
            error_x=dict(type="data", symmetric=False, array=rows.score_hi - rows.official_score,
                         arrayminus=rows.official_score - rows.score_lo, color=ui.FADED, thickness=2, width=0),
            marker=dict(size=11, color=rows.top10_share, colorscale=[[0, "#F6D5E6"], [1, ui.PINK_DEEP]], cmin=0, cmax=0.8),
            customdata=rows[["score_lo", "score_hi", "top10_share"]].values,
            hovertemplate="<b>%{y}</b><br>Rating %{x:.2f}<br>90% range %{customdata[0]:.2f} to %{customdata[1]:.2f}"
                          "<br>Top 10 in %{customdata[2]:.0%} of resamples<extra></extra>"))
        fig = ui.style_fig(fig, height=max(300, 26 * len(rows) + 90), legend=False)
        fig.update_yaxes(autorange="reversed", showgrid=False, tickfont=dict(color=ui.INK, size=12))
        fig.update_xaxes(title_text="Pressure rating (90% range across resamples)", zeroline=True, zerolinecolor=ui.LINE)
        if len(rows) > 10:
            fig.add_hline(y=9.5, line_dash="dash", line_color=ui.PINK_DEEP, line_width=1,
                          annotation_text="top-10 cut", annotation_position="top right")
        st.plotly_chart(fig, width="stretch", config={"displayModeBar": False})
        ui.caption("Dot = submitted rating; line = the range it falls in for 90% of resamples. Darker pink = more often in the top 10.")
        t = pd.DataFrame({"Rank": rows["rank"], "Player": rows.name, "Rating": rows.official_score,
                          "90% range": rows.score_lo.map("{:.2f}".format) + " to " + rows.score_hi.map("{:.2f}".format),
                          "Chance of top 10": rows.top10_share, "Typical rank": rows.rank_median.round(),
                          "Rank range (90%)": rows.rank_lo.round().astype(int).astype(str) + "–" + rows.rank_hi.round().astype(int).astype(str),
                          "Verdict": rows.top10_share.map(verdict)})
        st.dataframe(t, hide_index=True, width="stretch", column_config={
            "Rank": st.column_config.NumberColumn(format="%d"), "Rating": st.column_config.NumberColumn(format="%.2f"),
            "Typical rank": st.column_config.NumberColumn(format="%d"),
            "Chance of top 10": st.column_config.ProgressColumn(format="percent", min_value=0, max_value=1,
                                                                help="Share of 1,000 resamples in which the player finished in the top 10")})

# ------------------------------------------------------------------ RR Auction Board (context only; rankings unchanged)
def availability(p, status):
    team = p.ipl_2026_team
    no_team = (not isinstance(team, str)) or team in ("None", "none", "")
    if p.country == "Pakistan": return "Not expected (no Pakistani player in the IPL since 2008)", False
    if team == "Rajasthan Royals": return ("Released by RR: buy back" if status == retention.RELEASED else "Already at RR: retain"), True
    if status == retention.RETAINED: return f"Retained by {team}", False
    if status == retention.RELEASED: return f"Released by {team}: auction target", True
    if p.country == "Bangladesh": return "Uncertain (no Bangladeshi player in IPL 2026)", True
    if no_team and p.last_season <= 2024: return f"No rated match after the {int(p.last_season)} season: check the player is still active", False
    if no_team: return "No IPL 2026 squad: auction target", True
    return f"{team}: only if released", True


with T["RR Auction Board"]:
    ui.section("RR Auction Board", "RR's weakest pressure phases (IPL 2025-2026) and the eligible players who add the most runs under pressure in exactly that phase.")
    ret_map = load_retention(retention_key())
    only_sign = st.toggle("Only players RR can sign", key="only_sign")
    pending = all(v == retention.PENDING for v in ret_map.values()) if ret_map else True
    ui.caption(("IPL 2027 retention lists not loaded yet: availability is based on IPL 2026 squads." if pending
                else "Availability uses the loaded IPL 2027 retention lists.") + " ✈ = overseas player.")
    prof = extra.get("rr_profile")
    needs = prof[prof.need.astype(bool) & prof.key.isin(["PP", "MID", "DEATH"])] if prof is not None else pd.DataFrame()
    ordn = lambda k: f"{k}{'th' if 10 <= k % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(k % 10, 'th')}"
    for i, n in enumerate(needs.itertuples(), 1):
        r = "bat" if n.role == "Batting" else "bowl"
        ph = n.key.lower()
        cand = players[r][players[r].official_rank.notna() & (players[r][f"{ph}_balls"].fillna(0) >= 30)].copy()
        av = [availability(p, ret_map.get(p.pid, retention.PENDING)) for p in cand.itertuples()]
        cand["Availability"] = [a[0] for a in av]
        cand["_sign"] = [a[1] for a in av]
        if only_sign:
            cand = cand[cand._sign]
        cand = cand.sort_values(f"{ph}_value", ascending=False).head(6)
        ui.section(f"Need {i}: {n.role} · {n.area}",
                   f"RR rank {ordn(int(n.rr_rank_of_10))} of 10 · {n.rr_value_per100:+.1f} runs per 100 pressure balls "
                   f"(league average {n.ipl_avg:+.1f})", space=True)
        if cand.empty:
            ui.note(f"No eligible players with 30+ pressure balls in this phase{' who RR can sign' if only_sign else ''}.")
            continue
        st.dataframe(pd.DataFrame({
            "#": range(1, len(cand) + 1),
            "Player": cand.name + np.where(cand.overseas == "Yes", "  ✈", ""),
            "Value in this phase": cand[f"{ph}_value"], "Pressure balls": cand[f"{ph}_balls"],
            "Overall rank": cand.official_rank.map(lambda v: f"#{int(round(v))}"),
            "Country": cand.country, "Availability": cand.Availability}),
            hide_index=True, width="stretch", column_config={
                "Value in this phase": st.column_config.NumberColumn(format="%+.1f", help="Runs added per 100 pressure balls in this phase (shrunk for small samples)"),
                "Pressure balls": st.column_config.NumberColumn(format="%d")})
    ui.caption("Context only: this board re-sorts the same ratings by phase. It never changes the submitted rankings, "
               "which ignore team, nationality and availability.")


# ------------------------------------------------------------------ 6. method & tests
with T["Methodology and Tests"]:
    # "The brief, answered": the Round 1 report requirements in the brief's own words (same content as the web tab)
    _tr = extra.get("test_results"); _sh = extra.get("split_half"); _pv = extra.get("pressure_validation")
    _elig = {r: int(players[r].official_rank.notna().sum()) for r in ("bat", "bowl")}
    _sp = lambda k, r: (_sh[(_sh.iloc[:, 0] == k) & (_sh.role == r)].spearman.iloc[0] if _sh is not None else None)
    _adv = {}
    if _tr is not None:
        for _x in _tr[_tr.id == "ADV-D"].itertuples():
            _m = re.search(r"Spearman (-?[\d.]+)", _x.detail)
            if _m: _adv["bat" if "(bat)" in _x.rule else "bowl"] = float(_m.group(1))
    _firm = []
    for _r in ("bat", "bowl"):
        _rel = extra.get(f"reliability_{_r}")
        if _rel is not None:
            _t10 = players[_r][players[_r].official_rank <= 10]
            _firm.append(int((_rel.set_index("pid").top10_share.reindex(_t10.pid) >= 0.5).sum()))
    _swing = ""
    if _pv is not None:
        _p, _n = _pv.set_index("situation").loc["Pressure"], _pv.set_index("situation").loc["Normal"]
        _swing = (f"Pressure balls carry <b>{_p['avg_WP_swing_%'] / _n['avg_WP_swing_%']:.1f}×</b> the win-probability swing of other balls, "
                  f"with more dismissals ({_p['dismissal_%']:.1f}% vs {_n['dismissal_%']:.1f}%).")
    _o = meta["official"]
    _cards = [
        ("Pressure definition", "The match situations and indicators used, and why", [
            "A win-probability model scores every ball from <b>runs needed, balls left, wickets in hand and required rate</b> (score, balls and wickets batting first), with competition and season.",
            f"Each ball's <b>leverage</b> is how far the result could swing on it, measured before it is bowled. The top <b>{meta['pressure_q']:.0%}</b> of balls (leverage {meta['threshold']:.2f}+) are pressure balls.",
            _swing, "Why not fixed rules (last overs, required rate): they miss most high-stakes balls and flag decided games."]),
        ("Performance measurement", "Batting and bowling metrics, baselines and rating logic", [
            "<b>Run value</b> per ball: runs plus the change in expected runs, so a wicket costs runs. The same scale for batters and bowlers (sign reversed).",
            "Two baselines: the <b>league average in the same situation</b> (competition, innings, phase, pressure level, opposition) and the <b>player's own normal level</b>.",
            f"Rating = {_o['W_PRESSURE']:.0%} pressure value + {_o['W_DELTA']:.0%} pressure vs normal + {_o['W_CONSISTENCY']:.0%} consistency, each a z-score across eligible players."]),
        ("Fair comparisons", "Sample sizes, eligibility, match contexts, IPL and T20I", [
            f"Small samples are pulled toward average (<b>empirical-Bayes shrinkage</b>, about {meta['shrinkage']['bat']['kp']:.0f} / {meta['shrinkage']['bowl']['kp']:.0f} pressure balls for batters / bowlers).",
            f"Eligible: <b>{_o['MIN_P_BALLS']}+ pressure balls and {_o['MIN_ALL_BALLS']}+ balls</b> in total: {_elig['bat']} batters and {_elig['bowl']} bowlers. No recency or status filter.",
            "Ratings use <b>IPL matches and T20Is between the 10 established nations</b>; opposition strength is adjusted; rain-revised targets respected.",
            (f"IPL and T20I are combined with separate context baselines. Their pressure records agree only partly (batters {_adv['bat']:.2f}, bowlers {_adv['bowl']:.2f}), so T20I-heavy picks rest mainly on international evidence." if len(_adv) == 2 else "")]),
        ("Evidence for the top 10", "Results, comparisons, tables and charts behind the order", [
            "Every pick's components (pressure value, vs normal, consistency) are in the Rankings table and each Player Profile.",
            "Independent cross-check: none of the 20 picks has negative <b>win probability added</b> on pressure balls (not an input to the rating).",
            "Pressure vs Normal shows each pick under pressure against their usual level; How Sure Are We? shows the confidence range of every place."]),
        ("Reliability and limitations", "Consistency across matches, and where the model is less certain", [
            (f"<b>1,000 resamples</b> of the matches: places 1–{min(_firm)} in each list make the top 10 in most resamples; the rest are close calls." if _firm else ""),
            (f"Early vs late seasons (2022–24 vs 2025–26): pressure value carries over for bowlers ({_sp('p_rv100', 'bowl'):.2f}) more than batters ({_sp('p_rv100', 'bat'):.2f})." if _sh is not None else ""),
            "Limits: weaker first-innings win model, no venue or batter-type match-up adjustment, no recency filter (an inactive player can rank)."]),
        ("Transparent and reproducible", "Someone else can follow and rebuild it", [
            "One command (<code>bash run_all.sh</code>) rebuilds every number from the raw data pack; a clean rebuild reproduces results exactly.",
            (f"<b>{len(_tr)} automated checks</b> run on every build: " + ", ".join(f"{v} {k.lower()}" for k, v in _tr.status.value_counts().items()) + "." if _tr is not None else ""),
            "All settings live in one file (config.py)."]),
        ("Data, not reputation", "Rankings supported by the supplied data", [
            "Only the supplied ball-by-ball and supporting files are used. No external ratings, reputation, nationality or availability inputs.",
            "Retention, trades and photos are display information only and never reach a rating."]),
    ]
    ui.section("The brief, answered", "What the SupeRR Selector Round 1 brief asks the methodology to cover, and how Halla BOL covers each point. The PDF report follows the same order.")
    ui.html('<div class="hb-brief">' + "".join(
        f'<article class="hb-bcard c{i % 6}"><header><span class="n">{i + 1}</span><div><h4>{t}</h4><p>{ask}</p></div></header>'
        f'<ul>{"".join(f"<li>{x}</li>" for x in pts if x)}</ul></article>' for i, (t, ask, pts) in enumerate(_cards)) + "</div>")
    a, b = st.columns([3, 2], gap="large")
    with a:
        ui.section("How the ratings work")
        ui.html(f"""<div class="hb-method"><ol>
<li><b>Win probability</b> for every ball, from a model tested on matches it never saw.</li>
<li><b>Leverage</b>: how much the result could swing on that ball. The top {meta['pressure_q']:.0%} are pressure balls.</li>
<li><b>Ball value</b>: runs plus the change in expected runs, so a wicket costs runs. Compared with the league average
in the same situation and adjusted for the strength of the opposition.</li>
<li><b>Fair comparisons</b>: ratings use IPL matches and T20Is between the 10 established nations. Small samples are pulled toward average.</li>
<li><b>Rating</b>: a weighted blend of pressure performance, pressure vs usual level, and consistency. Change the weights in the sidebar.</li>
<li><b>Checks</b>: 1,000 bootstrap resamples, a 2022–24 vs 2025–26 split, and threshold and weight sensitivity tests.</li>
</ol></div>""")
    with b:
        if "test_results" in extra:
            tr = extra["test_results"]
            cnt = tr.status.value_counts()
            ui.section("Automated checks", f"{len(tr)} checks run on every build.")
            ui.kpis([{"label": k.title() if k != "N/A" else "N/A", "value": int(v), "accent": k == "PASS"} for k, v in cnt.items()])
    if "test_results" in extra:
        sel = st.multiselect("Show Checks With Status", sorted(tr.status.unique()), default=sorted(tr.status.unique()))
        st.dataframe(tr[tr.status.isin(sel)], hide_index=True, width="stretch",
                     column_config={"detail": st.column_config.TextColumn(width="large")})
    if "split_half" in extra:
        ui.section("Does pressure performance last?", "How closely 2022-2024 ratings predict 2025-2026 ratings (Spearman: 1 means perfectly, 0 means not at all).")
        st.dataframe(extra["split_half"].rename(columns={"Unnamed: 0": "Measure", "role": "Role", "players": "Players", "spearman": "Spearman", "p_value": "p-value"}).replace({"Measure": {"p_rv100": "Pressure value", "n_rv100": "Normal value", "delta": "Pressure vs normal", "consistency": "Consistency", "score": "Overall rating"}, "Role": {"bat": "Batters", "bowl": "Bowlers"}}), hide_index=True, width="stretch")


# ------------------------------------------------------------------ assistant (bottom left)
import chat_assistant as bot
import local_llm as llm

st.session_state.setdefault("chat", [])
st.session_state.setdefault("hb_pending", "")


def _ask_from_box():
    st.session_state.hb_pending = st.session_state.get("hb_q", "").strip()


def _ask(q):
    st.session_state.hb_pending = q


chat_ctx = {"role": role, "pool": pool, "official": official, "players": players,
            "tests": extra.get("test_results"), "rr_profile": extra.get("rr_profile")}
LLM_ON = llm.available()          # local Llama via Ollama: free, private, runs on this laptop


if st.session_state.hb_pending:
    _q = st.session_state.hb_pending
    _hist = list(st.session_state.chat)
    # Facts come from code: anything the data assistant understands is answered directly (always correct).
    # The local model only handles open-ended questions the code cannot match.
    _a = bot.answer(_q, chat_ctx)
    if LLM_ON and bot.is_unmatched(_a):
        try:
            with st.spinner("Thinking…"):
                _a = llm.ask(_q, _hist, chat_ctx)
        except llm.LLMNotAvailable as _e:
            _a += f"\n\n_(Local model unavailable: {_e}.)_"
    st.session_state.chat += [("user", _q), ("assistant", _a)]
    st.session_state.hb_pending = ""

with st.container(key="hb_chat"):
    with st.popover("Chat", icon=":material/smart_toy:", help="Ask Halla BOL about players, ratings and RR"):
        _mode = (f"AI · {llm.MODEL} (local, private) · answers from this dashboard's data" if LLM_ON
                 else "Offline assistant · start Ollama to turn on AI answers")
        ui.html(f'<div class="hb-chat-head"><b>Ask Halla BOL</b><span>{_mode}</span></div>')
        msgs = st.container(key="hb_chat_msgs", height=320)
        with msgs:
            if not st.session_state.chat:
                st.markdown(bot.HELP)
            for who, text in st.session_state.chat[-12:]:
                with st.chat_message(who, avatar=":material/person:" if who == "user" else ":material/sports_cricket:"):
                    st.markdown(text)
        s1, s2, s3 = st.columns(3)
        s1.button("Top 5", on_click=_ask, args=(f"Top 5 {role_label.lower()}",), width="stretch")
        s2.button("Pressure?", on_click=_ask, args=("What is a pressure ball?",), width="stretch",
                  help="What counts as a pressure ball")
        s3.button("RR gaps", on_click=_ask, args=("Where are RR weak?",), width="stretch")
        with st.form("hb_chat_form", clear_on_submit=True, border=False):
            c1, c2 = st.columns([4, 1], vertical_alignment="bottom")
            c1.text_input("Ask a question", key="hb_q", label_visibility="collapsed",
                          placeholder="e.g. Where does Hazlewood rank?")
            c2.form_submit_button("Ask", on_click=_ask_from_box, width="stretch")
        if st.session_state.chat:
            st.button("Clear chat", key="hb_clear", on_click=lambda: st.session_state.update(chat=[]), type="tertiary")

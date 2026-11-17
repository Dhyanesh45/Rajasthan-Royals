"""IPL 2027 retention records: kept apart from the performance data and linked by player ID.

Retention status is display metadata only. It is never read by the rating steps (s01-s04), so it cannot change any
pressure score or the submitted rankings. No pipeline script (src/s*.py) reads it; only the dashboards read
data/retention_ipl2027.csv and data/trades_ipl2027.csv (IPL 2027 trades).

Commands (run from the project folder):
  .venv/bin/python src/retention.py seed                      add every rated player as "Pending / Unknown" (keeps edits)
  .venv/bin/python src/retention.py import lists.csv --source "IPL retention lists, 17 Nov 2026"
                                                              bulk update from a file (one row per player)
  .venv/bin/python src/retention.py set "Tim David" released --team "Royal Challengers Bengaluru" --source "RCB release"
  .venv/bin/python src/retention.py report                    counts per status and franchise

Import file columns: player_id or player_name (at least one), retention_status, and optionally ipl_team and
verification_source. Status words accepted: retained / released / not retained / pending / unknown (any case).
"""
import argparse
import difflib
import sys
from datetime import date

import config as C
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
FILE = ROOT / "data" / "retention_ipl2027.csv"
DASH = ROOT / "output" / "dashboard"

RETAINED, RELEASED, PENDING = "Retained", "Not Retained / Released", "Pending / Unknown"
STATUSES = [RETAINED, RELEASED, PENDING]
FIELDS = ["player_id", "player_name", "ipl_team", "retention_status", "retention_season", "verification_source",
          "last_updated"]
SEASON = C.RETENTION_SEASON
_WORDS = {"retained": RETAINED, "retain": RETAINED, "released": RELEASED, "release": RELEASED,
          "not retained": RELEASED, "not retained / released": RELEASED, "pending": PENDING, "unknown": PENDING,
          "pending / unknown": PENDING, "": PENDING}


def normalise_status(s):
    key = str(s if pd.notna(s) else "").strip().lower()
    if key not in _WORDS:
        raise ValueError(f'Unknown retention status "{s}". Use one of: retained, released, pending.')
    return _WORDS[key]


def load(path=FILE):
    """Retention table, or an empty one with the right columns if nothing has been recorded yet."""
    if not Path(path).exists():
        return pd.DataFrame(columns=FIELDS)
    df = pd.read_csv(path, dtype={"player_id": "Int64"}, keep_default_na=False)
    missing = set(FIELDS) - set(df.columns)
    if missing:
        raise ValueError(f"{path} is missing columns: {sorted(missing)}")
    df["retention_status"] = df["retention_status"].map(normalise_status)
    return df[FIELDS]


def status_map(path=FILE):
    """{player_id: status}. Players not in the file are Pending / Unknown (the dashboard's default)."""
    df = load(path)
    return dict(zip(df.player_id.astype(int), df.retention_status)) if len(df) else {}


def save(df, path=FILE):
    Path(path).parent.mkdir(exist_ok=True)
    df = df[FIELDS].sort_values(["retention_status", "player_name"]).reset_index(drop=True)
    df.to_csv(path, index=False)


def rated_players():
    """Every player in the dashboard data (batters and bowlers), with the IPL 2026 team from the data pack."""
    parts = [pd.read_parquet(DASH / f"players_{r}.parquet", columns=["pid", "name", "ipl_2026_team"]) for r in ("bat", "bowl")]
    p = pd.concat(parts).drop_duplicates("pid")
    p["ipl_2026_team"] = p["ipl_2026_team"].fillna("").replace({"none": "", "None": ""})
    return p


def seed(path=FILE):
    """Add any rated player who has no record yet as Pending / Unknown. Never overwrites an existing record."""
    cur = load(path)
    have = set(cur.player_id.dropna().astype(int))
    new = rated_players()
    new = new[~new.pid.isin(have)]
    add = pd.DataFrame({"player_id": new.pid.astype(int), "player_name": new.name, "ipl_team": new.ipl_2026_team,
                        "retention_status": PENDING, "retention_season": SEASON, "verification_source": "",
                        "last_updated": date.today().isoformat()})
    out = pd.concat([cur, add], ignore_index=True) if len(cur) else add
    save(out, path)
    return len(add), len(out)


def _match(cur, pid=None, name=None):
    """Index of the record for a player: by ID first, then exact name, then one unambiguous close name."""
    if pid is not None and pd.notna(pid) and str(pid).strip() != "":
        hit = cur.index[cur.player_id.astype(int) == int(pid)]
        if len(hit):
            return hit[0]
    if name:
        n = str(name).strip().lower()
        hit = cur.index[cur.player_name.str.lower() == n]
        if len(hit) == 1:
            return hit[0]
        close = difflib.get_close_matches(n, cur.player_name.str.lower().tolist(), n=2, cutoff=0.88)
        if len(close) == 1:
            return cur.index[cur.player_name.str.lower() == close[0]][0]
    return None


def update(cur, rows, source="", today=None):
    """Apply status updates. Returns (updated table, list of rows that could not be matched)."""
    cur = cur.copy()
    today = today or date.today().isoformat()
    unmatched = []
    for r in rows:
        i = _match(cur, r.get("player_id"), r.get("player_name"))
        if i is None:
            unmatched.append(r)
            continue
        cur.at[i, "retention_status"] = normalise_status(r.get("retention_status"))
        if str(r.get("ipl_team") or "").strip():
            cur.at[i, "ipl_team"] = str(r["ipl_team"]).strip()
        cur.at[i, "verification_source"] = str(r.get("verification_source") or source).strip()
        cur.at[i, "retention_season"] = SEASON
        cur.at[i, "last_updated"] = today
    return cur, unmatched


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("seed")
    sub.add_parser("report")
    im = sub.add_parser("import"); im.add_argument("file"); im.add_argument("--source", default="")
    st = sub.add_parser("set"); st.add_argument("player"); st.add_argument("status")
    st.add_argument("--team", default=""); st.add_argument("--source", default="")
    a = ap.parse_args(argv)

    if a.cmd == "seed":
        added, total = seed()
        print(f"Added {added} players as {PENDING}. {total} records in {FILE.relative_to(ROOT)}.")
        return
    seed()                                     # make sure every rated player has a record before updating
    cur = load()
    if a.cmd == "report":
        print(cur.retention_status.value_counts().reindex(STATUSES, fill_value=0).to_string())
        known = cur[cur.retention_status != PENDING]
        if len(known):
            print("\nBy franchise:\n" + known.groupby(["ipl_team", "retention_status"]).size().to_string())
        return
    if a.cmd == "import":
        src = pd.read_csv(a.file, keep_default_na=False)
        if not {"player_id", "player_name"} & set(src.columns) or "retention_status" not in src.columns:
            sys.exit("Import file needs player_id or player_name, and retention_status.")
        rows = src.to_dict("records")
    else:
        pid = int(a.player) if a.player.isdigit() else None
        rows = [{"player_id": pid, "player_name": None if pid else a.player, "retention_status": a.status,
                 "ipl_team": a.team, "verification_source": a.source}]
    try:
        cur, unmatched = update(cur, rows, source=getattr(a, "source", ""))
    except ValueError as e:
        sys.exit(str(e))
    save(cur)
    print(f"Updated {len(rows) - len(unmatched)} of {len(rows)} players in {FILE.relative_to(ROOT)}.")
    if unmatched:
        print("Not matched (not in the rated player list, or the name is ambiguous); left unchanged:")
        for r in unmatched:
            print("  -", r.get("player_name") or r.get("player_id"))


if __name__ == "__main__":
    main()

"""Local open-source LLM (Llama via Ollama) for the Halla BOL chat. Runs fully on this Mac: no API key, no data
leaves the laptop. Kept deliberately light for demos: small model, small context, short answers, hard timeout.
If Ollama is not running or slow, the app falls back to the offline rule-based assistant.

Setup:  brew install ollama  ->  ollama serve  ->  ollama pull llama3.2:3b
Model:  set HALLA_LLM_MODEL (default llama3.2:3b; llama3.1:8b for better answers)
"""
import json
import os
import urllib.error
import urllib.request

import chat_assistant as bot

OLLAMA = os.environ.get("OLLAMA_HOST", "http://localhost:11434").rstrip("/")
MODEL = os.environ.get("HALLA_LLM_MODEL", "llama3.2:3b")
TIMEOUT = float(os.environ.get("HALLA_LLM_TIMEOUT", "45"))


class LLMNotAvailable(Exception):
    pass


RULES = """You are the Halla BOL cricket analytics assistant for Rajasthan Royals.
Answer ONLY from the DATA block below. Never use outside knowledge or reputation about players.
If the answer is not in the DATA, say "That isn't in the dashboard data." Do not guess numbers.
Rankings ignore nationality, franchise and auction availability.
Method: a pressure ball is one of the 25% of balls where the result could swing most (win-probability leverage).
Rating = 60% pressure performance + 15% pressure vs normal + 25% consistency, compared with players in the same
situation, adjusted for opposition, small samples shrunk. Eligibility: 100+ pressure balls, 200+ balls.
Ranks: 1 is the best. For teams, "1st of 10" is the best and "10th of 10" the worst. RR STRENGTHS and RR WEAKNESSES
are already labelled in the DATA: copy them, never swap them.
Reply in at most 6 short lines, like a cricket analyst. Use the numbers from the DATA."""


def available():
    """Ollama running and the model pulled."""
    try:
        with urllib.request.urlopen(f"{OLLAMA}/api/tags", timeout=1.5) as r:
            tags = json.load(r)
        names = {m.get("name", "") for m in tags.get("models", [])}
        return MODEL in names or f"{MODEL}:latest" in names
    except (urllib.error.URLError, OSError, ValueError):
        return False


def _row(r, role):
    rate = "SR" if role == "bat" else "econ"
    team = r.ipl_2026_team if r.ipl_2026_team != "None" else "no IPL 2026 squad"
    return (f"#{int(r['rank'])} {r['name']} | {r.country} | {team} | rating {r.score:.2f} | {int(r.matches)} matches | "
            f"{int(r.pn)} pressure balls | pressure value {r.p_rv100:+.1f} (normal {r.n_rv100:+.1f}) | "
            f"consistency {r.consistency:.2f} | best phase {r.best_phase} | {rate} {r.pressure_rate:.1f} under pressure")


def build_context(question, ctx):
    """Small, relevant slice of data so a 3B model stays fast and accurate."""
    role = ctx["role"]
    pool, where = bot._ranking_for(ctx, role)
    other = "bowl" if role == "bat" else "bat"
    opool, _ = bot._ranking_for(ctx, other)
    label = {"bat": "BATTERS", "bowl": "BOWLERS"}
    lines = [f"Viewing {label[role].lower()} ({where})."]
    lines.append(f"{label[role]} top 15:")
    lines += [_row(r, role) for _, r in pool.head(15).iterrows()]
    lines.append(f"{label[other]} top 10 (submitted):")
    lines += [_row(r, other) for _, r in opool.head(10).iterrows()]
    names = list(pool.name) + list(opool.name)
    for n in bot.find_players(question.lower(), list(dict.fromkeys(names))):
        for rl, pl in ((role, pool), (other, opool)):
            hit = pl[pl.name == n]
            if len(hit):
                lines.append("ASKED ABOUT: " + _row(hit.iloc[0], rl))
                break
    p = ctx.get("rr_profile")
    if p is not None:
        def _place(k):
            return f"{k}{'st' if k == 1 else 'nd' if k == 2 else 'rd' if k == 3 else 'th'} of 10"
        strong = [f"{r.role.lower()} {r.area} ({_place(r.rr_rank_of_10)})" for r in p.itertuples() if not r.need]
        weak = [f"{r.role.lower()} {r.area} ({_place(r.rr_rank_of_10)})" for r in p.itertuples() if r.need]
        lines.append("RR IPL 2025-2026 under pressure. 1st of 10 = best team, 10th of 10 = worst team.")
        lines.append("RR STRENGTHS: " + "; ".join(strong))
        lines.append("RR WEAKNESSES (auction needs): " + "; ".join(weak))
    return "\n".join(lines)


def ask(question, history, ctx):
    if not available():
        raise LLMNotAvailable(f"Ollama not running or model {MODEL} not pulled")
    msgs = [{"role": "system", "content": RULES + "\n\nDATA:\n" + build_context(question, ctx)}]
    msgs += [{"role": "user" if r == "user" else "assistant", "content": t} for r, t in history[-4:]]
    msgs.append({"role": "user", "content": question})
    body = json.dumps({"model": MODEL, "messages": msgs, "stream": False,
                       "options": {"temperature": 0.1, "num_ctx": 4096, "num_predict": 300}}).encode()
    req = urllib.request.Request(f"{OLLAMA}/api/chat", data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            out = json.load(r)
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise LLMNotAvailable(f"local model error: {e}") from e
    text = (out.get("message") or {}).get("content", "").strip()
    if not text:
        raise LLMNotAvailable("empty answer")
    return text

"""Halla BOL design system for the Streamlit dashboard: tokens, CSS, reusable HTML blocks and chart styling.
Presentation only; no data logic lives here. Flat, minimal surfaces: white cards, 1px borders, minimal shadow.
"""
import base64
from html import escape
from pathlib import Path

import plotly.graph_objects as go
import streamlit as st

# ------------------------------------------------------------------ tokens
PINK = "#E91E8C"
PINK_DEEP = "#BE1873"
PINK_SOFT = "#FCE7F3"
PINK_LINE = "#F6B9DA"
BG = "#F7F8FC"
CARD = "#FFFFFF"
INK = "#172033"
MUTED = "#687386"
LINE = "#E5E7EB"
GRID = "#EEF0F4"
OK = "#15803D"
INK_SOFT = "#2563EB"          # blue complement: the "normal" / second series next to pink
BLUE = "#2563EB"
BLUE_INK = "#1D4ED8"
BLUE_SOFT = "#EAF1FE"
BLUE_LINE = "#BFD3FB"
NAVY = "#172554"
AMBER = "#B45309"
MARK = "#8FB0F3"            # quiet blue for bars that are not the selected player
FADED = "#C9D0DC"             # "everyone else" in scatters
GOLD, SILVER, BRONZE = "#C9A227", "#9EA3A8", "#B7733A"
MEDAL = {1: GOLD, 2: SILVER, 3: BRONZE}
MEDAL_ICON = {1: "🥇", 2: "🥈", 3: "🥉"}

PALETTE = [PINK, "#2563EB", "#F49AC8", "#172554", "#38BDF8", "#8B5CF6", "#0F766E", "#D97706", "#93C5FD", "#687386"]
PINK_SCALE = [[0, "#FFFFFF"], [0.15, PINK_SOFT], [0.45, "#F49AC8"], [0.75, PINK], [1, "#7A0043"]]
FONT = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
SHADOW = "0 1px 2px rgba(37,34,43,.04)"

CSS = f"""
<style>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Manrope:wght@600;700;800&display=swap');

html, body, .stApp, .stMarkdown, p, li, label, input, textarea, button, h1, h2, h3, h4, h5,
[data-baseweb="tab"], [data-testid="stWidgetLabel"], [data-testid="stCaptionContainer"] {{ font-family: {FONT}; }}
.stApp {{ background: {BG}; color: {INK}; }}
.stApp::before {{ content: ""; position: fixed; top: 0; left: 0; right: 0; height: 3px; background: {PINK}; z-index: 1000; }}
.hb-kpi-value, .hb-lb td, [data-testid="stDataFrame"] {{ font-variant-numeric: tabular-nums; }}
a, button, [role="tab"], [role="radio"], summary {{ cursor: pointer; }}
/* Dropdowns: default arrow and no blinking text caret (typing still filters long lists like the player picker) */
:is([data-testid="stSelectbox"], [data-testid="stMultiSelect"]) [role="group"],
:is([data-testid="stSelectbox"], [data-testid="stMultiSelect"]) [role="group"] * {{ cursor: default !important; }}
:is([data-testid="stSelectbox"], [data-testid="stMultiSelect"]) input {{ caret-color: transparent !important; }}
[role="listbox"] [role="option"] {{ cursor: default !important; }}
/* Charts: default arrow instead of Plotly's crosshair / move cursors */
.js-plotly-plot .draglayer, .js-plotly-plot .draglayer *, .js-plotly-plot .nsewdrag, .js-plotly-plot .cursor-crosshair,
.js-plotly-plot .cursor-pointer, .js-plotly-plot .cursor-move {{ cursor: default !important; }}
:focus-visible {{ outline: 2px solid {PINK} !important; outline-offset: 2px; }}
/* inputs inside dropdowns / text boxes: the box itself shows focus (pink border + ring), so no inner outline */
[data-testid="stSelectbox"] input:focus-visible, [data-testid="stMultiSelect"] input:focus-visible,
[data-testid="stTextInput"] input:focus-visible, [data-testid="stSelectbox"] input:focus,
[data-testid="stMultiSelect"] input:focus, [data-testid="stTextInput"] input:focus {{ outline: none !important; }}
@media (prefers-reduced-motion: reduce) {{ * {{ transition: none !important; animation: none !important; }} }}
header[data-testid="stHeader"] {{ background: transparent; }}
[data-testid="stAppDeployButton"], footer {{ display: none; }}
.block-container {{ padding-top: 1.4rem; padding-bottom: 6rem; max-width: 1240px; }}   /* room for the floating chat button */
[data-testid="stVerticalBlock"] {{ gap: .75rem; }}

/* ---------- sidebar (272px) ---------- */
section[data-testid="stSidebar"] {{ background: {CARD}; border-right: 1px solid {LINE}; }}
section[data-testid="stSidebar"][data-collapsed="false"], section[data-testid="stSidebar"][aria-expanded="true"] {{
  width: 272px !important; min-width: 272px !important; max-width: 272px !important; }}
section[data-testid="stSidebar"] .block-container {{ padding: .6rem 1.1rem 2rem 1.1rem; }}
section[data-testid="stSidebar"] [data-testid="stVerticalBlock"] {{ gap: .45rem; }}
section[data-testid="stSidebar"] [data-testid="stWidgetLabel"] p {{ font-size: 13px; font-weight: 500; color: {INK}; }}
section[data-testid="stSidebar"] [data-testid="stExpander"] details {{
  border: none; border-top: 1px solid {LINE}; border-radius: 0; background: transparent; }}
section[data-testid="stSidebar"] [data-testid="stExpander"] summary {{ padding: 12px 0 8px 0; background: transparent !important; }}
section[data-testid="stSidebar"] [data-testid="stExpander"] summary p {{
  font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: {MUTED}; }}
@media (hover: hover) {{ section[data-testid="stSidebar"] [data-testid="stExpander"] summary:hover p {{ color: {INK}; }} }}
section[data-testid="stSidebar"] [data-testid="stExpanderDetails"] {{ padding: 0 0 10px 0; }}
[data-testid="stSliderThumbValue"] {{ display: none; }}
.hb-srow {{ display: flex; justify-content: space-between; align-items: baseline; margin: 8px 0 -2px 0; }}
.hb-srow span {{ font-size: 13px; font-weight: 500; color: {INK}; }}
.hb-srow b {{ font-size: 13px; font-weight: 600; color: {PINK_DEEP}; font-variant-numeric: tabular-nums; min-width: 2.5em; text-align: right; }}

/* ---------- brand ---------- */
.hb-brand {{ display: flex; align-items: center; gap: 12px; padding: 2px 0 4px 0; }}
.hb-brand:has(.hb-brand-rr) {{ flex-direction: column; align-items: center; text-align: center; gap: 12px; }}   /* RR logo centred above the wordmark */
.hb-brand-rr {{ height: 104px; width: auto; flex: none; display: block; }}
.hb-brand:has(.hb-brand-rr) + .hb-forrr {{ text-align: center; }}
.hb-word {{ font-size: 19px; font-weight: 800; letter-spacing: -.02em; color: {INK}; line-height: 1; }}
.hb-word b {{ color: {PINK}; font-weight: 800; }}
.hb-tag {{ font-size: 11.5px; color: {MUTED}; margin-top: 4px; }}
.hb-forrr {{ font-size: 11.5px; color: {MUTED}; padding: 0 0 12px 0; border-bottom: 1px solid {LINE}; margin-bottom: 10px; }}
.hb-forrr b {{ color: {PINK_DEEP}; font-weight: 600; }}
.hb-side-label {{ font-size: 11px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: {MUTED};
  margin: 14px 0 6px 0; line-height: 1.4; }}
section[data-testid="stSidebar"] [data-testid="stMarkdownContainer"]:has(.hb-side-label) {{ margin-bottom: 0 !important; }}
.hb-weights {{ display: flex; gap: 6px; margin: 4px 0 2px 0; }}
.hb-weights span {{ font-size: 11px; color: {MUTED}; background: {BG}; border: 1px solid {LINE}; border-radius: 6px; padding: 2px 6px; }}
.hb-weights span b {{ color: {INK}; font-weight: 600; }}

/* ---------- header ---------- */
.hb-head {{ display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; flex-wrap: wrap;
  padding-bottom: 14px; margin-bottom: 14px; border-bottom: 1px solid {LINE}; }}
.hb-crumb {{ display: flex; align-items: center; gap: 8px; font-size: 12.5px; font-weight: 600; color: {INK}; }}
.hb-crumb img {{ height: 30px; width: auto; }}
.hb-crumb .sep {{ color: {LINE}; font-weight: 400; }}
.hb-crumb .bol {{ color: {PINK}; }}
.hb-crumb .rr {{ color: {MUTED}; font-weight: 500; }}
.hb-title {{ font-size: 28px; font-weight: 800; letter-spacing: -.025em; color: {INK}; margin: 8px 0 2px 0; line-height: 1.15; }}
.hb-title span {{ color: {PINK}; font-weight: 700; }}
.hb-sub {{ font-size: 14px; color: {MUTED}; margin: 0; }}
.hb-sub em {{ font-style: normal; color: {INK}; font-weight: 500; }}
.hb-status {{ font-size: 12px; font-weight: 600; padding: 6px 11px; border-radius: 999px; white-space: nowrap; }}
.hb-status.ok {{ color: {OK}; background: #EDF7F2; border: 1px solid #D3EBDF; }}
.hb-status.custom {{ color: {AMBER}; background: #FEF3E2; border: 1px solid #F7D9AE; }}
.hb-status i {{ font-style: normal; display: inline-block; width: 7px; height: 7px; border-radius: 50%;
  background: currentColor; margin-right: 7px; vertical-align: 1px; }}

/* ---------- KPI cards (equal weight) ---------- */
.hb-kpis {{ display: grid; grid-template-columns: repeat(var(--n, 4), minmax(0, 1fr)); gap: 12px; margin: 0 0 14px 0; }}
@media (max-width: 1100px) {{ .hb-kpis {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }} }}
@media (max-width: 520px) {{ .hb-kpis {{ grid-template-columns: 1fr; }} .hb-title {{ font-size: 24px; }} }}
.hb-kpi {{ background: {CARD}; border: 1px solid {LINE}; border-left: 2px solid {PINK}; border-radius: 8px;
  padding: 12px 14px 11px 14px; box-shadow: {SHADOW}; min-height: 96px; }}
.hb-kpi-label {{ font-size: 12px; font-weight: 500; color: {MUTED}; display: flex; align-items: center; gap: 6px; }}
.hb-kpi-label .q {{ display: inline-flex; width: 14px; height: 14px; border-radius: 50%; border: 1px solid {FADED};
  font-size: 9.5px; align-items: center; justify-content: center; color: {MUTED}; cursor: help; }}
.hb-kpi-value {{ font-size: clamp(22px, 2vw, 28px); font-weight: 700; letter-spacing: -.02em; color: {INK}; margin-top: 4px; line-height: 1.15; }}
.hb-kpi-value small {{ font-size: 14px; color: {MUTED}; font-weight: 600; }}
.hb-kpi-sub {{ font-size: 12px; color: {MUTED}; margin-top: 2px; }}
/* colour pass: per-card accent, same tokens as the web dashboard (light values, all >= 4.5:1 on the card) */
.hb-kpi {{ --acc: #E5007D; --acc-ink: #C90068; position: relative; overflow: hidden; border-radius: 12px; border-left-width: 1px;
  background: linear-gradient(140deg, color-mix(in srgb, var(--acc) 12%, #FFFFFF) 0%, #FFFFFF 58%);
  border: 1px solid color-mix(in srgb, var(--acc) 30%, {LINE}); }}
.hb-kpi::before {{ content: ""; position: absolute; inset: 0 0 auto 0; height: 3px;
  background: linear-gradient(90deg, var(--acc), color-mix(in srgb, var(--acc) 25%, transparent)); }}
.hb-kpi.t-blue {{ --acc: #2563EB; --acc-ink: #1D4ED8; }} .hb-kpi.t-teal {{ --acc: #0F766E; --acc-ink: #0F766E; }}
.hb-kpi.t-purple {{ --acc: #8B5CF6; --acc-ink: #7C3AED; }} .hb-kpi.t-amber {{ --acc: #D97706; --acc-ink: #B45309; }}
.hb-kpi.t-green {{ --acc: #16A34A; --acc-ink: {OK}; }}
.hb-kpi .hb-kpi-value {{ color: var(--acc-ink); }}
.hb-kpi .hb-kpi-label {{ color: #3B3442; font-weight: 600; }}
.hb-kpi.t-green .hb-kpi-sub, .hb-kpi.t-amber .hb-kpi-sub {{ color: var(--acc-ink); font-weight: 600; }}
.hb-kpi-ico {{ display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 8px; flex: none;
  color: var(--acc-ink); background: color-mix(in srgb, var(--acc) 15%, transparent); }}

/* ---------- tabs ---------- */
.stTabs [data-baseweb="tab-list"] {{ gap: 26px; border-bottom: 1px solid {LINE}; overflow-x: auto; scrollbar-width: none; }}
.stTabs [data-baseweb="tab"] {{ height: 42px; padding: 0 2px; background: transparent; white-space: nowrap;
  transition-property: color; transition-duration: 150ms; transition-timing-function: ease-out; }}
.stTabs [data-baseweb="tab"] p {{ font-size: 14px; font-weight: 500; color: {INK}; }}
@media (hover: hover) {{ .stTabs [data-baseweb="tab"]:hover p {{ color: {PINK_DEEP}; }} }}
.stTabs [aria-selected="true"] p {{ color: {INK}; font-weight: 700; }}
.stTabs [data-baseweb="tab-highlight"] {{ background: {BLUE}; height: 2px; }}
.stTabs [aria-selected="true"] p {{ color: {BLUE_INK} !important; }}
.stTabs [data-baseweb="tab-border"] {{ display: none; }}
.stTabs [data-baseweb="tab-panel"], .stTabs [role="tabpanel"] {{ padding-top: 28px !important; }}   /* breathing room between the tab bar and the first heading */
/* keyboard focus on a tab: soft pink pill instead of a hard outline box (the pink underline marks the open tab) */
.stTabs :is([data-baseweb="tab"], [role="tab"]):focus-visible {{ outline: none !important; background: {BLUE_SOFT}; border-radius: 6px; }}
.stTabs :is([data-baseweb="tab"], [role="tab"]):focus:not(:focus-visible) {{ outline: none !important; }}

/* ---------- sections ---------- */
.hb-sec {{ margin: 0; padding-bottom: 6px; }}
/* Streamlit pulls text blocks up by 16px; cancel that under section headings so the chart or table below gets real space */
[data-testid="stMarkdownContainer"]:has(.hb-sec) {{ margin-bottom: 0 !important; }}
/* side-by-side blocks (two charts, two tables) keep a clear gutter and wrap with space on narrow screens */
[data-testid="stMain"] [data-testid="stHorizontalBlock"]:has(.hb-sec) {{ column-gap: 32px; row-gap: 28px; }}
.hb-sec-gap {{ padding-top: 28px; }}
.hb-sec h3 {{ font-size: 17px; font-weight: 700; color: {INK}; margin: 0; letter-spacing: -.01em; padding: 0; line-height: 1.3; }}
.hb-sec p {{ font-size: 13px; color: {MUTED}; margin: 2px 0 0 0; }}
.hb-note {{ font-size: 12.5px; color: {MUTED}; line-height: 1.5; margin-top: 4px; }}
.hb-meta {{ padding: 2px 0 8px 0; }}   /* space between a summary line and the cards under it */
[data-testid="stMarkdownContainer"]:has(.hb-meta) {{ margin-bottom: 0 !important; }}
.hb-player {{ display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin: 4px 0 2px 0; }}
.hb-player h2 {{ font-size: 22px; font-weight: 750; letter-spacing: -.02em; margin: 0; padding: 0; color: {INK}; }}
.hb-chip {{ font-size: 12px; font-weight: 500; color: {INK}; background: {CARD}; border: 1px solid {LINE}; border-radius: 6px; padding: 2px 8px; }}
.hb-chip.pink {{ color: {PINK_DEEP}; background: {PINK_SOFT}; border-color: {PINK_LINE}; }}
.hb-method ol {{ padding-left: 18px; margin: 0; }}
.hb-method li {{ font-size: 14px; color: {INK}; margin-bottom: 8px; line-height: 1.5; }}
.hb-method li b {{ font-weight: 600; }}

/* ---------- surfaces & widgets (flat) ---------- */
[data-testid="stPlotlyChart"] {{ background: {CARD}; border: 1px solid {LINE}; border-radius: 8px; padding: 6px 8px 2px 8px; box-shadow: {SHADOW}; }}
[data-testid="stDataFrame"] {{ border: 1px solid {LINE}; border-radius: 8px; overflow: hidden; }}
[data-testid="stCaptionContainer"] p {{ color: {MUTED}; }}
.stButton button, .stDownloadButton button {{ border-radius: 8px; font-weight: 500; font-size: 13px; background: {CARD};
  border: 1px solid {LINE}; transition-property: scale, border-color; transition-duration: 150ms; transition-timing-function: ease-out; }}
@media (hover: hover) {{ .stButton button:hover, .stDownloadButton button:hover {{ border-color: {PINK}; color: {PINK_DEEP}; }} }}
[data-baseweb="select"] > div {{ background: {CARD} !important; border-radius: 8px !important; border: 1px solid {LINE} !important;
  transition-property: border-color; transition-duration: 150ms; transition-timing-function: ease-out; }}
[data-baseweb="select"] > div:focus-within {{ border-color: {PINK} !important; }}
@media (hover: hover) {{ [data-baseweb="select"] > div:hover {{ border-color: {PINK_LINE} !important; }} }}
[data-baseweb="tag"] {{ background: {BLUE_SOFT} !important; color: {BLUE_INK} !important; }}

/* compact inline dropdowns (view / colour), like a filter bar */
.st-key-hb_controls {{ margin: 2px 0 2px 0; }}
.st-key-hb_controls [data-baseweb="select"] > div {{ min-height: 34px !important; height: 34px; border-radius: 8px !important;
  border: 1px solid {LINE} !important; box-shadow: {SHADOW}; padding-left: 4px; }}
.st-key-hb_controls [data-baseweb="select"] > div:focus-within {{ border-color: {PINK} !important; box-shadow: 0 0 0 3px rgba(229,0,125,.14); }}
.st-key-hb_controls [data-baseweb="select"] div[value], .st-key-hb_controls [data-baseweb="select"] span,
.st-key-hb_controls [data-baseweb="select"] input {{ font-size: 13px !important; font-weight: 500; color: {INK}; }}
.st-key-hb_controls [data-baseweb="select"] svg {{ color: {INK}; width: 18px; }}
[data-testid="stHeaderActionElements"], .hb-sec h3 a {{ display: none !important; }}
ul[role="listbox"] li[aria-selected="true"] {{ background: {BLUE_SOFT} !important; color: {BLUE_INK} !important; font-weight: 600; }}

/* dropdowns (this Streamlit uses react-aria: the box is [role="group"]) */
[data-testid="stSelectbox"] [role="group"], [data-testid="stMultiSelect"] [role="group"] {{
  background: {CARD} !important; border: 1px solid {LINE} !important; border-radius: 8px !important; box-shadow: {SHADOW};
  transition-property: border-color, box-shadow; transition-duration: 150ms; transition-timing-function: ease-out; }}
[data-testid="stSelectbox"] [role="group"]:focus-within, [data-testid="stMultiSelect"] [role="group"]:focus-within {{
  border-color: {PINK} !important; box-shadow: 0 0 0 3px rgba(229,0,125,.14); }}
@media (hover: hover) {{ [data-testid="stSelectbox"] [role="group"]:hover, [data-testid="stMultiSelect"] [role="group"]:hover {{
  border-color: {PINK_LINE} !important; }} }}
[data-testid="stSelectbox"] [role="group"] button, [data-testid="stSelectbox"] [role="group"] [role="separator"] {{
  border: none !important; box-shadow: none !important; background: transparent !important; }}
[role="listbox"] [role="option"][aria-selected="true"] {{ background: {BLUE_SOFT} !important; color: {BLUE_INK} !important; font-weight: 600; }}
:is(.st-key-hb_controls, .st-key-hb_filterbar) [data-testid="stSelectbox"] [role="group"] {{ min-height: 34px !important; height: 34px; padding: 0 2px 0 4px; }}
:is(.st-key-hb_controls, .st-key-hb_filterbar) [data-testid="stSelectbox"] input {{ font-size: 13px !important; font-weight: 500; color: {INK}; height: 32px; }}
:is(.st-key-hb_controls, .st-key-hb_filterbar) [data-testid="stSelectbox"] svg {{ width: 16px; height: 16px; color: {INK}; }}
/* one arrow everywhere: every dropdown (top bar, sidebar, filters, country picker) uses the same 16px ink chevron */
:is([data-testid="stSelectbox"], [data-testid="stMultiSelect"]) [role="group"] svg {{ width: 16px !important; height: 16px !important; color: {INK} !important; }}
/* one hover everywhere: soft pink row for dropdown options and the country checklist */
@media (hover: hover) {{
  [role="listbox"] [role="option"]:hover {{ background: {BLUE_SOFT} !important; }}
  .st-key-hb_cty_list [data-testid="stCheckbox"]:hover {{ background: {BLUE_SOFT}; }}
}}
[role="listbox"] [role="option"][data-focused="true"] {{ background: {BLUE_SOFT} !important; }}
.st-key-hb_cty_list [data-testid="stCheckbox"] {{ border-radius: 6px; padding: 0 6px; transition: background-color .12s ease-out; }}
/* chart hover card: same surface as the KPI cards (white, soft pink edge, light shadow) */
.js-plotly-plot .hoverlayer .hovertext path {{ fill: {CARD} !important; stroke: {PINK_LINE} !important; stroke-width: 1px !important;
  filter: drop-shadow(0 4px 12px rgba(37,34,43,.10)); }}
.st-key-hb_controls [data-testid="stHorizontalBlock"], .st-key-hb_filterbar [data-testid="stHorizontalBlock"] {{ gap: 8px; }}
.st-key-hb_filterbar {{ margin: -4px 0 4px 0; }}
.st-key-hb_filterbar [data-testid="stTextInput"] [data-baseweb="input"], .st-key-hb_filterbar [data-testid="stTextInput"] > div > div {{
  min-height: 34px; border-radius: 8px !important; border: 1px solid {LINE} !important; background: {CARD} !important; box-shadow: {SHADOW}; }}
.st-key-hb_filterbar [data-testid="stTextInput"] input {{ font-size: 13px !important; height: 32px; }}
.st-key-hb_filterbar [data-testid="stTextInput"] :focus-within {{ border-color: {PINK} !important; }}
.st-key-hb_filterbar iframe {{ display: block; }}

/* segmented controls: compact, pink selected */
[data-testid="stButtonGroup"] [role="radiogroup"] {{ background: {BG}; border: 1px solid {LINE}; border-radius: 8px; padding: 2px; gap: 2px; flex-wrap: wrap; }}
button[data-variant="segmented_control"] {{ border: none !important; border-radius: 6px !important; background: transparent !important;
  min-height: 30px; padding: 3px 12px !important; transition-property: background-color, scale; transition-duration: 150ms; transition-timing-function: ease-out; }}
button[data-variant="segmented_control"] p {{ font-size: 13px; font-weight: 500; color: {INK}; }}
@media (hover: hover) {{ button[data-variant="segmented_control"]:not([aria-checked="true"]):hover {{ background: {BLUE_SOFT} !important; }} }}
button[data-variant="segmented_control"][aria-checked="true"] {{ background: {PINK} !important; box-shadow: 0 1px 2px rgba(201,0,104,.25) !important; }}
button[data-variant="segmented_control"][aria-checked="true"] p {{ color: #fff !important; font-weight: 600; }}
@media (prefers-reduced-motion: no-preference) {{
  .stButton button:not(:disabled):active, .stDownloadButton button:not(:disabled):active,
  button[data-variant="segmented_control"]:not(:disabled):active {{ scale: 0.96; }}
}}

/* ---------- leaderboard ---------- */
.hb-lbwrap {{ background: {CARD}; border: 1px solid {LINE}; border-radius: 8px; box-shadow: {SHADOW}; overflow-x: auto; }}
.hb-lb {{ width: 100%; border-collapse: collapse; font-size: 13.5px; }}
.hb-lb th {{ text-align: left; font-size: 11px; font-weight: 600; letter-spacing: .07em; text-transform: uppercase; color: {MUTED};
  padding: 10px 14px; border-bottom: 1px solid {LINE}; white-space: nowrap; }}
.hb-lb td {{ padding: 10px 14px; border-bottom: 1px solid {GRID}; color: {INK}; vertical-align: middle; }}
.hb-lb tr:last-child td {{ border-bottom: none; }}
.hb-lb th, .hb-lb td {{ border-left: none !important; border-right: none !important; border-top: none !important; }}
.hb-lb thead tr {{ background: {CARD}; }}
@media (max-width: 760px) {{ .hb-lb th:nth-child(3), .hb-lb td:nth-child(3) {{ display: none; }} .hb-bar {{ display: none; }} }}
.hb-lb tr.first td {{ background: #FFF7FB; }}
.hb-lb .num {{ text-align: right; white-space: nowrap; }}
.hb-lb .pl b {{ font-weight: 600; }}
.hb-lb .pl small {{ display: block; font-size: 11.5px; color: {MUTED}; }}
.hb-rank {{ display: inline-flex; width: 26px; height: 26px; border-radius: 50%; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 700; color: {MUTED}; background: {BG}; border: 1px solid {LINE}; }}
.hb-medal {{ display: inline-flex; width: 26px; height: 26px; align-items: center; justify-content: center; font-size: 20px; line-height: 1; }}
.hb-rank.m1 {{ color: #fff; background: {GOLD}; border-color: {GOLD}; }}
.hb-rank.m2 {{ color: #fff; background: {SILVER}; border-color: {SILVER}; }}
.hb-rank.m3 {{ color: #fff; background: {BRONZE}; border-color: {BRONZE}; }}
.hb-bar {{ display: inline-block; vertical-align: middle; height: 6px; border-radius: 3px; background: {PINK}; margin-right: 10px; }}
.hb-lb tr.first .hb-bar {{ background: {PINK_DEEP}; }}

/* ---------- assistant: floating bottom-left ---------- */
/* floating at the bottom-right of the page */
.st-key-hb_chat {{ position: fixed; right: 24px; bottom: 20px; z-index: 999990; width: auto !important; }}
.st-key-hb_chat [data-testid="stPopoverButton"] {{
  background: {PINK} !important; color: #fff !important; border: none !important; border-radius: 999px !important;
  min-height: 52px; padding: 10px 26px 10px 22px !important; gap: 10px;
  box-shadow: 0 8px 22px rgba(201,0,104,.30), 0 2px 6px rgba(201,0,104,.20) !important;
  transition-property: background-color, scale; transition-duration: 150ms; transition-timing-function: ease-out; }}
@media (hover: hover) {{ .st-key-hb_chat [data-testid="stPopoverButton"]:hover {{ background: {PINK_DEEP} !important; }} }}
@media (prefers-reduced-motion: no-preference) {{ .st-key-hb_chat [data-testid="stPopoverButton"]:active {{ scale: .96; }} }}
.st-key-hb_chat [data-testid="stPopoverButton"] p {{ font-size: 17px !important; font-weight: 600 !important; }}
.st-key-hb_chat [data-testid="stPopoverButton"] [data-testid="stIconMaterial"] {{ font-size: 26px !important; }}
/* hide the dropdown chevron so it reads as a chat button, not a menu */
.st-key-hb_chat [data-testid="stPopoverButton"] > div > div:last-child:not(:first-child) {{ display: none !important; }}
.st-key-hb_chat [data-testid="stPopover"] button p, .st-key-hb_chat [data-testid="stPopover"] button span {{ color: #fff !important; }}
[data-testid="stPopoverBody"] {{ width: min(400px, 92vw) !important; }}
/* Country filter: popover styled like the other dropdowns, opening a checkbox list */
.st-key-hb_cty [data-testid="stPopoverButton"] {{ min-height: 34px !important; height: 34px !important; width: 100%; padding: 0 10px 0 12px !important;
  background: {CARD} !important; border: 1px solid {LINE} !important; border-radius: 8px !important; justify-content: space-between; box-shadow: none !important; }}
@media (hover: hover) {{ .st-key-hb_cty [data-testid="stPopoverButton"]:hover {{ border-color: {PINK_LINE} !important; }} }}
.st-key-hb_cty [data-testid="stPopoverButton"] p {{ font-size: 13px !important; font-weight: 500 !important; color: {INK} !important;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }}
.st-key-hb_cty [data-testid="stPopoverButton"] > div {{ width: 100% !important; justify-content: space-between !important; }}
.st-key-hb_cty [data-testid="stPopoverButton"] > div > div:first-child {{ flex: 1 1 auto; min-width: 0; justify-content: flex-start !important; }}
.st-key-hb_cty [data-testid="stPopoverButton"] [data-testid="stIconMaterial"] {{ font-size: 16px !important; width: 16px; color: {INK}; }}
.st-key-hb_cty [data-testid="stPopoverButton"] > div > div:last-child {{ width: 18px !important; height: 18px !important; }}
[data-testid="stPopoverBody"]:has(.st-key-hb_cty_list) {{ width: 280px !important; padding: 12px !important; }}
.st-key-hb_cty_list [data-testid="stCheckbox"] label {{ min-height: 30px; align-items: center; }}
.st-key-hb_cty_list [data-testid="stCheckbox"] p {{ font-size: 13.5px; color: {INK}; }}
.st-key-hb_chat [data-testid="InputInstructions"], [data-testid="stPopoverBody"] [data-testid="InputInstructions"] {{ display: none; }}
.hb-chat-head {{ display: flex; flex-direction: column; gap: 2px; margin-bottom: 4px; }}
.hb-chat-head b {{ font-size: 15px; color: {INK}; }}
.hb-chat-head span {{ font-size: 12px; color: {MUTED}; }}
.st-key-hb_chat_msgs {{ border: 1px solid {LINE} !important; border-radius: 8px; background: {BG}; }}
.st-key-hb_chat_msgs [data-testid="stChatMessage"] {{ padding: 6px 8px; background: transparent; }}
.st-key-hb_chat_msgs p, .st-key-hb_chat_msgs li {{ font-size: 13px; }}

/* ---------- page-load loader + first-load entrance ---------- */
.hb-loader {{ position: fixed; inset: 0; z-index: 999999; display: grid; place-items: center; background: {BG};
  animation: hb-loader-out 300ms ease-out 700ms both; pointer-events: none; will-change: opacity; }}
.hb-loader-box {{ display: flex; flex-direction: column; align-items: center; gap: 12px; }}
.hb-loader-ball {{ width: 56px; height: 56px; border-radius: 50%; position: relative; background: {PINK}; }}
.hb-loader-ball::before, .hb-loader-ball::after {{ content: ""; position: absolute; top: 7px; bottom: 7px; width: 20px;
  border: 2px dashed rgba(255,255,255,.9); border-radius: 50%; }}
.hb-loader-ball::before {{ left: 5px; border-right-color: transparent; border-top-color: transparent; border-bottom-color: transparent; }}
.hb-loader-ball::after {{ right: 5px; border-left-color: transparent; border-top-color: transparent; border-bottom-color: transparent; }}
.hb-loader-word {{ font-size: 18px; font-weight: 800; color: {INK}; letter-spacing: -.02em; }}
.hb-loader-word b {{ color: {PINK}; }}
.hb-loader-sub {{ font-size: 12.5px; color: {MUTED}; }}
.hb-loader-bar {{ width: 120px; height: 3px; border-radius: 3px; background: {PINK_SOFT}; overflow: hidden; }}
.hb-loader-bar i {{ display: block; height: 100%; width: 40%; border-radius: 3px; background: {PINK}; }}
@keyframes hb-loader-out {{ from {{ opacity: 1; visibility: visible; }} to {{ opacity: 0; visibility: hidden; }} }}
@keyframes hb-spin {{ to {{ rotate: 360deg; }} }}
@keyframes hb-bar {{ from {{ translate: -100% 0; }} to {{ translate: 260% 0; }} }}
@keyframes hb-in {{ from {{ opacity: 0; filter: blur(4px); translate: 0 12px; }} to {{ opacity: 1; filter: blur(0); translate: 0 0; }} }}
@keyframes hb-fade {{ from {{ opacity: 0; }} to {{ opacity: 1; }} }}
@media (prefers-reduced-motion: no-preference) {{
  .hb-loader-ball {{ animation: hb-spin 1.1s linear infinite; }}
  .hb-loader-bar i {{ animation: hb-bar 1s ease-in-out infinite; }}
}}
/* "The brief, answered" cards (Methodology tab) */
.hb-brief {{ display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 4px 0 18px; }}
.hb-bcard {{ --hc: #E91E8C; border: 1px solid {LINE}; border-top: 3px solid var(--hc); border-radius: 12px; padding: 14px 16px;
  background: color-mix(in srgb, var(--hc) 5%, #FFFFFF); }}
.hb-bcard.c1 {{ --hc: #7C3AED; }} .hb-bcard.c2 {{ --hc: #2563EB; }} .hb-bcard.c3 {{ --hc: #0284C7; }} .hb-bcard.c4 {{ --hc: #0F766E; }} .hb-bcard.c5 {{ --hc: #B45309; }}
.hb-bcard header {{ display: flex; gap: 10px; align-items: flex-start; margin-bottom: 6px; }}
.hb-bcard .n {{ flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; background: var(--hc); color: #fff; font: 700 12px/1 Manrope, Inter, sans-serif; }}
.hb-bcard h4 {{ margin: 0; color: var(--hc); font: 700 15px/1.3 Manrope, Inter, sans-serif; }}
.hb-bcard header p {{ margin: 2px 0 0; font-size: 12px; color: {MUTED}; font-style: italic; }}
.hb-bcard ul {{ margin: 4px 0 0; padding-left: 18px; font-size: 13px; line-height: 1.55; }}
.hb-bcard li {{ margin: 0 0 4px; }}
.hb-bcard:nth-child(7) {{ grid-column: 1 / -1; }}
@media (max-width: 900px) {{ .hb-brief {{ grid-template-columns: 1fr; }} .hb-bcard:nth-child(7) {{ grid-column: auto; }} }}
/* blue + pink theme: Manrope headings and figures (17 Nov 2026) */
h1, h2, h3, .hb-title, .hb-kpi-value, .hb-word {{ font-family: Manrope, Inter, -apple-system, sans-serif !important; }}
.hb-kpi-value {{ font-weight: 800; }}
</style>
"""

LOGO = f"""<svg width="30" height="30" viewBox="0 0 36 36" aria-hidden="true">
<circle cx="18" cy="18" r="17" fill="{PINK}"/>
<path d="M11.5 5.5c4 4.2 4 20.8 0 25" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-dasharray="2.2 2.4"/>
<path d="M24.5 5.5c-4 4.2-4 20.8 0 25" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-dasharray="2.2 2.4"/>
</svg>"""

RR_LOGO = Path(__file__).parent / "assets" / "rr_logo.png"


# ------------------------------------------------------------------ blocks
def inject_css():
    st.markdown(CSS, unsafe_allow_html=True)


def html(s):
    st.markdown(s, unsafe_allow_html=True)


def _rr_logo_uri():
    return "data:image/png;base64," + base64.b64encode(RR_LOGO.read_bytes()).decode() if RR_LOGO.exists() else ""


def loader():
    """Branded overlay shown once per page load; fades out by itself (no interaction blocked)."""
    html('<div class="hb-loader" role="status" aria-live="polite" aria-label="Loading pressure ratings">'
         '<div class="hb-loader-box"><div class="hb-loader-ball" aria-hidden="true"></div>'
         '<div class="hb-loader-word">Halla <b>BOL</b></div><div class="hb-loader-sub">Loading pressure ratings</div>'
         '<div class="hb-loader-bar" aria-hidden="true"><i></i></div></div></div>')


def entrance():
    """First load only: header, KPI cards and charts enter in a 100 ms stagger (fade only under reduced motion)."""
    html("""<style>
@media (prefers-reduced-motion: no-preference) {
  .hb-head { animation: hb-in 300ms ease-out 700ms both; }
  .hb-kpi { animation: hb-in 300ms ease-out both; }
  .hb-kpi:nth-child(1) { animation-delay: 800ms; } .hb-kpi:nth-child(2) { animation-delay: 900ms; }
  .hb-kpi:nth-child(3) { animation-delay: 1000ms; } .hb-kpi:nth-child(4) { animation-delay: 1100ms; }
  .hb-kpi:nth-child(5) { animation-delay: 1200ms; }
  .stTabs, [data-testid="stPlotlyChart"] { animation: hb-in 300ms ease-out 1100ms both; }
}
@media (prefers-reduced-motion: reduce) {
  .hb-head, .hb-kpi, .stTabs { animation: hb-fade 300ms ease-out 700ms both; }
}
</style>""")


def reload_page():
    """Full browser reload (new session): resets every filter, the open tab and the scroll position."""
    import streamlit.components.v1 as components
    components.html("<script>setTimeout(function(){window.top.location.reload();}, 80);</script>", height=0)


def brand():
    """Sidebar identity, led by the Rajasthan Royals logo (falls back to the ball mark if the file is missing)."""
    rr = _rr_logo_uri()
    mark = f'<img class="hb-brand-rr" src="{rr}" alt="Rajasthan Royals"/>' if rr else LOGO
    html(f"""<div class="hb-brand">{mark}<div><div class="hb-word">Halla <b>BOL</b></div>
<div class="hb-tag">Cricket Analytics &amp; Pressure Ratings</div></div></div>
<div class="hb-forrr">For <b>Rajasthan Royals</b> · SupeRR Selector S2</div>
<div class="hb-side-label">Rankings for</div>""")


def side_label(text):
    html(f'<div class="hb-side-label">{escape(text)}</div>')


def slider_row(label, value_text, help_text=None):
    """Label left, current value right (aligned for every slider)."""
    t = f' title="{escape(help_text)}"' if help_text else ""
    html(f'<div class="hb-srow"{t}><span>{escape(label)}</span><b>{escape(str(value_text))}</b></div>')


def header(title, suffix, sub, context, submitted):
    status = ('<div class="hb-status ok"><i></i>Submitted settings</div>' if submitted else
              '<div class="hb-status custom"><i></i>Custom settings: rankings differ from the report</div>')
    rr = _rr_logo_uri()
    img = f'<img src="{rr}" alt="Rajasthan Royals logo"/>' if rr else ""
    html(f"""<div class="hb-head"><div>
<div class="hb-crumb">{img}<span>Halla <span class="bol">BOL</span></span><span class="sep">|</span><span class="rr">Rajasthan Royals</span></div>
<div class="hb-title">{escape(title)} <span>· {escape(suffix)}</span></div>
<p class="hb-sub">{escape(sub)} <em>{escape(context)}</em></p></div>{status}</div>""")


KPI_TONES = ["pink", "blue", "teal", "purple", "amber"]          # cycled when a card sets no tone
KPI_ICON = {
    "users": '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    "eye": '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    "check": '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
    "alert": '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
    "bolt": '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
}


def kpis(items):
    """items: list of dicts(label, value, sub=None, help=None, unit=None, tone=None, icon=None).
    Each card gets an accent colour (tone) and an optional decorative icon, matching the web dashboard."""
    cards = []
    for i, k in enumerate(items):
        tone = k.get("tone") or KPI_TONES[i % len(KPI_TONES)]
        ico = (f'<span class="hb-kpi-ico" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" '
               f'stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">{KPI_ICON[k["icon"]]}</svg></span>'
               if k.get("icon") in KPI_ICON else "")
        q = f'<span class="q" title="{escape(k["help"])}">?</span>' if k.get("help") else ""
        unit = f' <small>{escape(k["unit"])}</small>' if k.get("unit") else ""
        sub = f'<div class="hb-kpi-sub">{escape(k["sub"])}</div>' if k.get("sub") else ""
        cards.append(f'<div class="hb-kpi t-{tone}"><div class="hb-kpi-label">{ico}{escape(k["label"])}{q}</div>'
                     f'<div class="hb-kpi-value">{escape(str(k["value"]))}{unit}</div>{sub}</div>')
    html(f'<div class="hb-kpis" style="--n:{len(items)}">{"".join(cards)}</div>')


def section(title, sub=None, space=False):
    """Section heading. space=True adds a top gap when the heading follows a chart or card."""
    html(f'<div class="hb-sec{" hb-sec-gap" if space else ""}"><h3>{escape(title)}</h3>{f"<p>{escape(sub)}</p>" if sub else ""}</div>')


def brand_card(title, text):
    """RR logo, product name and a short message: used on the hosted login screen."""
    rr = _rr_logo_uri()
    img = f'<img src="{rr}" alt="Rajasthan Royals logo" style="height:88px;display:block;margin:0 auto 12px"/>' if rr else ""
    html(f'<div style="text-align:center;padding-bottom:12px">{img}<div class="hb-word" style="font-size:24px">Halla <b>BOL</b></div>'
         f'<div style="font-weight:600;color:{INK};margin:14px 0 4px">{escape(title)}</div>'
         f'<div class="hb-note">{escape(text)}</div></div>')


def caption(text):
    """Small muted line with room below it (use under a chart or above cards)."""
    html(f'<div class="hb-note hb-meta">{text}</div>')


def note(text):
    html(f'<div class="hb-note">{text}</div>')


def player_head(name, chips):
    c = "".join(f'<span class="hb-chip{" pink" if i == 0 else ""}">{escape(x)}</span>' for i, x in enumerate(chips) if x)
    html(f'<div class="hb-player"><h2>{escape(name)}</h2>{c}</div>')


def leaderboard(df):
    """Leaderboard view: rank (gold/silver/bronze for the top three), player, team, pressure rating, matches, pressure balls.
    Uses exactly the rows passed in (the same filtered ranking the chart uses)."""
    if df.empty:
        return
    top = df.score.max()
    rows = []
    for _, r in df.iterrows():
        k = int(r["rank"])
        team = r.ipl_2026_team if r.ipl_2026_team != "None" else "No IPL 2026 squad"
        width = max(4, 90 * r.score / top) if top > 0 else 4
        rows.append(f'<tr class="{"first" if k == 1 else ""}"><td>{f'<span class="hb-medal" title="Rank {k}">{MEDAL_ICON[k]}</span>' if k <= 3 else f'<span class="hb-rank">{k}</span>'}</td>'
                    f'<td class="pl"><b>{escape(r["name"])}</b><small>{escape(r.country)}{f" · overall #{int(r.overall_rank)}" if "overall_rank" in r and int(r.overall_rank) != k else ""}</small></td>'
                    f'<td>{escape(team)}</td>'
                    f'<td class="num"><span class="hb-bar" style="width:{width:.0f}px"></span>{r.score:.2f}</td>'
                    f'<td class="num">{int(r.matches)}</td><td class="num">{int(r.pn)}</td></tr>')
    html('<div class="hb-lbwrap"><table class="hb-lb"><thead><tr><th>Rank</th><th>Player</th><th>Team</th>'
         '<th class="num">Pressure rating</th><th class="num" title="Rated matches played: IPL and T20Is between established nations">Matches</th>'
         '<th class="num">Pressure balls</th></tr></thead><tbody>'
         + "".join(rows) + "</tbody></table></div>")


# ------------------------------------------------------------------ charts
def style_fig(fig, height=None, title=None, legend=True):
    fig.update_layout(
        template="simple_white",
        font=dict(family=FONT, size=12, color=INK),
        paper_bgcolor=CARD, plot_bgcolor=CARD,
        margin=dict(l=6, r=18, t=46 if title else 14, b=8),
        title=dict(text=title, x=0, xanchor="left", font=dict(size=14, color=INK, family=FONT)) if title else None,
        hoverlabel=dict(bgcolor=CARD, bordercolor=PINK_LINE, align="left", font=dict(family=FONT, size=12.5, color=INK)),
        showlegend=legend,
        legend=dict(orientation="h", yanchor="bottom", y=1.0, xanchor="right", x=1, title_text="",
                    font=dict(size=11.5, color=MUTED), bgcolor="rgba(0,0,0,0)"),
        barcornerradius=3,
    )
    fig.update_xaxes(showgrid=True, gridcolor=GRID, zeroline=False, linecolor=LINE, ticks="",
                     tickfont=dict(color=MUTED, size=11), title_font=dict(color=MUTED, size=12))
    fig.update_yaxes(showgrid=True, gridcolor=GRID, zeroline=False, linecolor=LINE, ticks="",
                     tickfont=dict(color=MUTED, size=11), title_font=dict(color=MUTED, size=12))
    if height:
        fig.update_layout(height=height)
    return fig


def color_map(values, kind):
    vals = list(dict.fromkeys(values))
    fixed = {"Overseas": {"Indian": PINK, "Overseas": INK_SOFT},
             "Best phase": {"Powerplay": PINK, "Middle": INK_SOFT, "Death": "#F49AC8", "Mixed": FADED}}
    if kind in fixed:
        return fixed[kind]
    return {v: PALETTE[i % len(PALETTE)] for i, v in enumerate(vals)}


def _ylabel(rank, name):
    dot = f"{MEDAL_ICON[rank]} " if rank in MEDAL_ICON else ""
    weight = "<b>{}</b>" if rank == 1 else "{}"
    return f"{dot}<span style='color:{MUTED}'>{rank}</span>   " + weight.format(escape(name))


def ranking_chart(df, group_col=None, group_kind=None, rate_label="", rate_fmt=".1f"):
    """Horizontal bars in rank order. Top three get gold/silver/bronze rank dots; first place a deeper pink bar."""
    df = df.copy()
    df["ylab"] = [_ylabel(int(r), n) for r, n in zip(df["rank"], df["name"])]
    order = df["ylab"].tolist()[::-1]
    if "overall_rank" not in df:
        df["overall_rank"] = df["rank"]
    cd = df[["name", "country", "ipl_2026_team", "pn", "p_rv100", "consistency", "pressure_rate", "matches", "overall_rank"]].values
    hover = ("<b>%{customdata[0]}</b><br>%{customdata[1]} · %{customdata[2]}<br>"
             "Pressure rating <b>%{x:.2f}</b><br>Matches %{customdata[7]}<br>Pressure balls %{customdata[3]}<br>"
             "Overall rank #%{customdata[8]}<br>Pressure value %{customdata[4]:+.1f} per 100 balls<br>Consistency %{customdata[5]:.2f}<br>"
             f"{rate_label} %{{customdata[6]:{rate_fmt}}}<extra></extra>")
    fig = go.Figure()
    if group_col is None:
        colors = [PINK if int(r) == 1 else MARK for r in df["rank"]]   # leader pink, the rest quiet blue (as the web)
        fig.add_bar(x=df.score, y=df.ylab, orientation="h", marker_color=colors, customdata=cd, hovertemplate=hover,
                    text=df.score.map(lambda v: f"{v:.2f}"), textposition="outside", cliponaxis=False,
                    textfont=dict(color=INK, size=12), showlegend=False)
    else:
        cmap = color_map(df[group_col], group_kind)
        for g in dict.fromkeys(df[group_col]):
            m = (df[group_col] == g).values
            fig.add_bar(x=df.score[m], y=df.ylab[m], orientation="h", name=str(g), marker_color=cmap.get(g, PINK),
                        customdata=cd[m], hovertemplate=hover, text=df.score[m].map(lambda v: f"{v:.2f}"),
                        textposition="outside", cliponaxis=False, textfont=dict(color=INK, size=12))
    style_fig(fig, height=max(150, 36 * len(df) + 80), legend=group_col is not None)
    # Two aligned label columns drawn as annotations: [medal dot + rank] then [name], both left-aligned.
    name_w = int(max(len(n) for n in df["name"]) * 7.6) + 12        # ~7.6 px per character at 13 px
    rank_w = 52
    left = rank_w + name_w + 10
    fig.update_layout(bargap=0.38, margin=dict(l=left, r=44, t=30 if group_col else 8, b=6))
    fig.update_yaxes(categoryorder="array", categoryarray=order, showgrid=False, linecolor="rgba(0,0,0,0)",
                     showticklabels=False)
    for y, rank, name in zip(df["ylab"], df["rank"], df["name"]):
        rank = int(rank)
        fig.add_annotation(xref="paper", x=0, xshift=-left - 2, xanchor="left", yref="y", y=y, showarrow=False,
                           text=MEDAL_ICON.get(rank, ""), font=dict(size=20, family=FONT))
        fig.add_annotation(xref="paper", x=0, xshift=-left + 22, xanchor="left", yref="y", y=y, showarrow=False,
                           text=f"<span style='color:{MUTED}'>{rank}</span>", font=dict(size=13, family=FONT))
        fig.add_annotation(xref="paper", x=0, xshift=-left + rank_w, xanchor="left", yref="y", y=y, showarrow=False,
                           text=f"<b>{escape(name)}</b>" if rank == 1 else escape(name),
                           font=dict(size=13, color=INK, family=FONT))
    fig.update_xaxes(title_text="Pressure rating", rangemode="tozero", tickformat=".1f")
    return fig


VOICE_HTML = """<!doctype html><html><head><style>
body { margin: 0; font-family: Inter, -apple-system, 'Segoe UI', sans-serif; background: transparent; }
.wrap { display: flex; align-items: center; justify-content: center; height: 46px; }
button { width: 36px; height: 36px; border-radius: 50%; border: 1px solid #EBE5EB; background: #fff; color: #C90068;
  display: grid; place-items: center; cursor: pointer; padding: 0;
  transition-property: background-color, color, scale; transition-duration: 150ms; transition-timing-function: ease-out; }
button:focus-visible { outline: 2px solid #E5007D; outline-offset: 2px; }
@media (hover: hover) { button:hover { background: #FCEAF3; } }
@media (prefers-reduced-motion: no-preference) { button:active { scale: .96; } }
button.on { background: #E5007D; color: #fff; border-color: #E5007D; }
button.err { border-color: #E5007D; }
@media (prefers-reduced-motion: no-preference) { button.on { animation: pulse 1s ease-in-out infinite alternate; } }
@keyframes pulse { from { background: #E5007D; } to { background: #C90068; } }
</style></head><body><div class="wrap">
<button id="mic" type="button" aria-label="Voice search: say a player name" title="Voice search: say a player name">
<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
 stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/>
<path d="M12 18v4"/></svg></button></div>
<script>
const P = window.parent, btn = document.getElementById('mic');
const SR = P.SpeechRecognition || P.webkitSpeechRecognition || window.SpeechRecognition || window.webkitSpeechRecognition;
const BASE = 'Search player, or tap the mic and say a name';
const MSG = {
  'audio-capture': 'No microphone. Set Mac Sound > Input to MacBook mic',
  'not-allowed': 'Mic blocked. Allow it via the icon left of the address',
  'service-not-allowed': 'Microphone blocked by the browser. Allow it for this site',
  'no-speech': "Didn't hear anything. Tap the mic and try again",
  'network': 'Voice search needs internet. Type the name instead',
  'aborted': 'Voice search stopped',
  'language-not-supported': 'Indian English speech is not available in this browser'
};
let timer = null;
function box() { return P.document.querySelector('input[aria-label="Search player"]'); }
function status(text, isErr) {                       // show the message inside the wide search box
  const inp = box(); if (!inp) return;
  inp.placeholder = text; btn.title = text; btn.classList.toggle('err', !!isErr);
  clearTimeout(timer);
  if (text !== BASE) timer = setTimeout(function () { status(BASE, false); }, isErr ? 7000 : 3000);
}
function setSearch(t) {
  const inp = box();
  if (!inp) return;
  inp.focus();
  Object.getOwnPropertyDescriptor(P.HTMLInputElement.prototype, 'value').set.call(inp, t);
  inp.dispatchEvent(new P.Event('input', { bubbles: true }));
  inp.dispatchEvent(new P.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
  inp.blur();
}
window.hbSetSearch = setSearch;
window.hbStatus = status; window.hbMsg = MSG;
let rec = null;
btn.onclick = function () {
  if (!SR) { status('Voice search works in Chrome or Edge. Type the name instead', true); return; }
  if (rec) { rec.abort(); return; }                  // second tap cancels
  rec = new SR(); rec.lang = 'en-IN'; rec.interimResults = false; rec.maxAlternatives = 1;
  btn.classList.add('on'); status('Listening… say a player name', false);
  rec.onresult = function (e) {
    let t = e.results[0][0].transcript.trim();
    t = t.replace(/^(search( for)?|show( me)?|find|look up|player)\\s+/i, '').replace(/[.?!]+$/, '');
    status('Heard "' + t + '"', false); setSearch(t);
  };
  rec.onerror = function (e) { status(MSG[e.error] || ('Voice search error: ' + e.error), true); try { rec.abort(); } catch (x) {} };
  rec.onend = function () { btn.classList.remove('on'); rec = null; };   // releases the microphone
  try { rec.start(); } catch (x) { btn.classList.remove('on'); rec = null; status('Could not start the microphone. Try again', true); }
};
</script></body></html>"""


def voice_search_button():
    """Mic button: browser speech recognition (Chrome / Edge, Indian English) types the spoken name into the
    'Search player' box. No extra packages; audio is handled by the browser's own speech service."""
    import streamlit.components.v1 as components
    components.html(VOICE_HTML, height=46)

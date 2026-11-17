"""All judgement calls in one place. Change a value here, then re-run: bash run_all.sh"""

# --- Report
TEAM_NAME = ""             # e.g. "Team Royal Analysts"; shown on the report title line if set

# --- Pressure definition
PRESSURE_Q = 0.25            # top 25% of legal balls by leverage = "pressure"
SENSITIVITY_QS = [0.20, 0.30]

# --- Eligibility
MIN_P_BALLS = 100            # pressure balls faced (batters) / bowled (bowlers)

# --- Opposition-quality rule
# Ratings count only balls from matches between established sides: IPL vs IPL, or T20Is between these nations.
# All other balls (associates, A-teams) still feed the models, context baselines and team-strength ratings.
STRONG_ONLY = True
STRONG_NATIONS = ["India", "Australia", "England", "South Africa", "New Zealand",
                  "West Indies", "Pakistan", "Sri Lanka", "Bangladesh", "Afghanistan"]
MIN_ALL_BALLS = 200          # all balls faced / bowled
RECENT_FROM = 2022           # 2022 = no recency filter (data starts 2022). Unstop: rankings irrespective of player status
INCLUDE_EMERGING = True      # Emerging Teams / Rising Stars Asia Cups (A-team cricket)
# Players who have represented these sides are left out of the RANKINGS.
# Empty on purpose: Unstop support confirmed (email, 14 Nov 2026) that auction eligibility must NOT
# affect the rankings; one list irrespective of a player's current status.
EXCLUDE_TEAMS = []

# --- Rating weights (must sum to 1)
W_PRESSURE = 0.60            # performance on pressure balls (context + opponent adjusted, shrunk)
W_DELTA = 0.15               # pressure minus the player's own normal level
W_CONSISTENCY = 0.25         # share of pressure matches where the player beat the context average

# --- Consistency
MIN_P_BALLS_MATCH = 6        # a match counts for consistency if the player had >= 6 pressure balls in it
CONSISTENCY_PRIOR = 8        # shrink success share toward league share, prior worth 8 matches

# --- Reliability
N_BOOT = 1000
SEED = 42

# ======================================================================================================
# Every other setting the pipeline uses (Rule R4.4: no hard-coded values in scripts). Values unchanged.
# ======================================================================================================

# --- Match phases (s01)
PHASE_PP_END = 6             # overs 1-6 = powerplay
PHASE_MID_END = 15           # overs 7-15 = middle, 16-20 = death

# --- Win-probability model (s02): gradient-boosted classifier with monotonic constraints
WP_MODEL = dict(max_depth=4, learning_rate=0.05, max_iter=300, min_samples_leaf=400, l2_regularization=1.0)
CV_FOLDS = 5                 # grouped-by-match cross-validation folds

# --- Context and opponent adjustment (s03)
CONTEXT_DECILES = 10         # context cells: competition x innings x phase x leverage decile
OPP_SHRINK_K = 1500          # opponent-strength shrinkage (balls)
OPP_ITERS = 3                # alternating batting/bowling strength passes
SHRINK_TAU_MIN_BALLS = 120   # players with this many balls estimate the between-player variance (empirical Bayes)

# --- Ranking (s03/s04)
TIE_GAP = 0.01               # ratings closer than this are a near-tie, ordered by bootstrap top-10 share
CI_QUANTILES = (0.05, 0.95)  # bootstrap 90% interval (5th and 95th percentiles)
SPLIT_EARLY_TO = 2024        # split-half: 2022-24 vs 2025-26
SPLIT_MIN_P_BALLS = 40       # pressure balls needed in a half to enter the split-half check

# --- Leverage vs fixed-threshold comparison (s05b): a typical rule, for comparison only
FIXED_RULE = dict(inn2_balls_left=60, inn2_rrr=9.5, inn2_wkts=6, inn2_rrr_gap=2.5, inn1_balls_left=30, inn1_wkts=5)
DECIDED_WP = (0.10, 0.90)    # win chance below / above = game already decided

# --- RR auction lens (s07) and dashboard (s09): context only, never used in the rankings
RR_TEAM_ID = 3
RR_SEASONS = (2025, 2026)
RR_MIN_PHASE_BALLS = 30      # pressure balls in a phase before a phase value is shown
RR_SQUAD_MIN_P_BALLS = 30
PHASE_SHRINK_K = 100         # light shrinkage for per-phase and per-season values
DASH_MIN_POOL = 30           # smallest pressure-ball sample shown in the dashboard
KEEPER_MIN_MATCHES = 5       # wicket-keeper label: kept in 5+ matches ...
KEEPER_MIN_SHARE = 0.20      # ... and in 20%+ of their playing XIs
PURE_BATTER_MAX_BALLS = 120  # "pure batter": under 20 overs bowled
RETENTION_SEASON = 2027

# --- Matchups panel (s10): dashboard player profile only
MU_MIN_ALL = 60              # balls per cell (all balls)
MU_MIN_P = 30                # balls per cell (pressure balls)
MU_K_FALLBACK = 100          # shrinkage when a dimension is too sparse to estimate
MU_SPEED_OK = (60, 170)      # km/h; 0 = missing, outside = recording error

# --- Report: recency / activity flags (Rule R5.3) and notable omissions (Rule 9)
FLAG_NO_IPL_SINCE = 2023     # flag a top-10 pick whose last IPL season is this or earlier, or who has no IPL match
FLAG_LAST_RATED_BEFORE = 2025  # flag a top-10 pick with no rated match in this season or later
NOTABLE_OMISSIONS = {        # widely expected names checked against the data (exact data-pack spelling)
    "bat": ["Rinku Singh", "Shashank Singh", "Jos Buttler", "Heinrich Klaasen", "Nicholas Pooran"],
    "bowl": ["Jasprit Bumrah", "Rashid Khan", "Varun Chakravarthy", "Matheesha Pathirana", "Abrar Ahmed"],
}
OMISSIONS_NEXT_RANKS = 2     # also explain the players ranked just outside the top 10 (#11, #12)

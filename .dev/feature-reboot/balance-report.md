# Feature-Reboot Balance & 60-Month Soak Report

- **Generated**: 2026-12-17
- **Tickets Covered**: `#12 [T-012]`, `#13 [T-013]`, `#14 [T-014]`
- **Verification Entrypoint**: `node game/tools/reboot-balance.mjs`
- **Other Gate Entrypoints**:
  - `node --test game/tests/reboot-ai.test.mjs`
  - `node game/tools/reboot-verify.mjs`

---

## 1. Finalized Core & AI Parameters

| Parameter | Final Value | Spec Envelope | Source |
|---|---|---|---|
| Tactical Skirmish Round Cap (`DEFAULT_TACTICAL_ROUNDS`) | **20 rounds** | 18–24 rounds | `game/src/core/reboot/tactical.js` |
| Monthly Active Troop Upkeep (`UPKEEP_GOLD_PER_1K` / `UPKEEP_RICE_PER_1K`) | **2 gold + 3 rice** per 1,000 soldiers | Light upkeep (manpower = 0) | `game/src/core/reboot/domestic.js` |
| Delegation Reserve Floor (`DEFAULT_UPKEEP_RESERVE_MONTHS` / `MIN_GOLD_RESERVE_FLOOR`) | **2 months**, min **200 gold** | Safety floor | `game/src/core/reboot/delegation.js` |
| AutoBattle Max Rounds (`DEFAULT_MAX_ROUNDS` / `DEFAULT_DAYS_PER_ROUND`) | **15 rounds**, **2 days/round** (max 30 days) | 15 rounds (30-day limit) | `game/src/core/reboot/autobattle.js` |
| AI Parity Tolerance (`AI_PARITY_MAX_WIN_DIFF_PP` / `AI_PARITY_MAX_CASUALTY_REL_DIFF`) | **<= 10.0 pp** win, **<= 20.0%** rel casualty | <= 10pp / <= 20% | `game/tools/reboot-balance.mjs` |
| Strategic AI Minimum Diplomacy Hit Floor (`MIN_AI_DIPLOMACY_HIT_PCT`) | **25%** (`previewCheck.p`) | >= 25% | `game/src/core/reboot/ai.js` |
| Difficulty Profiles (`AI_DIFFICULTY_PROFILES`) | L1: `1.45/1.65` atk/pass ratio, 0% econ<br>L2: `1.18/1.32` atk/pass ratio, 0% econ<br>L3: `1.05/1.20` atk/pass ratio, **+18%** non-player tax/harvest/conscript efficiency | +15%–20% L3 efficiency | `game/src/core/reboot/ai.js` |
| Monthly 12-Faction AI Runtime Budget (`SOAK_MAX_MONTH_AI_MS`) | **< 200 ms/month** | < 200ms | `game/tools/reboot-balance.mjs` |

---

## 2. Combat Balance Suite (100 Field + 200 Tactical + 200 Duel)

- **Seed base**: `31000` (tactical trial seeds derived via Knuth multiplicative hash `((31000 + offset + (i+1) * 2654435761) >>> 0) || 1`; strategy check verified directly through `field.js:previewStrategy` on `fire_attack`)
- **Elapsed**: `2376ms`

| Metric | Observed | Target | Status |
|---|---|---|---|
| Finalized Tactical Round Cap | `20 rounds` | `[18, 24]` | **PASS** |
| Field+Tactical 100 Battles | `100/100 ok (39 att wins)` | `100/100 zero crash/NaN` | **PASS** |
| Strategy +60 INT Diff & 90% Cap | `nom=83% emp=83.2% cap=90%` | `80-85%, cap <=90%` | **PASS** |
| Tactical 200 Equal (100 vs 100) | `47.5%` | `50 +/- 5%` | **PASS** |
| Tactical 200 Top vs Mid (140 vs 100) | `72.0%` | `65-75%` | **PASS** |
| Tactical 200 Top vs Scrub (140 vs 60) | `97.0%` | `>=90% and <100%` | **PASS** |
| Duel 200 Equal (100 vs 100) | `50.0% (8.69 avg rds)` | `50 +/- 5%, 6-10 rds` | **PASS** |
| Duel 200 +60 WAR (140 vs 80) | `74.0%` | `70-80%` | **PASS** |
| Duel 200 Extreme + Artifact (<100%) | `99.0% (effWar=170)` | `>=85% and <100%` | **PASS** |
| Crit Rate (Normal<=5%, High<=8%) | `nom=5%/8% emp=4.5%/6.1%` | `nom <=5% / <=8%` | **PASS** |

---

## 3. `autoBattle` vs Real `Field + Tactical` Parity (`--ai-parity`, N=100 per matchup)

- **Seeds**: `40000..40099` (`equal_city_3v3`), `41000..41099` (`attacker_edge_4v3`), `42000..42099` (`pass_chokepoint_3v2`)
- **Elapsed**: `5297ms`

| Matchup | RealWin% | AutoWin% | `|dWin|` (pp) | RealCas% | AutoCas% | RelDiff% | Status |
|---|---|---|---|---|---|---|---|
| `equal_city_3v3` | 6.0% | 5.0% | 1.0pp | 82.2% | 77.8% | 5.4% | **PASS** |
| `attacker_edge_4v3` | 77.0% | 86.0% | 9.0pp | 88.2% | 82.4% | 6.6% | **PASS** |
| `pass_chokepoint_3v2` | 44.0% | 45.0% | 1.0pp | 89.9% | 84.9% | 5.6% | **PASS** |

---

## 4. 60-Month 12-Faction / 50-City / 300-Officer Headless Soak (`--soak 60`)

### 4.1 Primary Run Trajectory (Difficulty 2, `seed=2026189`)

- **Command**: `node game/tools/reboot-balance.mjs --soak=60 --seed=2026189 --difficulty=2`
- **Runtime**: `avg = 12.46–13.30 ms/month`, `max = 18.02–28.50 ms/month` (budget `< 200 ms/month`)
- **Aggregate Counters (60 months)**: `battles = 246`, `totalCaptures = 239` (`contestedCaptures = 214`, `passCaptures = 30`), `diplomacyActions = 414`, `rebellions = 4`, `disasters = 78`, `deaths = 3`
- **Invariants Verified Every Month**: `zeroInvariantErrors = true` (0 artifact duplicates, 0 NaN/negative/overflow values, 0 office quota violations, 0 garrison cap overflows, 0 empty owned passes)

| Month | Alive Factions | Owned Cities | Active Soldiers | Idle Manpower | Mean Gold | Mean Rice | Sick/Wound % | Battles (Cum.) | Captures / Passes (Cum.) | Top Factions (Total Cities) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 0 | 12 | 29 | 244,000 | 236,500 | 2,486 | 5,083 | 0.0% | 0 | 0 (0) | `dong_zhuo:5, liu_zhang:4, sun_jian:3, ma_teng:3, liu_biao:3` |
| 12 | 9 | 49 | 267,047 | 215,874 | 1,098 | 6,073 | 6.6% | 49 | 63 (6) | `sun_jian:11, dong_zhuo:6, liu_zhang:6, yuan_shao:5, cao_cao:5` |
| 24 | 9 | 50 | 240,517 | 168,781 | 1,026 | 7,329 | 8.2% | 98 | 102 (7) | `sun_jian:13, liu_zhang:8, gongsun_zan:7, yuan_shao:6, liu_biao:5` |
| 36 | 6 | 50 | 267,215 | 106,153 | 1,227 | 8,934 | 14.0% | 156 | 158 (16) | `sun_jian:12, liu_zhang:10, gongsun_zan:10, yuan_shao:7, cao_cao:6` |
| 48 | 6 | 50 | 257,248 | 96,459 | 1,621 | 10,798 | 8.7% | 199 | 194 (22) | `liu_zhang:12, yuan_shao:10, gongsun_zan:10, cao_cao:9, sun_jian:5` |
| 60 | 5 | 50 | 234,795 | 99,955 | 2,041 | 13,094 | 9.5% | 246 | 239 (30) | `liu_zhang:18, yuan_shao:13, gongsun_zan:12, sun_jian:4, cao_cao:3` |

#### Per-Faction City Count Progression (Difficulty 2, `seed=2026189`)

| Month | `dong_zhuo` | `yuan_shao` | `cao_cao` | `sun_jian` | `liu_bei` | `liu_zhang` | `ma_teng` | `gongsun_zan` | `yuan_shu` | `liu_biao` | `tao_qian` | `zhang_lu` |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | 5 | 2 | 2 | 3 | 1 | 4 | 3 | 1 | 2 | 3 | 2 | 1 |
| 12 | 6 | 5 | 5 | 11 | 0 | 6 | 4 | 4 | 0 | 5 | 3 | 0 |
| 24 | 4 | 6 | 3 | 13 | 0 | 8 | 3 | 7 | 0 | 5 | 1 | 0 |
| 36 | 0 | 7 | 6 | 12 | 0 | 10 | 0 | 10 | 0 | 5 | 0 | 0 |
| 48 | 0 | 10 | 9 | 5 | 0 | 12 | 0 | 10 | 0 | 4 | 0 | 0 |
| 60 | 0 | 13 | 3 | 4 | 0 | 18 | 0 | 12 | 0 | 0 | 0 | 0 |

### 4.2 Difficulty Tier Comparison (`seed=2026189`, 60 Months)

| Difficulty | Battles | Captures (Passes) | Diplomacy Actions | Final Alive | Mean Gold (M60) | Mean Rice (M60) | Avg / Max AI ms | Status |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Level 1 (`standard`) | 243 | 245 (33) | 171 | 9 | 1,139 | 12,655 | 13.20 / 28.20 ms | **PASS** |
| Level 2 (`assertive`) | 246 | 239 (30) | 414 | 5 | 2,041 | 13,094 | 12.46 / 18.02 ms | **PASS** |
| Level 3 (`harsh`, +18% non-player tax/harvest/conscript) | 254 | 253 (29) | 456 | 5 | 3,956 | 16,749 | 10.55 / 22.04 ms | **PASS** |

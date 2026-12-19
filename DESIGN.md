# DESIGN.md — Feature-Reboot Pure-2D UI Design Contract

- **Scope**: Pure-2D Reboot interface across `#15 [T-015]` (Strategy Panels & Meta UI), `#16 [T-016]` (2D Field Battle HUD), and `#17 [T-017]` (2D Grid Tactical Skirmish & Side-View Duel).
- **Authoritative Spec**: `.dev/feature-reboot/SPEC-ui-2d.md`
- **Status**: Pinned via HITL `ui-design` review before `#15 [T-015]` implementation.

---

## 1. Architecture & Engineering Invariants

1. **Exclusive File Ownership (`#15 [T-015]`)**:
   - All new reboot UI modules reside under `game/src/reboot/ui/*.js` and styling in `game/src/reboot/reboot.css` (plus i18n keys in `game/locales/{zh-Hans,en,ja}/reboot_*.json`, rebuilt via `node game/tools/i18n_build.mjs`).
   - Classic UI files (`game/src/ui.js`, `game/src/ui.css`, `game/src/phone.css`) remain untouched; classic `?ruleset=classic` keeps its 3D/classic workflow intact.
2. **Zero WebGL / Zero 3D Instantiation**:
   - Zero `three` imports, zero `THREE.WebGLRenderer`, zero `THREE.Scene` across the entire reboot UI lifecycle (title → setup → strategy → war → tactical → duel).
   - Canvas layers (`strategy2d.js`, `#16` 2D field, `#17` 2D tactical & duel) render exclusively on HTML5 2D Context.
3. **Zero Hardcoded CJK (`i18n_lint.mjs`)**:
   - Zero inline Chinese characters in JS, JSON data, or CSS comments/strings shipped to `game/src/reboot/` or `game/src/core/reboot/`.
   - Every visible string resolves through `t('reboot_*.*')` with 繁體 automatic conversion validated by `zhtable.js`.
4. **Chromium 101 WebView Compatibility Floor (`game/tests/csscompat.test.mjs`)**:
   - Strictly **forbidden** in `game/src/**/*.css` and selectors in `game/src/**/*.js`: `color-mix()`, `:has()`, `@container`, and `cq*` units (`cqw`, `cqh`, `cqi`, `cqb`, `cqmin`, `cqmax`).
   - Dynamic alpha surfaces use precomputed `rgba(...)` or `rgb(var(--x-rgb) / alpha)` triplets.
   - Conditional state styling uses explicit JS-managed state classes (e.g., `.is-open`, `.is-collapsed`, `.is-over150`, `.has-selection`) and `ResizeObserver` instead of `:has()` / `@container`.

---

## 2. Visual Theme, Four-Season Coupling & Design Tokens

### 2.1 Surface Palette & Four-Season Strategy HUD (`body[data-screen="strategy"][data-season="s0..s3"] .rb-ws`)
Scoping `.rb-ws` over `game/src/ui.css` keeps the classic double-gold lacquer frame aesthetic with smooth 2.2s transitions on `body.season-turning`, using warm obsidian-lacquer & antique-gold tones (avoiding green tint on Spring/Summer UI) and translucent smoked-lacquer floating drawers (`rgba(18, 13, 9, 0.66)` + desktop blur / `rgba(16, 11, 8, 0.70)` on `body.phone`), while keeping `.rb-modal` dialogs at `0.94` opacity for crisp readability:

| Token Scope | `--panel` / `--rb-drawer-bg` | `--lacquer` | `--gold2` | `--rule` (`--rule-rgb`) | `--btn-on` |
|---|---|---|---|---|---|
| Base `.rb-ws` / `s0` Spring (Obsidian & Antique Gold) | `rgba(18, 13, 9, .72)` / `.66` | `#18110b` | `#a27e42` | `#664c29` (`102 76 41`) | `rgba(98, 66, 30, .88)` |
| `s1` Summer (Charcoal-Bronze & Warm Gold) | `rgba(16, 14, 12, .72)` / `.66` | `#17130f` | `#9e824c` | `#5f4d30` (`95 77 48`) | `rgba(94, 70, 36, .88)` |
| `s2` Autumn (Russet Walnut & Amber) | `rgba(24, 15, 9, .72)` / `.66` | `#1d120a` | `#b28238` | `#704e22` (`112 78 34`) | `rgba(122, 74, 28, .88)` |
| `s3` Winter (Ink-Slate & Silver-Gold) | `rgba(15, 19, 25, .74)` / `.68` | `#12171f` | `#8c9db0` | `#526174` (`82 97 116`) | `rgba(74, 92, 118, .88)` |

Core text & contrast tokens:
- `--ink: #f3e9d2` (primary cream parchment text, `>= 10:1` on lacquer)
- `--dim: #b9aa8c` (secondary label text)
- `--gold: #d8b46a` (primary accent gold)
- `--good: #8fd46a` / `--bad: #ff8a70` / `--red: #c8402f`

### 2.2 Reboot Semantic `--rb-*` Tokens (in `game/src/reboot/reboot.css`)

```css
:root {
  /* 150-scale Artifact Overflow & Gold Hierarchy */
  --rb-art-gold: #f5c542;
  --rb-art-gold-rgb: 245 197 66;
  --rb-art-glow: #ffe38a;
  --rb-std-steel: #8cb2cf;
  --rb-std-steel-rgb: 140 178 207;
  --rb-base-fill: #6ea87a;
  --rb-over150-grad: linear-gradient(90deg, #d89b24 0%, #ffe07d 100%);

  /* S-D Qualification Tier Caps (150 / 135 / 120 / 105 / 90) */
  --rb-qual-s: #f5c542;
  --rb-qual-a: #c68cff;
  --rb-qual-b: #62b0ff;
  --rb-qual-c: #7fd482;
  --rb-qual-d: #a89d8a;

  /* 5-State Health & Deployability */
  --rb-hp-healthy: #8fd46a;
  --rb-hp-light: #e8b954;
  --rb-hp-minor: #6ec3d4;
  --rb-hp-heavy: #e05a47;
  --rb-hp-severe: #b86cd9;

  /* previewCheck Odds Tiers */
  --rb-prob-high: #8fd46a;
  --rb-prob-mid: #e8b954;
  --rb-prob-low: #ff8a70;
}
```

### 2.3 Typography & Surface Decoration
- **Body / Tables / Numbers**: `font-family: var(--serif)` (`"Noto Serif SC", "Songti SC", serif`); every stat, resource, coin, ratio, and percentage uses `font-variant-numeric: tabular-nums`.
- **Major Panel Headers**: `var(--brush)` (`Ma Shan Zheng`, `LXGW WenKai TC` under `:lang(zh-Hant)`, bold serif under `:lang(en)`).
- **Double-Rule Lacquer Surface**: `border: 1px solid var(--gold2); box-shadow: inset 0 0 0 2px var(--lacquer), inset 0 0 0 3px var(--rule), 0 8px 28px rgba(0, 0, 0, 0.55);`

### 2.4 Elevation & Layering Order
1. `z-index: 0`: `.s2d-stage-wrap` / 2D Map Canvas
2. `z-index: 12`: `.s2d-toolbar`, `.s2d-legend-wrap`, `.s2d-hint`
3. `z-index: 14`: `.rb-city-drawer` (desktop left drawer / mobile bottom sheet)
4. `z-index: 24`: `.rb-modal-backdrop` & `.rb-modal` (Officer 4-Tab Detail, Roster, Court, Vault, Delegation, Diplomacy, Monthly Report)
5. `z-index: 30`: `.rb-preview-dialog` (`previewCheck` tactical/diplomatic confirmation dialog) & `.rb-toast`
6. `z-index: 50`: `#fade`

---

## 3. Data-Driven `STAT_META` & 150-Scale Overflow Bar Component

### 3.1 Single Source of Truth (`STAT_META`)
Every roster header, officer card, detail modal, sort control, combat preview, and post-campaign summary reads metadata directly from `STAT_META` (`game/src/core/reboot/officer.js`):

- Keys in canonical order: `war`, `lead`, `int`, `pol`, `cha`, `luck`.
- Fields per entry: `{ key, labelKey, abbrKey, baseMax: 150, effMax: 250, xpGrowable, growthBudget }`.
- Zero component may hardcode 3 stats (`war/int/cha`) or a 100 cap.

### 3.2 Dual-Segment 150-Scale Stat Bar Anatomy (`.rb-stat-row`)

Layout: `[Qualification Badge S–D (24px)] [Stat Label (48px)] [Main 0–150 Track (82% flex) | 150 Milestone Line | Overflow >150 Rail (18% flex)] [Formula Value (96px, tabular-nums)]`

1. **Main Track (`0..150`)**:
   - **Base Stat Fill**: width `(Math.min(150, base) / 150) * 100%`, fill `--rb-base-fill` (muted sage/emerald).
   - **Qualification Cap Tick**: vertical `2px` crisp white tick `#ffffff` (with dark outline halo) at `left: (qualCap / 150) * 100%`. Never hidden.
   - **Standard Gear Segment**: `left: base%`, extending up to `Math.min(150, qualCap, base + stdBonus)%` in `--rb-std-steel`.
   - **Artifact Qual-Cap Breakthrough Segment** (`effStat > qualCap` within `0..150`): starts at `qualCap%` (or `base%`), filled in bright gold `--rb-art-gold`.
2. **Overflow Rail (`> 150`, e.g., Lu Bu 174 / Zhuge Liang 168)**:
   - Separated from main track by a glowing `2px` vertical divider (`--rb-art-glow`) marking the `150` character ceiling.
   - Width inside the 18% overflow zone scales as `clamp(0, 100, ((effStat - 150) / 50) * 100)%`, painted with `--rb-over150-grad` and `.is-over150` golden box-shadow halo + compact `150+` badge.
3. **Formula Readout**:
   - When `itemBonus > 0`: `<dim>base</dim> <gold>(+itemBonus)</gold> = <b>effStat</b>` (highlighting `effStat` in `--rb-art-glow` when breaking `qualCap` or `150`).
   - When `itemBonus === 0`: `<b>effStat</b>`.

---

## 4. Desktop Workspace Geometry (`1280×720`, 16:9)

Target budget: Map viewport remains **>= 70%** visible at all times during city inspection.

### 4.1 Top Strategy Toolbar (Height `44px`, full width minus `20px` outer padding)
- **Left cluster**: Calendar (`Year / Month / Season` chip), Faction color dot + Ruler name + Formal Cities (`N`) / Passes (`P`), National **Strategic Books** pill (`current / max`, cap `12`, tooltip: national pool for sortie/redeploy/transport/diplomacy).
- **Center cluster**: Live totals (`Total Soldiers`, `Total Gold`, `Total Rice`, `Serving Officers`).
- **Right cluster**: Primary modal launchers (`Court`, `Roster`, `Diplomacy`, `Report`), System Menu button (`Save/Load`, `Settings`, `Lang`, `Exit`), and Crimson Primary CTA (`End Month`).

### 4.2 Collapsible Left City Drawer (`360px` wide; collapses cleanly to a `36px` side handle)
- **Header**: City name, Tier badge (`Capital` / `Major` / `County` / `Pass`), Province badge, Faction owner dot, and Governor line (`effPol >= 110` shows glowing gold `+1 DP` badge; pass cities display `Pass: DP locked to 1`).
- **Economy & Action Strip**:
  - **Domestic Points** pill (`rem / max` — clearly visually distinct from Strategic Books!).
  - **Gold / Rice / Pop / Manpower (`cur / maxConscriptable`)** with compact **Monthly Upkeep** readout (`Upkeep: -Xg / -Xr`).
- **5-Dimension Bars (`0–999`)**: `commerce`, `agriculture`, `flood` (`< 350` amber flood-risk badge), `order` (`< 450` red rebellion-risk badge; exempt on Passes), `defense`.
- **Facility Icons + Command Strip**:
  - Visual badges for `clinic` (`50g`), `weaponShop` (`Std Gear`), `market` (`Buy/Sell Rice`).
  - Action buttons split clearly by resource cost:
    - `[DP 1]` Domestic Ops (`Develop`, `Conscript`, `Search`, `Recruit`)
    - `[Book 1]` Strategic Ops (`Sortie`, `Redeploy`, `Transport`)
    - `[Free]` Court & City Services (`Delegation`, `Vault`, `City Roster`, `Clinic`, `Shop`, `Trade Rice`)
- **Connected Roads**: Clickable destination chips displaying road status (`Friendly`, `Unowned`, `Enemy`, or `Pass Blocked` lock badge).

### 4.3 Strategy Panels & Modals (`width: min(880px, 92vw)`, `max-height: 86vh`)

1. **Officer Detail Modal (4 Tabs — sticky top header + portrait + faction/city breadcrumb)**:
   - **Tab 1: `Stats`**:
     - All 6 `STAT_META` dual-segment bars (with S–D qual badge, qualCap tick, `150+` overflow rail, and formula).
     - Vital Strip: `HP 0–100` bar + 5-state health badge (`Clinic` shortcut if wounded/ill); **Office Rank & Troop Cap** block (`rankName (+base)`, `rulerBonus`, `+effLead*30` → `soldiers / troopCap` bar); **Loyalty Breakdown** popover (`Base + Ruler CHA + Relation + Office Rank + Item Aura = loyalty / loyaltyCap`, remaining monthly reward efficiency `100% / 50% / 25%`).
   - **Tab 2: `Equipment` (Dual-Track 5 Slots)**:
     - Grid of 5 slots (`weapon`, `armor`, `mount`, `book`, `relic`).
     - Slot cards display clear track corner tags: `Standard` (`--rb-std-steel`, shop repeatable, max `150`) vs `Unique Artifact` (`--rb-art-gold`, unsellable, breaks `qualCap` & `150`, lists special passive effect text).
     - Selecting an inventory/vault/shop item displays a side-by-side **`previewEquipDiff`** delta panel across all 6 stats + `troopCap` before confirming swap/equip.
   - **Tab 3: `Relations`**:
     - Lists `sworn`, `lord_vassal`, `mentor`, `comrade`, and `rival` bonds with faction alignment, loyalty cap impact (`+15/+12/+10/+8/-10`), and Battle/Tactical Synergy tooltip.
   - **Tab 4: `Growth & Status`**:
     - 5 growable tracks (`lead`, `pol`, `cha`, `int`, `war`) displaying earned `+X / budget`, `Lv1–30` composite progress bar, and `Monthly Domestic XP: cur / 60`.
     - Explicit status card: Age-free 100 HP health state, illness counter, recovery ETA, clinic eligibility.

2. **Compact Roster Modal (`Roster`)**:
   - Default compact 6-column table (zero horizontal squeeze at `1280px`): `Officer`, **3 Core Stats** (`War`, `Lead`, `Int` — plus dropdown to swap in `Pol`/`Cha`/`Luck` or expand all 6 on wide viewports), `Office & Troops` (`soldiers / cap`), `HP & Health`.
   - Toolbar controls: Faction/City scope toggle, **`Deployable Only`** chip filter (excludes `heavy_wound`/`severe_ill`), text search, clickable column sort headers rendered dynamically from `STAT_META`.

3. **Court Modal (`Court`)**:
   - Left summary: Formal Cities count + progress bar toward next Rank Unlock milestone (`1 → Rank 1`, `3 → Rank 2–3`, `6 → Rank 4–6`, `10 → Rank 7–8`, `15 → Rank 8 bonus + Rank 9`).
   - 10-row Rank Ladder (`0..9`): displays `baseTroops`, `loyaltyBonus`, `usedSlots / totalSlots`, current holders as interactive chips.
   - Actions: Appoint / Promote / Swap Offices (`0 Books, 0 DP`, 1/month badge); live demotion overflow banner warning (`Returns +N overflow soldiers -> city.manpower`).

4. **Delegation & 13-Province Inspector Modal (`Delegation`)**:
   - Toggle Switch (`Enabled / Manual`) + 4 Policy Selector Cards (`balanced`, `prosperity`, `military`, `order`) with preview of manpower target ratio & minimum order threshold.
   - 8 Lock Toggles (`DELEGATION_LOCK_ITEMS`: 5 dev stats + `conscript` + `search` + `recruit`).
   - **Upkeep Safety Floor Card**: Shows `Reserve = max(200g, 2 months * upkeep)` gold & rice protected from automated spending.
   - **13-Province Inspector (Zhou Mu)** Card: Appoint/dismiss province inspector (highlighting `effPol >= 110` compensation for cities with weak governors), with batch-apply policy button.

5. **City Vault Modal (`Vault`)**:
   - Vault artifacts stored in selected city (`holderType === 'city'`) + hidden search hint count (unrevealed artifacts hidden count without spoiling names).
   - Quick-equip drawer: pick target officer in faction → renders `previewEquipDiff` → Equip / Unequip to Vault (`Free`) or Connected-City Transfer (`1 Strategic Book`).

6. **Diplomacy, Recruit & Universal `PreviewCheckCard` Confirmation**:
   - Used across Diplomacy (`proposeAlliance`, `breakAlliance`, `alienateOfficer`, `enticeOfficer`), City `recruitOfficer`, and battle modules (`#16`/`#17`).
   - **Anatomy**:
     - Prominent color-coded **`p%` Gauge** (`>= 70%` green, `40–69%` amber, `< 40%` coral; strictly clamped `[10%, 90%]`).
     - Structured Breakdown Table: `atkMain` vs `defMain`, `atkSub` vs `defSub`, Modifiers (`relation`, `cityDelta`, `gift`, `itemBonus`, `aura`, `breachPenalty`), **Repeat Resistance Pill** (`0 / -15 / -30 / -45` highlighted warning), Crit% (`3–8%`) / Fumble% (`2–5%`).
     - Cost Tag (`1 Strategic Book` / `1 Domestic Point`) + Gift slider (for Alliance) + Confirm CTA.

7. **Monthly Report & Unification Outcome Modal**:
   - 4 organized sections rendered cleanly from `advanceMonth` & delegation logs: `Delegation & Dev`, `Tax / Harvest / Upkeep` (highlighting any shortfall attrition), `Health / Illness / Recovery`, `Court / Diplomacy / Disasters & Rebellions`.
   - End-of-Campaign Card: Unification Victory (`talentScore * 65% + speedBonus * 35% = totalScore`) or Talent-Depletion Loss (`aliveTotal < threshold`).

---

## 5. Mobile & Touch Responsive Contract (Mandatory Landscape · `body.phone`)

1. **Mandatory Landscape Orientation**:
   - Mobile (`body.phone`, coarse touch devices `< 600px` short side or `?phone`) **exclusively uses landscape orientation** matching the classic handheld HUD pattern (`src/phone.js`/`src/phone.css`).
   - Under `@media (orientation: portrait)`, `body.phone` overlays a full-screen localized rotate-device prompt (`.rb-rotate-guard`, `z-index: 999`) asking the player to turn the phone sideways, and attempts `screen.orientation.lock('landscape')` on first pointer interaction where supported.
2. **Performance & Safe Area Guards**:
   - `backdrop-filter: none` under `body.phone` so Chromium 101 mobile WebViews hold smooth frame pacing.
   - Safe-area custom properties (`--g`, `--gr`, `--gt`, `--gb`, `--vh`, `--hit: 44px`) track notches and `innerHeight`.
3. **Touch Target Floor**:
   - Every visible interactive button, tab, drawer toggle, and list chip under `body.phone` enforces `min-height: var(--hit, 44px); min-width: var(--hit, 44px);`.
4. **Top Bar Compression (`top: var(--gt, 4px)`, `height <= 48px`)**:
   - Single compact row along the top edge: Calendar chip, Books pill, global modal launchers (`Court`, `Roster`, `Diplomacy`, `System`), and Crimson `End Month`; numeric empire totals and desktop pills hide on `body.phone` (faction pill keeps readable on `>= 720px` landscape and hides below `720px`).
5. **Dual Left & Right Side Drawers (Zero Bottom Obstruction)**:
   - **Left City Drawer (`.rb-city-drawer`)**: fixed along the **left edge** (`top: calc(var(--gt, 4px) + 50px)` to `bottom: var(--gb, 6px)`), `228px` expanded (`208px` at `<= 700px` width) or tucked into a `44px` left handle rail (`<` / `>`). Displays City Overview & Garrison tabs (no inline city commands on phone).
   - **Right Command Drawer (`.rb-action-drawer`)**: fixed along the **right edge**, defaulting to a collapsed `54px` thumb rail (`Orders` expand, `Map` controls toggle, `Report` shortcut) and expanding to `186px` (`168px` at `<= 700px` width) with single-column `>= 44px` Domestic `[1 DP]`, Strategic `[1 Book]`, and Free city action buttons.
   - **Center Strategic Viewport Budget**: bottom inset is always `0` (`>= 85%` vertical map height visible); center horizontal unobstructed map stays `>= 59%` in default state (`Left open + Right rail`), `>= 68%` when Left is tucked + Right is open, and `>= 82%` with both side drawers tucked. On compact landscape (`<= 680px` wide), expanding either side drawer auto-tucks the opposite side drawer.
6. **Full-Viewport Landscape Modals**:
   - Modals occupy `inset: 0` with compact sticky headers/tabs (`overflow-y: auto` body, `overscroll-behavior: contain`) so 4-tab Officer Detail, Court, Delegation, Vault, Diplomacy, and Monthly Report remain comfortably scrollable at `360px–450px` 16:9 landscape height.

---

## 6. Acceptance Criteria & Evidence Matrix (for `#15 [T-015]`)

1. **Automated Checks**:
   - `node game/tests/csscompat.test.mjs && node game/tools/static_check.mjs && node game/tools/i18n_lint.mjs` → PASS.
   - `node --test game/tests/reboot-strategy-ui.test.mjs` → Browser E2E verifying 4-tab Officer Detail (Lu Bu / Zhuge Liang `>150` gold overflow bar + formula), Compact Roster sort & `Deployable Only` filter, Court 10-rank appointment & overflow return banner, Vault equip/diff, Delegation + Province Inspector, Diplomacy/Recruit `PreviewCheckCard`, Monthly Report, mandatory phone portrait rotate guard, and phone landscape left/right collapsible side drawers + center map viewport budget (`zero WebGL / THREE`).
2. **Screenshot Evidence Checklist**:
   - Desktop (`1280×720`, 16:9):
     - Strategy Map + Left City Drawer (`>= 70%` unobstructed map)
     - Officer Detail 4 Tabs (`> 150` artifact overflow gold bar)
     - Court 10-Rank Panel
     - Delegation + City Vault Panel
     - Diplomacy `PreviewCheckCard` Dialog
     - Monthly Report Modal
   - Mobile (`body.phone`):
     - Landscape Side Drawers (`800×450`, 16:9: Left City Drawer open + Right Command Rail tucked, unobstructed center map)
     - Landscape Commands Open (`800×450`, 16:9: Left City Rail tucked + Right Command Drawer expanded)
     - Landscape Officer Detail Fullscreen Modal (`800×450`, 16:9, `backdrop-filter: none`)
     - Portrait Rotate Guard (`450×800`, 9:16: fullscreen turn-device prompt)

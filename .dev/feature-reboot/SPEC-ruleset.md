# Spec: ruleset

## Objective
给“新游戏”一条与 1992 原版规则（classic）完全解耦的平行规则集，作为后续所有模块的地基。玩家得到一套数值可读（裸属性 0–150、宝物可突破 150）、概率对称透明、随机有界、不背原版 15 势力 / 30 城历史包袱的新规则；classic 仍可游玩、既有纯规则测试与浏览器测试全量保持绿灯。成功标志是：新规则集能在无 3D、无 DOM 的无头环境跑完完整战役且结果可复现，所有仓库既有工程门禁（`static_check.mjs`、`i18n_lint.mjs`、`i18n_build.mjs --check`）通过。

## Implementation Decisions
- **平行规则集与独立目录**：
  - 核心规则放独立子目录 `game/src/core/reboot/`（满足 `tools/static_check.mjs` 的 `src/core/` 隔离规则：不 import `three`、DOM 或 `src/core/` 以外文件，零循环依赖）。
  - 数据放独立目录 `game/data/reboot/`，**不走 `core/pack.js` 的补丁叠加上限**（摆脱 `NONE = 7` 中间空洞、4-bit 15 势力上限和 30 城硬编码）。无主城池统一用 `NONE = -1`（或 `null`），势力 ID 为连续整数 `0..N-1`。
  - 入口路由：标题画面默认新规则集，并提供明确切换入口回 classic；支持 URL 参数 `?ruleset=classic` 与 `?ruleset=reboot`。
  - 既有回归测试兼容：`game/tests/game.mjs` 的 `startGame()` 默认 URL 追加 `&ruleset=classic`，确保全仓 114 个既有浏览器测试继续在 classic 下无修改运行；新规则测试全部以 `reboot-*.test.mjs` 命名。
- **显式数值处理与上限分层**：
  - 所有属性按普通整数运算，彻底废除原版字节回绕 / `& 255` / `s & 128` 语义。
  - **两层属性模型**：
    - `baseStat`（人物裸属性）：显式 clamp 到 `0..qualCap(stat)`（`qualCap` ∈ {90, 105, 120, 135, 150}），绝不超过 150。
    - `effStat`（有效属性）= `baseStat + itemBonus + tempMod`：**允许因具名宝物加成突破个人资质上限乃至人物 150 上限**（仅保留防数值异常的工程护栏如 `clamp(0, 250)`）。
- **统一对称判定引擎**：
  - 所有对抗概率判定走同一纯函数接口 `resolveCheck({ atkMain, atkSub = 0, defMain, defSub = 0, base = 0, mod = 0, scale = 2, atkLuck = 90, defLuck = 90, rng })`：
    - 基础成功率：`p = clamp(10, 90, Math.round(50 + base + ((atkMain - defMain) + 0.5 * (atkSub - defSub) + mod) / scale))`
    - 对称性保证：当 `base = 0, mod = 0` 且攻守主/副属性相等时，无论属性处于 60、100 还是 150，`p` 恒等于 **50%**；当主属性差 60、副属性相等、无修正时（`scale = 2`），`p = 80%`；即使有效属性靠宝物突破 150（如 170 vs 0），`p` 仍夹紧在 **90%**，永不产生 100% 或 0%。
    - 返回 `{ p, roll, success, margin, crit, fumble, rerolled }`；`margin = p - roll`，`|margin| >= 25` 或触发暴击/大失误标记 `crit / fumble`，由调用方映射到结果幅度（不得直接颠覆胜负下限）。
    - 提交动作前通过纯函数 `previewCheck(...)` 把精确 `p` 与修正项明细展示给玩家；无隐藏概率。
- **随机预算与运气定位（只调方差与暴击，不直接加胜率）**：
  - 主判定 d100（`roll ∈ [1, 100]`），使用注入种子的 mulberry32 PRNG，全程可复现。
  - **运气不进入主概率均值 `p`**，仅作用于两项波动机制：
    1. 暴击/大成功附加率：`critRate = clamp(3, 8, 3 + Math.floor((atkLuck - 50) / 20))`（运气 ≤50 为 3%，90 为 5%，≥150 封顶 8%）；大失败率为对称低概率（最高 5%，高运气可降至 2%）。
    2. 方差重掷（小幅波动）：允许以 `clamp(0, 8, Math.floor(Math.max(0, atkLuck - defLuck) / 15))`% 概率在伤害/效果幅度掷骰中取更优一侧（仅影响效果幅度的方差，**不重掷主命中 `success`**，严格保证运气差 100 时主成功率均值偏移 = 0%，实测采样误差在 ±2% 内）。
- **反制优先原则**：
  - 同一计略/战术在同一场战斗对同一目标（或同侧）重复使用触发递增抗性（`mod` 惩罚梯度见 `SPEC-military.md`）。
  - 强力计略/战法带冷却或每战次数上限。
  - 所有强势手段均存在可携带/可切换的反制（兵书、阵型、地形、天气、兵种相克）。
- **存档与存储隔离**：
  - 新规则集使用独立 localStorage 命名空间前缀（`haou-reboot-save:*`、`haou-reboot-suspend`、`haou-reboot-auto`）与独立 `ruleset: 'reboot'`、`schemaVersion: 1` 字段。
  - classic 存档不会被新规则读取、迁移或覆盖；在读档/导入界面误读跨规则集存档时，给出明确的本地化拒绝提示并拒绝加载。
- **既有周边系统处置矩阵（显式边界）**：
  - **复用并按命名空间隔离**：8 槽存档 + 备份恢复、快存（含 Web Locks 多标签互斥）、战场中断（`suspend.js` 模式，独立 key）、手机切后台自动续玩（`saveAuto`）、游戏速度（`pace.js`）、音频、手柄基础导航（`pad.js`）、手机响应式框架（`phone.js`）。
  - **按新规则重写适配**：批量操作/连续施放（`batch.js` 需感知计略冷却与递增抗性）、难度档（1–3 级影响新 AI 与经济参数，具体在 `SPEC-ai.md` / `SPEC-domestic.md`）、玩法开关（保留 `noWarDeath` 武将不战死与 `ageless` 武将不老；移除与新机制冲突的 `noStudy`、`sangu`、`ahuinan` 原版漏洞、`warlike` 旧好战补丁）。
  - **首版只读/延后**：`save-editor.html` 首版对 `reboot` 存档只做 schema 校验与只读查看（拒绝以旧 99/1000 范围误写新存档），完整编辑器字段支持后置。
- **仓库工程门禁强制遵守**：
  - 零硬编码中文：`src/core/reboot/`、`src/` 新增代码与 `data/reboot/` 禁止任何中文字符串，全部走符号 key + `game/locales/{zh-Hans,en,ja}/reboot_*.json` + `tools/i18n_build.mjs` + `zhtable.js` 繁體转换；通过 `tools/i18n_lint.mjs` 与 `tests/i18n.test.mjs`。
  - 静态与兼容门禁：通过 `node game/tools/static_check.mjs` 与 `tests/csscompat.test.mjs`（禁用 `color-mix()` / `:has()` / `@container`）。

## Out of Scope
- 不删除原版规则、原版数据、经典存档、3D 资产或原有测试。
- 不做多人联机、云存档、MOD/剧本编辑器。
- 不将新规则集接入旧 `core/pack.js`（首版独立数据源，外部扩展包体系待规则稳定后另定）。

## Acceptance Criteria
- [check: `node game/tools/static_check.mjs && node game/tools/i18n_build.mjs --check && node game/tools/i18n_lint.mjs`] — 静态导入隔离、零循环依赖、零硬编码中文、i18n 打包全部通过。
- [check: `node --test game/tests/levelup.test.mjs game/tests/castexp.test.mjs game/tests/duel-defect.test.mjs game/tests/disaster.test.mjs game/tests/pack-core.test.mjs game/tests/i18n.test.mjs`] — classic 核心规则与 i18n 回归全绿（里程碑合并前再跑 `node game/tools/run_all_tests.mjs`，其中 `tests/game.mjs` 显式走 `?ruleset=classic`）。
- [check: `node --test game/tests/reboot-ruleset.test.mjs`] — 10,000 次固定种子验证：
  - 同级对抗（60/100/150/170 各档）标称 `p === 50` 且实测成功率在 `50 ± 2%`；
  - 主差 60（`scale=2`）标称 `p === 80`；有效属性 170 vs 0 仍夹紧在 `90`，实测不为 100%；
  - 运气 150 vs 40 时，主成功率均值偏移 `< 2%`（理论 0%），暴击率从 3% 升至 8%，伤害方差显著提高；
  - 重复计略递增抗性生效；
  - 跨规则集存档互相拒绝并返回明确错误码与本地化提示。
- [check: `node game/tools/reboot-balance.mjs`] — 固定种子 50 场无头模拟跑通，无异常退出、无 NaN/负兵力/裸属性 >150。
- [judgment: 人类] — 确认新规则集为新游戏默认入口，且可通过标题菜单与 `?ruleset=classic` 无损切回 classic。

## Ask First
- 改变裸属性 150 上限、宝物可突破 150 原则、概率夹紧区间（10–90）或默认除数（`scale = 2`）。
- 改变存档隔离方案或 `tests/game.mjs` 的 classic 路由策略。
- 新增运行时依赖。

## Open Questions + Assumptions
- 假设：新规则集与 classic 共享同一前端外壳，通过规则集入口切换数据与模块，不做两个独立应用。
- 假设：3D 相关测试继续保留在仓库并仅在 classic 回归时覆盖，不阻塞新规则开发。

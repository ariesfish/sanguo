# Sanguo（三国战略重制与新规则集项目）

基于经典 1992 年 FC 游戏《三國志II 覇王の大陸》开源重制引擎衍生的个人三国战略游戏项目：在完整保留原版经典规则（`classic`）与原有资产的基础上，构建一套**平行运行的 150 制全 2D 策略新规则集**（`reboot`）。

## 致敬与鸣谢

本项目基于 **[tianlin/threekindoms（Three Kingdoms HD-2D）](https://github.com/tianlin/threekindoms)** 的开源代码与工程体系衍生维护。

向原作者 **tianlin** 致以诚挚敬意：原项目对 1992 年《三國志II 覇王の大陸》规则进行了极其严谨的还原，并构建了高质量的模块化核心引擎、i18n 本地化管线、自动化测试体系与美术/桌面打包工具链。由于原上游项目已停止维护，本仓库在此基础上独立演进与长期维护。原版源代码保留 MIT 许可与原作者版权声明（见 [LICENSE](LICENSE)），原有美术与音频资产沿用 CC BY-NC 4.0 非商用许可（见 [LICENSE-ART](LICENSE-ART)）。

> 本项目是非官方、非商业的同人项目，与 Bandai Namco 无关。仓库不包含原版 ROM 或任何原版商业素材。

## 改造规划（`feature-reboot`）

完整规格、能力地图与首批内容草案位于 `.dev/feature-reboot/`，工单追踪位于 GitHub Issues（`feature-reboot` 标签）：

- **平行规则集（`ruleset`）**：新旧规则集隔离，存档命名空间独立，统一对称概率判定引擎（10%–90% 夹紧，运气仅调暴击与方差），`classic` 回归测试继续全绿。
- **六维 150 制与分项成长（`officer`）**：武力/统率/智谋/政务/魅力/运气与 S–D 资质上限，分项行为经验成长 + 综合 Lv1–30，统一 100 体力与五态伤病/医馆恢复，取消读书与书馆，量化忠诚上限体系。
- **双轨装备与具名宝物（`items`）**：武器店制式装备（≤150）+ 90 件唯一具名宝物（5 槽位，**可突破个人资质与人物 150 上限**，兵书替代读书），城池宝物库与全路径流转不变量。
- **官爵与千级带兵（`office`）**：武官 0–9 阶名额随正式城池数解锁与回缩，带兵上限 `1,000–15,000` 整千计算，降官溢流兵力自动退回兵役池。
- **两层资源与内政托管（`domestic`）**：全国战略命令书 + 每城内政点，打通人口→兵役→轻量化月度军费闭环，支持按城/13 州州牧托管与 150 制外交。
- **集群战争与关隘（`military` & `ai`）**：万兵缩放重标、三兵种/阵型相克与战中变阵、士气、战法、羁绊连携与宿敌对抗、计略重复抗性与冷却反噬、9 座关隘割边咽喉、18–24 回合网格白兵与 150 制单挑，以及全新战略/战场/自动战 AI。
- **全 2D 平面化（`ui-2d`）**：新规则路径 3D 懒加载、零 WebGL/3D 场景实例化，纯地形无路 4 季 2D 战略底图动态绘制城/关/路，纯 2D 网格白兵与侧视单挑演出。
- **首批扩容内容（`content`）**：独立 `game/data/reboot/` 纯 JSON 数据，189 群雄割据剧本首批 **50 城（含 9 关隘）/ 13 州 / 12 势力 / 300 将 / 16 制式 + 90 具名宝物 / 124 条羁绊宿敌关系**。

## 项目结构

```text
sanguo/
  game/
    index.html          游戏入口
    save-editor.html    存档（记录）编辑器
    vignettes.html      命令演出预览页
    src/
      core/             规则层，不依赖渲染（含经典规则与新规则 core/reboot/）
      war/              原版 3D 战争视图（classic 路径休眠保留）
      *.js              界面、流程与 2D/3D 场景渲染
    data/               规则数据（纯符号 JSON，无硬编码中文）
    locales/            三语显示表：zh-Hans（参照）、en、ja；繁體自动转换
    mods/               数据包范本（classic 兼容）
    assets/             美术与音频素材（按 ASSETS.sha256 校验，不进 git）
    tests/              纯规则单测与 Playwright 浏览器测试
    tools/              开发服务器、静态/i18n 门禁、模拟与烘焙工具
    desktop/            Electron 桌面版打包脚本
  .dev/feature-reboot/  改造规格书、能力地图、切片索引与内容审定 CSV 草案
  docs/agents/          项目工单追踪与标签约定
```

## 素材准备

仓库仅包含代码与规则数据，二进制美术与音效文件按 `.gitignore` 规则保存在本地，清单与校验和记录在根目录 `ASSETS.sha256`：

```bash
# 若使用原项目 Release 的素材包（zip 内默认前缀为 hd2d-mvp/）：
# 首次解压到临时目录后将 assets 移入 game/assets/，然后校验：
shasum -a 256 -c ASSETS.sha256 | grep -v ': OK$'    # 无输出即素材齐全
```

背景音乐（可选）放于 `game/assets/audio/remix/`；缺少时游戏会自动使用内置合成音乐。

## 运行与测试

需要 Node.js 22+ 与 Python 3（浏览器测试需本机 Chrome 与 Playwright）。

```bash
npm --prefix game/desktop install     # 首次：安装 three.js、字体与 Electron
python3 game/tools/serve.py 8677      # 启动开发服务器
```

打开 http://localhost:8677/game/ （加 `?mute` 静音，`?lang=en` 或 `?lang=hant` 切换语言）。

```bash
# 静态导入隔离与 i18n 零中文硬编码门禁
node game/tools/static_check.mjs
node game/tools/i18n_build.mjs --check
node game/tools/i18n_lint.mjs

# 单个测试文件 / 全量测试套件
node --test game/tests/levelup.test.mjs
node game/tools/run_all_tests.mjs
```

## 语言与本地化（i18n）

游戏支持简体、繁體、English 三种显示语言：
- 代码与 JSON 数据中禁止直接写中文，全部使用英文符号 key（如 `cao_cao`、`luo_yang`）经 `game/src/core/i18n.js` 查表渲染。
- 修改 `game/locales/<locale>/<namespace>.json` 后执行 `node game/tools/i18n_build.mjs` 重新生成打包表，并通过 `i18n_build.mjs --check` 与 `i18n_lint.mjs` 校验。

## 打包桌面版

需要 `cwebp`（macOS：`brew install webp`）：

```bash
npm --prefix game/desktop run dist:mac    # macOS dmg
npm --prefix game/desktop run dist:win    # Windows x64 zip
npm --prefix game/desktop run dist:dir    # macOS .app 目录（最快）
npm --prefix game/desktop start           # 直接用 Electron 启动
```

## 许可

- 源代码：MIT，见 [LICENSE](LICENSE)。
- `game/assets/` 下的原有美术、3D 模型与音频素材：CC BY-NC 4.0（非商用），见 [LICENSE-ART](LICENSE-ART)。
- 第三方组件清单见 [NOTICE](NOTICE)。

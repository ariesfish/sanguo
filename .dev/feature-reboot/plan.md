# Slice Plan: feature-reboot

- **Tracker**: GitHub Issues (`ariesfish/sanguo`, label `feature-reboot`)
- **Spec map**: `.dev/feature-reboot/map.md`
- **Content drafts**: `draft-cities.csv` (50 城含 9 关), `draft-officers.csv` (300 将), `draft-items.csv` (16 制式 + 90 具名宝物), `draft-relations.csv` (124 条关系)

## Frontier (can start immediately)

- #12 [T-012] (AFK — 16x10 tactical skirmish 18-24 rounds, 1.25/0.80 unit triangle, 4 formations + 1 mid-battle switch, 150-scale duel without >=128 overflow)
- #15 [T-015] (HITL — pin `DESIGN.md` via `ui-design` + complete pure-2D strategy HUD, city/officer/office/vault/diplomacy/delegation/report UI)

## Ticket Graph

| Local ID | GitHub Issue | Module | Type | Blocked by | Title |
|---|---|---|---|---|---|
| T-001 | [#1](https://github.com/ariesfish/sanguo/issues/1) (Closed) | ruleset | AFK | — | 新规则集地基、对称判定引擎与存档/测试路由隔离 |
| T-002 | [#2](https://github.com/ariesfish/sanguo/issues/2) (Closed) | content | AFK | #1 | 首批内容管线：4 份 CSV 转 data/reboot JSON、三语 i18n 与离线校验器 |
| T-003 | [#3](https://github.com/ariesfish/sanguo/issues/3) (Closed) | ui-2d | AFK | #1 | 前端 3D 懒加载与无 WebGL 启动底座 |
| T-004 | [#4](https://github.com/ariesfish/sanguo/issues/4) (Closed) | ui-2d | AFK | #2, #3 | 纯地形无路 4 季 2D 战略底图重烘与动态城/关/路渲染器 |
| T-005 | [#5](https://github.com/ariesfish/sanguo/issues/5) (Closed) | officer | AFK | #2 | 六维双层属性、资质封顶、分项行为成长与伤病/忠诚引擎 |
| T-006 | [#6](https://github.com/ariesfish/sanguo/issues/6) (Closed) | items | AFK | #5 | 双轨装备与 90 件唯一具名宝物引擎（突破 150 与全局流转不变量） |
| T-007 | [#7](https://github.com/ariesfish/sanguo/issues/7) (Closed) | office | AFK | #5, #6 | 武官 0–9 阶名额、带兵上限公式与降官溢流退兵 |
| T-008 | [#8](https://github.com/ariesfish/sanguo/issues/8) (Closed) | domestic | AFK | #7 | 城市新维度、人口→兵役→轻量化月度军费与两层资源月循环 |
| T-009 | [#9](https://github.com/ariesfish/sanguo/issues/9) (Closed) | domestic | AFK | #8 | 委任托管、13 州州牧、搜索/登用分离与 150 制外交 |
| T-010 | [#10](https://github.com/ariesfish/sanguo/issues/10) (Closed) | content | AFK | #2 | 程序化 2D 战场与 9 座关隘窄口模板生成器 |
| T-011 | [#11](https://github.com/ariesfish/sanguo/issues/11) (Closed) | military | AFK | #7, #8, #10 | 战场大地图核心规则：万兵机动力、耗粮、天气、关隘与改革计略 |
| T-012 | [#12](https://github.com/ariesfish/sanguo/issues/12) | military | AFK | #11 | 网格白兵（16×10，18–24 回合）与 150 制单挑规则引擎 |
| T-013 | [#13](https://github.com/ariesfish/sanguo/issues/13) | ai | AFK | #12 | 新 autoBattle 与泛化战场/白兵 AI |
| T-014 | [#14](https://github.com/ariesfish/sanguo/issues/14) | ai | AFK | #9, #13 | 战略 AI（双层资源/官职宝物/破关/外交）与 60 月无头平衡验收 |
| T-015 | [#15](https://github.com/ariesfish/sanguo/issues/15) | ui-2d | HITL | #4, #9 | 前端设计合同 DESIGN.md 与数据驱动战略全套新面板 |
| T-016 | [#16](https://github.com/ariesfish/sanguo/issues/16) | ui-2d | AFK | #3, #11, #15 | 纯 2D 战场视图（剥离 3D warview）与战中 HUD |
| T-017 | [#17](https://github.com/ariesfish/sanguo/issues/17) | ui-2d | AFK | #12, #16 | 纯 2D 网格白兵视图（16×10）与 2D 侧视单挑演出 |
| T-018 | [#18](https://github.com/ariesfish/sanguo/issues/18) | ui-2d | HITL | #14, #15, #17 | 全链路 E2E 回归、桌面/手机双端截图归档与 classic 全量复检 |

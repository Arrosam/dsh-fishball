# Projects · 一次点击进入项目会话

[离线交互稿](index.html) · t_a1713665-ebb9-41d9-b6d4-bfdcd1a6712c · staging `d549ca851` · 已获批准，在 `feat/taskboard-project-entry` 实施。

点 Fishball Core 或 DSH 插件，对照左侧会话名和右侧看板根；点 Fishball Instance 模拟启动失败。Show completed 可切换已完成示例。顶部场景栏、底部注解仅供评审。以下是交互稿同源 SVG 的 1600×960 PNG 设计画布导出，不是浏览器截图。

[无箭头](list.png) · [整卡热区](area.png) · [悬停](hover.png) · [键盘](focus.png) · [进入后](project.png) · [未启动](pending.png) · [Default](main.png)

## 交互提案

- `amenities/taskboard/client.board.js` 的 ProjectTile 目前卡身在板内导航，图标改图，右箭头才打开会话。建议统一为一个原生按钮，回收箭头的 38px 末端预留。图标、名称、数字、子项目摘要、留白都打开本卡所属会话，不先钻入旧看板。换图标仍走 `client.project.js` 的详情头像。图标仅示意，不改图形、配色或侧栏。
- 保留两列、≤380px 单列、计数和提醒、子项目列表、已完成样式与独立过滤器。每卡一次 Tab，读出“打开项目会话：名称”和摘要，Enter / Space 只触发一次。悬停按 t_c2c8b057 混入 30% 主会话主题色；键盘仅描整卡轮廓，不叠加局部高亮。
- `client.kit.js` 现有路径仅支持 active 非归档非 Default 项目。沿用目标校验，匹配后切换到目标会话，任务板以该 Project 为根，只显示其范围。已有 Default 卡单独回 main，根为 Default，不增卡，不用 main 兜底。实施（所有者 2026-12-20 确认）：main 看板根即 Default，根页列出全部 Project 卡，标题为 Default 名称；Default 卡与其它可打开卡同名“打开项目会话：名称”（en “Open Project session: name”），按下停在该根，无面包屑/Back。
- **建议未启动时提示，不自动创建。** 启动中提示等待，失败时在原看板提供项目详情中的现有“重试启动”操作，成功后再进入。已归档保持只读浏览；不可用、校验失败或权限变化时留在原位，行内说明原因。保留草稿、过滤、滚动和焦点，防止重复提交。

## 批准后验证

独立编写测试覆盖各热区、键盘、快速连点、Default、跨项目切换及根隔离、启动失败与恢复、归档和不可用；回归过滤、计数、子项目和详情改图。先 `npm run test:changed -- --list`，仅跑受影响包。隔离环境用 BrowserSkill 核对宽窄面板、明暗主题、焦点及实际会话与板根，记录截图和测试数。

# Fishball 侧栏 · 项目会话树 · 方案二「挂线树」（待审）

[打开交互稿](index.html)（双击即可离线打开；也可单独打开 `frame.html?scene=deep&theme=dark`）· 基线 `staging` @ `85e913b17` · DSH 0.3.0-rc.2 · 仅设计，未改产品代码。

上一版（`design/sidebar-project-tree` @ `d99c3b30`：一次画 4 层、第 4 层用「›」进入、路径只留两级加「…」、图标角上的小灯）已被否决。本方案换掉了这几处做法，不是它的换皮。

交互稿画在真实侧栏里：[build.mjs](build.mjs) 读取本机 DSH 0.3.0-rc.2（与运行中的 Fishball 同版本）的 AppFrame、SidebarRoot、Button、StateDot、Tag 的 CSS 模块、主题令牌和图标，以及本仓库 fishball-page、fishball-ui 现在挂载的侧栏规则。新增的只有 [src/tree.css](src/tree.css) 和 [src/tree.js](src/tree.js)，数据是示例（[src/scenes.js](src/scenes.js)）。顶栏只用于评审：切换场景、明暗、视口、侧栏宽度、主题色，模拟新消息、从看板打开和换图标。

## 一眼看到什么

- **父级**：每个子项目由一条线挂在父级下面。线从父级展开的三角下方落下，拐进子项目；线从哪来，父级就是谁。
- **运行中**：行首状态列里一个粗线转圈。
- **未读**：行首绿点（上一轮出错时为红点），名称加粗。
- **等你处理**：行首琥珀点，右侧时间换成「待审批 / 待回答 / 计划待审」。
- **折起的分支里有什么**：右侧时间前一个转圈（里面有会话在运行）和一个计数（里面有几个会话在等你：未读或等你处理），颜色取最急的一种。

## 截图

BrowserSkill 在 Chrome 里实测：侧栏截图为 2×，裁出侧栏下半部分（上半部分是面板和「DSH 目标」）；整窗为 1×。

| 场景 | 浅色 | 深色 |
|---|---|---|
| 整窗，1280 px | [frame-light](shots/frame-light.png) | [frame-dark](shots/frame-dark.png) |
| 浅层（2 层） | [shallow-light](shots/shallow-light.png) | [shallow-dark](shots/shallow-dark.png) |
| 中层（4 层） | [medium-light](shots/medium-light.png) | [medium-dark](shots/medium-dark.png) |
| 五层 | [deep5-light](shots/deep5-light.png) | [deep5-dark](shots/deep5-dark.png) |
| 深层（8 层） | [deep-light](shots/deep-light.png) · [264 px 侧栏](shots/deep-264-light.png) | [deep-dark](shots/deep-dark.png) · [264 px 侧栏](shots/deep-264-dark.png) |
| 信号 | [signal-light](shots/signal-light.png) | [signal-dark](shots/signal-dark.png) |
| 自动折起（运行时、连接器） | [collapsed-light](shots/collapsed-light.png) | [collapsed-dark](shots/collapsed-dark.png) |
| 手动展开（连接器） | [expanded-light](shots/expanded-light.png) | [expanded-dark](shots/expanded-dark.png) |
| 上浮前 | [float-before-light](shots/float-before-light.png) | [float-before-dark](shots/float-before-dark.png) |
| 上浮后（「隧道」收到新消息） | [float-after-light](shots/float-after-light.png) | [float-after-dark](shots/float-after-dark.png) |
| 四种图标 | [icons-light](shots/icons-light.png) | [icons-dark](shots/icons-dark.png) |
| 悬停（品红主题色） | [hover-light](shots/hover-light.png)（运行时） | [hover-dark](shots/hover-dark.png)（当前行任务板） |
| 悬停（蓝色主题色） | [hover-theme-blue-light](shots/hover-theme-blue-light.png) | |
| 窄屏 440 px（抽屉 280 px） | [深层](shots/narrow-440-deep-light.png) · [信号](shots/narrow-440-signal-light.png) | [深层](shots/narrow-440-deep-dark.png) · [信号](shots/narrow-440-signal-dark.png) |
| 窄屏 320 px（抽屉 272 px） | [深层](shots/narrow-320-deep-light.png) | [深层](shots/narrow-320-deep-dark.png) |
| 窄屏 288 px（抽屉 240 px） | [深层](shots/narrow-288-deep-light.png) · [信号](shots/narrow-288-signal-light.png) | [深层](shots/narrow-288-deep-dark.png) |
| 收起侧栏（图标栏） | [rail-light](shots/rail-light.png) | [rail-dark](shots/rail-dark.png) |

信号场景：主会话未读；设计稿上一轮出错且未读；桌面版发布待审批；DSH 插件被手动折起，里面插件市场未读、命令行运行中；会话桥运行中；唤醒调度未读。深层场景：会话桥、采样窗口（第 8 层）运行中，退避实验（第 6 层）未读，当前打开的是任务板。折叠场景：运行时、连接器里没有活跃会话，自动折起；DSH 插件因插件市场在运行保持展开，Fishball Core 因当前打开的任务板保持展开。

## 规则

**结构**

- 按 `parent_project_id` 成树。第一层是 Home 下（以及 Default 下）的项目；主会话就是 Default，仍固定首行、不随列表滚动、不参与排序。
- **2026-12-25 更改（owner 选定方案 1）**：主会话那一行改名 **Everything**（中英文相同），移到「项目会话」标题上方，下面有一条分隔线；行高 44 px、图标 26 px、名称 15 px 加粗，其他行不变。项目滚动时它不动，图标栏和抽屉里也一样。本稿的截图和交互稿仍是更改前的样子。
- 整棵树就地展开：任何深度都画在原位。没有「进入分支」、固定的分支行和路径标题，也没有省略号。从看板或通知打开深处的会话时，只展开它折起的祖先。
- 连线：父级展开时，一条线从它的三角下方落下，它的每个子项目从这条线拐出，进入子项目的三角（有子项目时）或图标；最后一个子项目处线收住。三角按 DSH 工作区树的 14 px 画，拐角在 8 层时也有 4 px。所有层级同一种中性灰线，不用项目颜色（颜色只标识身份，见 project-icon.md）。
- 缩进：整棵树用同一个级宽，由屏幕上最深的一层分配 36 px：4 层以内每级 12 px，5 层 9 px，6 层 7 px，7 层 6 px，8 层 5 px，9 层起 4 px。所以 10 层以内，最深一层的名称最多比第一层少 36 px，与上一版第 4 层相同。展开或折起改变最深层时，整棵树一起换级宽。
- 已归档的项目连同子树隐藏；没有会话、只因后代出现的项目作为分组行（点它只展开或折起）；启动中、启动失败照旧禁用，右侧显示状态词。名称放不下时照旧省略，悬停显示完整路径。

实测的名称可用宽度（右侧为「14:59」时）：

| 侧栏宽度 | 第 1 层 | 第 8 层（本方案） | 上一版第 4 层（最深可见层） |
|---|---|---|---|
| 280 px（DSH 默认，440 px 抽屉） | 141 px | 106 px | 107 px |
| 272 px（320 px 手机抽屉） | 133 px | 98 px | 99 px |
| 264 px（DSH 最窄） | 125 px | 90 px | 91 px |
| 240 px（288 px 手机抽屉） | 101 px | 66 px | — |

**状态**

- 每行最前面一列是状态列，各层同一位置，用 DSH 原生 StateDot，含义与优先级同 DSH 会话行：等你处理（琥珀）＞运行中（转圈）＞有未读（绿色；上一轮出错为红色）；空闲不显示。转圈是 DSH 的加载圈，线宽加到 2 px、用次一级的标签色（DSH 默认 1 px、三级标签色，在点旁边看起来像个空圈）。
- 有未读时名称加粗；右侧时间是它自己的消息时也加粗。「有未读」即 DSH 的 `completionUnread`：会话里有你还没看过的已完成回复；正在屏幕上的会话不显示。打开会话、内容显示后由 DSH 确认已读，点和加粗随之消失；DSH 的「标记为已读 / 未读」同样生效。
- 等你处理时，右侧时间换成 DSH 的简短状态词（待审批 / 待回答 / 计划待审）。
- 折起的行在右侧时间前显示它藏起的会话：有在运行的显示转圈；有在等你的（未读或等你处理）显示个数，颜色取最急的一种（琥珀＞红＞绿）。因此任何有未读的项目会话都有信号：自己可见时是行首绿点，被折起时计在最近的可见祖先上，侧栏收起时标在第一层图标的角上。

**时间与排序（上浮）**

- 右侧时间是整枝最近一条消息的时间：本项目与全部后代 `fishballLastMessageAt` 的最大值，也就是排序依据。同一父级下从上到下由新到旧；只在兄弟之间排序，从不跨父级；没有时间的排在后面，同时间保持看板顺序。
- 展开的行，这个时间来自下面某个看得见的子项目时显示为浅色，真正收到消息的那一行是正常色；折起的行照常显示。
- 子项目来了新消息：它在父级内上浮，父级因整枝时间变新在自己的兄弟中上浮，一路到顶。见上浮前后截图：「隧道」收到消息，折起的「连接器」自动展开并升到「运行时」之上，「Fishball Core」升到第一层首位。上浮的行沿用 fishball-page 的 floatIn（减少动态时不动）。
- 点击、打开、换图标、改名、运行状态变化都不重排。指针在列表内或正用键盘在列表里移动时，新消息只更新状态和时间；位置、自动展开与折起、级宽在离开后一次生效，避免点错行。

**折叠**

- 「活跃」指：正在运行、在等你处理、有未读、24 小时内有消息，或当前打开。
- 有子项目的行：子树里有活跃会话就自动展开，否则自动折起。手动展开或折起优先，直到这棵子树「有无活跃」翻转才作废，回到自动。
- 折起的分支含当前会话时，三角用 DSH 工作区树的「含当前」蓝色。

**点击、键盘、悬停**

- 点行打开该项目会话，沿用 `openProjectSession`，被拒时右侧显示「不可用」。点三角只展开或折起；三角的触屏点击区为 28 × 36 px，不改变布局。
- 键盘采用 `role=tree`：↑↓ 移动，→ 展开或到第一个子项，← 折起或到父项，Enter / 空格打开，Home / End 到首尾。
- 悬停：行自身的底色混入 30% 主会话主题色，即 `color-mix(in srgb, 主题色 30%, 自身底色)`，不叠加别的层。主题色取 `p_default.iconColor` 的 seed，没有则为 `#EC0A6E`。普通行自身底色透明，当前行是 `interactive-bg-active`；禁用的行没有悬停。

**窄屏和图标栏**

- 视口窄于 768 px 时是 DSH 抽屉，宽度为 min(侧栏宽度, 视口 − 48)：440 px 视口 280 px，320 px 视口 272 px，288 px 视口 240 px。规则与桌面完全相同；240 px 时，显示折起内容的行先让出时间，名称不缩。视口 ≤ 480 px（含 ≤ 441 px）时，收起状态仍是现有的底部导航条，列表在打开的抽屉里。
- 收起侧栏（网页端 56 px 图标栏）：主会话和第一层项目的图标，各自分支最急的状态标在图标右上角；当前会话在某个第一层项目下时，该图标用 DSH 选中行的底色；分组图标会展开侧栏并打开该分支。

**自定义图标（缺陷：侧栏只画了预设图标）**

| 组合 | 侧栏显示 | 示例 |
|---|---|---|
| 自绘 + 颜色 | 20 px 色板底，自绘字形用该颜色的墨色 | 设计稿（紫）、Fishball Core（蓝）、隧道（薄荷） |
| 仅自绘 | 16 px 自绘字形，行的标签色，无底色 | 花园日志、唤醒调度 |
| 仅颜色 | 20 px 色板底，预设字形 | 文档站（薄荷） |
| 都没有（兜底） | 16 px 预设字形 | 桌面版发布 |

图标位 20 px（现行平铺列表 16 px，上一版 24 px）。侧栏读取 `drawnIcon`、`iconColor`、`iconRevision`：自绘图形经共享 drawn-icon 区块的 `drawnIconOf` 重新校验，颜色对照 `DRAWN_ICON.tones` 校验；任一项变化立即重绘该行（180 ms 淡入），两者都清除时回到预设图标。交互稿顶栏的四个图标按钮可以现场切换。字形与底块按已批准的 2/3 比例。

## 为什么比上一版好读，代价是什么

好读在于：

1. **父级是画出来的**。上一版只有 12 px 的空白缩进，父子关系要靠对齐去猜；这里每个子项目由一条线挂在父级下。
2. **不用进入就看得全**。上一版第 5 层起要点「›」进入，路径只留两级、其余收进「…」；这里任何深度都在原位，打开深处的会话也只是展开祖先。
3. **状态在固定的一列**。上一版是图标角上 10 px 的点和折起行的空心环；这里每个会话自己的运行、等你、未读都在行首同一列（与 DSH 自己的会话行同位），未读还加粗名称；折起的分支在右侧直接给出转圈和个数。
4. **时间和次序一致**。右侧时间就是排序依据，兄弟之间从上到下由新到旧；上一版折起的行显示整枝时间、展开的行显示自身时间，次序看上去是乱的。

代价是：

1. **深树更密**。缩进总宽仍限 36 px，8 层时每级只有 5 px，线挨得很近，拐角只有 4 px，要顺着线认父级；树变深或变浅时，整棵树的级宽会一起变（中层到深层，「唤醒调度」左移 21 px）。
2. **列表更长**。深而活跃的分支整条展开在原位，半屏的列表更常需要滚动；上一版用「进入分支」换来的短列表没有了。
3. **状态列占宽**。它每行占 12 px，靠更窄的三角和 20 px 图标位（上一版 24 px）抵回大半：280 px 侧栏第一层名称 141 px，上一版 144 px。
4. **状态分两处**：会话自己的状态在行首，折起分支藏起的状态在右侧；只扫行首一列会漏掉手动折起的分支。
5. **父级行显示整枝时间**（来自子项目时为浅色），不再单独显示它自己最后一条消息的时间。

## 实现需要的数据

| 数据 | 来源 | 现状 |
|---|---|---|
| `parent_project_id`、`name`、`project_path`、`archived` | taskboard 页流 `projects` | 已有；侧栏目前没读 `parent_project_id` |
| `icon`、`drawnIcon`、`iconColor`、`iconRevision` | 同上 | 已有；侧栏目前只读 `icon`（上面的缺陷） |
| `projectSessionId`、`projectSessionStatus` | 同上 | 已有 |
| 最后一条消息时间 | core 的 `fishballLastMessageAt` 投影 | 已有，现行列表在用 |
| 运行、等你处理、未读、出错 | DSH `ctx.uiSession.sessionStatus`：`running`、`pendingInteraction`、`completionUnread`、`completionFailed` | DSH 0.3 已有，需注入 `uiSession.sessionStatus` |
| 主题色 | `p_default.iconColor` 的 seed，否则 `#EC0A6E` | 已有 |
| 手动展开 / 折起 | 页面内存，不落盘 | 新增 |

## 待确认

1. 「活跃」窗口取 24 小时（沿用上一版）是否合适？
2. 是否开放「仅颜色」？按现行契约颜色只随自绘一起存储，这一组合目前不会由数据产生，侧栏仍把它画出。
3. 行首转圈比 DSH 默认粗、深一级，是否接受？

重新生成交互稿：`node docs/design/sidebar-project-tree-v2/build.mjs`（固定读取本机 DSH 0.3.0-rc.2；若测试辅助解析到别的检出则拒绝生成）。截图辅助参数：`scene`、`theme`、`width`、`main`（主题色）、`hover`（画出某行的悬停）、`rail=1`、`measure=1`（把各层名称可用宽度写进标题）。
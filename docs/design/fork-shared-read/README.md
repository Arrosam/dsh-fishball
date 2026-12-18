# FORK1 · 共享读取后 fork 多会话（核查与 A/B 方案）

日期：2026-12-19　基线：`origin/staging` @ `3976cf4e1`　调查对象：DSH `0.3.0-rc.2`

状态：**静态核查完成；运行时 A/B 未执行。** 本开发会话按指令不占用 lab slot、不跑浏览器/运行时验收，只做源码核查与静态检查；3 区域 A/B 与独立性/工作树实测推迟到 batch test session。本项不包含产品代码变更。

## 结论摘要

1. DSH **有**普通会话 fork 原语，也有持久化的缓存用量记录。
2. 应使用 DSH 的普通 Session fork（`session.fork` / `SessionData.fork` + `agents.createFromData`），**不要**用 `dsh-subagent-fork-in-process`：后者产出受父 subagent 树约束的子代理，不是可独立挂任务、独立释放的普通会话。
3. 普通 fork 子会话拥有新的 Session ID，是独立 Agent、独立日志；继承前缀是一次性快照，不随父/兄弟会话后续写入变化。普通 fork 不写 `parentSession`/`origin`（只有 `origin: 'side'` 的侧边对话记录父会话），不进入 subagent ownership fence。**注意：子会话日志包含继承前缀，统计子会话自身用量必须只计 `inheritedEventCount` 之后的自有事件，不能直接累加子会话整份日志的 `tokenUsage`。**
4. 子会话可通过 DSH working-directory / worktree 能力切换各自检出目录，继续使用同一 Session ID；header 的 `cwd` 仍指向原始项目，生效目录由 `workspace-root/change` 投影决定。
5. fork 后同一 provider/model 有实现依据：子会话继承的 `request/header` 会先于创建时的 fallback `agentOptions` 被 `AgentModel.current()` 选中；仅显式记录的 effort 随 `lastUsed`/`pending` 继承，adapter-defaulted effort 会被重新解析；创建 fallback 只传 `provider`、`model`。运行时须核对实际请求头。
6. 缓存用量：每次模型尝试的 `assistant/message.data.usage`（或 `assistant/attempt` 流末 usage）包含 `inputTokens`（未命中输入）、`outputTokens`、可选 `cacheReadTokens`/`cacheWriteTokens`；`tokenUsage` 投影汇总全会话四类计数；UI 统计栏也展示 cache hit/各项计数。字段缺省与 0 不能混为一谈。
7. A/B 尚未产生任何 token 数据；下文给出 batch test session 可直接执行的 3 区域对照方案和判定标准。

## 一、DSH fork 原语核查

### 1.1 普通 Session fork 的公开路径

`@deepseek-ai/dsh-api-session-controller` 提供 Remote `session.fork`：

- 请求：`{ sessionId, atSeq?, allowMigration?, origin?: 'side' }`（`src/types.ts:253` 附近）。
- `atSeq` 省略时取最新已完成轮次边界：最后一条 `turn/end` 之后、遇到下一条 `turn/start` / 追加型 `user/message` / 已 splice 的 inbox 之前（`src/commands.ts:74-84`）。显式 `atSeq` 可切任意连续事件，包括未闭合轮次（尾部会补 `forked` 结果和结束符）；但本实验应等共享读取轮次结束后用默认边界 fork，避免合成 closer 干扰读取上下文与缓存前缀。
- 省略 `origin` 得到普通子会话；只有 `origin: 'side'` 才写入 `parentSession`/`origin: 'side'`（`src/commands.ts:303-311`），并有额外限制：subagent 不能作为 side 源、side 不能再 fork side（`:267-274`）。
- 校验边界存在且日志连续，否则 `session/fork-unavailable`；冷源会话通过 `sessionQuery.observeSession` 观察，可用 `allowMigration: false` 拒绝先迁移（`:230-287`）。
- 生成新 `session-<uuid>`；用源会话 preset 的 `composeAgent` 创建；`source.data.fork(childId, { at: boundary, meta })` 后 `agents.createFromData(child, { mode:'create', agentOptions:{provider, model}, setup })`（`:298-317`）。
- 子会话附加到源会话所在 Workspace（`forkWorkspace`，`:288-335, 597-604`）；普通 fork 仍显示为普通会话。
- GUI 也暴露了普通 fork：Workspace 会话右键菜单 `Fork`（`dsh-client-ui-workspace/src/client/session-actions/context-menus.tsx:68-73`），`forkSession()` 将子会话放在源会话上方并增加标题（同包 `navigation.ts:340-369`）。

低层原语：`@deepseek-ai/dsh-session-data` 的 `data.fork(childId, { at, meta? })`：

- `buildForkCreation()` 校验 `at` 为源日志中连续事件的序号，子 header `isSeeded: true`，默认继承 `source.header.cwd`（可用 `meta.cwd` 覆盖），`parentSource: { sessionId, endSeq }` 仅用于存储前缀共享（`dsh-session-data/src/data.ts:317-351`）。
- `buildForkSeed()` 复制 `[0..at]` 闭区间事件，追加 `session/end-seed { inherited: true }`；若尾部有未闭合步骤/轮次，以 `forked` 结果、步骤/轮次结束符补齐（`dsh-session/src/fork.ts:16-27`；`dsh-session-store/README.md:149-157`）。
- 继承前缀内的工具请求缺结果时，补合成的 `forked` 结果提醒模型父会话可能在 fork 点之后继续执行，只可自动重试只读/幂等操作（`dsh-session/README.md:217-221`）。

### 1.2 不是 subagent fork

`@deepseek-ai/dsh-subagent-fork-in-process` 是 subagent delegation backend：seed 只到父会话最后一个已完成轮次，子代理受父 subagent 树/预设修订/权限边界约束，不是普通 DSH 会话，不能独立挂到 Workspace、独立归档/释放。不满足本构想要求。

## 二、顾问提醒逐项核查

| 事项 | 静态结论 | 依据 / 边界 |
|---|---|---|
| 普通会话、可独立挂任务 | 是。普通 fork 子会话为新 UUID 的普通 Session，无 `origin`/`parentSession`，不触发 subagent 限制；自动加入源 Workspace。 | `commands.ts:298-335`；`buildForkCreation`；`dsh-api-session-controller/README.md:30,40` |
| 可独立释放 | **部分成立，需区分层级。** Session 侧无运行时父子释放链：父会话归档不会按父 ID 连带归档/门禁子会话，子会话可按自身 ID 独立停止活动并归档。但普通 `session.fork` RPC 在 `agents.createFromData` 后丢弃了返回的 `AgentHandle`，`agents.get()` 只返回 Agent，Session API 没有独立 dispose/close remote；`archiveSession` 只写归档集合并（可选 `stopActivity`）停止活动，不等于释放/卸载 Agent 的 `AgentHandle.dispose()`。要让一个持有者独立释放 Agent，只能由宿主自己走低层 `source.data.fork()` + `agents.createFromData()` 并保留两个 handle，或通过拥有 handle 的创建方。 | `commands.ts:313-317`；`dsh-agent/src/index.ts:180-196,489-503`；`dsh-workspace/src/index.ts:451-490`；archived-session-gate 把普通 fork 视为独立对话；无父子运行时绑定 |
| 父会话释放后子会话仍存活 | 静态上成立：普通 fork 无运行时父链，存储 `parentSource`（只是创建选项，不在 `SessionHeader`/日志里）只用于前缀共享；JSONL 在创建时复制完整 seed 到子日志，不触碰父写者；SQLite 让子日志引用父段前缀并拥有自己的尾段，若父写者正在关闭则等待其 closeCompletion，否则 flush 父写者；归档不删除任何日志。 | `dsh-session-persistence-jsonl/src/index.ts:460-489`；`dsh-session-persistence-sqlite/src/sqlite.ts:897-940`；`dsh-session/src/types.ts:113-123,161-170`。**父进程释放后重启恢复实测仍推迟到 batch test session。** |
| 各自换工作树 | DSH 有工作目录服务与 worktree runtime/tools：`ctx.workingDirectory.set` 追加 `workspace-root/change`，`worktrees.create/enter/exit` 或 `enter_worktree`/`exit_worktree` 让同一 Session 进入/离开独立 Git worktree；默认池在 `<当前检出>/.agents/worktrees/<name>`，新分支从本地 commit 创建，不动源检出。 | `dsh-working-directory/README.md:36-48`；`dsh-experimental-worktree/README.md`；`dsh-experimental-tool-worktree/README.md`。注意：header `cwd` 仍为源项目，Workspace 归属仍按 header；生效目录是投影值。worktree 工具需对应 bundle 启用（Web 的 Change requests & worktrees 或独立 bundle）。 |
| fork 后用同一 provider/model | 有继承机制：`AgentModel.current()` 先读继承日志投影 `pending ?? lastUsed`（来自 `model/selection` 和 `request/header`），无记录才用 live options；因此读取轮次结束时子会话默认沿用父最后请求的 provider/model，以及显式记录的 reasoning effort（adapter-defaulted effort 会重新解析）。控制器的 `agentDefaultModel.currentSelection()` 只作无记录时 fallback，且只解构 `provider`、`model`。 | `dsh-agent/src/model-selection.ts`；`commands.ts:301-317`。**A/B 必须从子会话 `request/header`/usage 记录实际核对一致性。** |
| fork 完立即开始可继续加热前缀缓存 | 缓存复用要求 wire 请求前缀（system、tools/request header、继承消息）一致；继承前缀原样复制，未变化时 runtime-context 不再追加，变化（如进入不同 worktree 的目录行）追加在继承历史之后。注意历史在 DSH 日志层是 append-only，但**不同 adapter 的 wire 序列化可能改写历史**（DeepSeek 说明：执行世界路径变化会重写历史描述文本，图片刷新/上传表示也会影响复用；reasoning passback 也会追加），因此 worktree 切换不保证在所有路由上 100% 前缀不变，以实际测量为准。立即发子任务把新输入接在已缓存前缀后；provider 侧缓存 TTL 不在 DSH 控制内，须尽快启动并实测 `cacheReadTokens`。 | `dsh-agent-loop/README.md:68-74,153-169`；`dsh-working-directory-context/README.md`；`dsh-llm-deepseek/README.md:188`。 |
| fork 是快照；改区域外文件前重读 | 是。seed 是 fork 点一次性前缀，父/兄弟之后追加的事件不会进入子会话，子会话也不知道其他工作树中的写入。跨区域修改前必须重读文件。 | `dsh-session-store/README.md:151-157`；subagent fork README 也说明快照性质 |
| 共享热点文件单一写者；每区域写集不相交 | 这是任务划分/协作约束，不是 DSH 强制隔离。DSH 提供独立 worktree、沙箱边界随 `workspace-root/change` 移动，但不会阻止多个会话改同一文件；热点文件应只分配给一个区域或设为只读上下文。 | `dsh-sandbox-policy/README.md:51`；实验设计须把写集不相交作为验收项 |

## 三、缓存用量记录核查

### 3.1 事件级（每次尝试）

- `assistant/message` 事件的 `data.usage?: TokenUsage`；`assistant/attempt` 可从流末尾 usage chunk 取同结构。`TokenUsage` 字段（`dsh-llm/src/types.ts:176-195`）：`inputTokens`（**未缓存**输入，与缓存桶互斥）、`outputTokens`、可选 `totalTokens`、`cacheReadTokens`、`cacheWriteTokens`、`reasoningTokens`。
- `retry` 同一步骤的新尝试会另计；最终 assistant 消息样本替换同一尝试的流式样本（`dsh-token-meter/README.md:49`）。
- 适配器映射：
  - `dsh-llm-deepseek/src/translate.ts:34-44,173`：从 Messages 兼容流读取 `input_tokens`、`output_tokens`、`cache_read_input_tokens`、`cache_creation_input_tokens`，并计算 `totalTokens`。
  - `dsh-llm-pi-ai/src/stream.ts:27-33`：`cacheRead`/`cacheWrite` 非零时映射为 `cacheReadTokens`/`cacheWriteTokens`（为零时字段缺省）。
  - 若路由/适配器不报告缓存字段，`cacheReadTokens` 缺省；用量投影把缺省按 0 累加。**不能把“没有字段/为 0”直接证明为无缓存命中**；需确认路由报告能力，或结合 provider 账单明细。

### 3.2 投影与会话汇总

- `dsh-token-meter` 注册 `tokenUsage` 投影：`uncachedInputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`（`src/usage-projection.ts:15-26,118-160`；`README.md:49`）。`dsh-base` 组合已挂载 `token-meter`。**该投影折叠整份持久日志，包含 fork 继承前缀**（`README.md:49`）；对 seeded 子会话直接读取 `tokenUsage` 会把父共享读取轮的用量再计一次。
- 客户端可通过 session projections 读取 `tokenUsage`；UI 的 UsagePill 显示 cache hit 与四项计数（`dsh-client-ui-chat/src/client/chat/StatsPills.tsx:296-346`）；逐轮精确统计可用 `deriveTurnTokenUsage(events)`（`@deepseek-ai/dsh-token-meter/client`），但它要求**单个完整 turn 的局部事件范围**（`turn/start` 到 `turn/end`；第二个 `turn/start` 会使其失效，`src/turn-usage.ts:169-209`），不能喂整份 seeded 日志。
- 实验计量规则：**P 的日志只计一次**；每个 fork 子会话只计自有事件，即 `Session.inheritedEventCount` 之后（`ownEvents()` / `isOwnSeq()` 或按 child-owned turn 切片）；原始 per-attempt usage 与继承前缀分开对账。`parentSource` 不是 `SessionHeader`/日志字段，需在 fork 调用处记录，或从 `inheritedEventCount` 推导切点。记录 provider/model/effort、preset、工具头、时间间隔和是否发生压缩。

## 四、3 区域小规模 A/B 方案（batch test session 执行）

> 本开发会话不执行以下运行时步骤；这是可直接交接给 batch test session 的协议。

### 4.0 固定条件

- DSH `0.3.0-rc.2` 隔离测试 home；按 `TESTING.md`/`local-test-envs` 与 browser-skill 规则操作，不用真实用户 profile。
- 同一 provider/model（及其 effort）贯穿父会话与所有子会话；优先选**确实报告** `cacheReadTokens` 的路由（如官方 DeepSeek Messages 兼容适配器路径）；A/B 全程不变更 DSH 默认模型或 session model。
- 固定 preset 与工具集（fork 创建时沿用源 preset）；A 组父会话与三个子会话在 fork 后不新增/移除工具，不压缩，不触发模型切换通知。
- 准备一个受控 fixture Git 仓库（也可用仓库内三个不相交小区域，但 fixture 更易重复）：`shared/contract.md`（只读共享契约）与 `region-a/`、`region-b/`、`region-c/` 各 2–3 个文件；三个区域的写集两两不相交，共享/热点文件不列入任何写集。每个区域任务是一个小而确定的代码改动，并提供同一验收检查命令。
- 记录父会话结束共享读取（`turn/end`）到每个子会话首个请求的时间差，尽量立即启动。

### 4.1 A 组：fork 共享读取

1. 在 fixture 仓库根目录建一个普通父会话 P（同 provider/model）。一个已完成轮次内只读读取 `shared/contract.md` + 三个区域文件，输出简短索引/摘要；不得修改文件。
2. 等 P 的该轮完成并使会话空闲，记录 P 的 `tokenUsage`（P 整份日志只计一次）、请求头与 tool header 摘要。
3. 对 P 执行普通 fork 三次（`session.fork`，不传 `origin`；默认已完成轮次边界，或显式 `atSeq` 指向 P 读取轮次的 `turn/end` 边界）。得到 C-A、C-B、C-C 三个普通子会话。
4. 用宿主侧 `ctx.worktrees.create/enter` 在发送任务前让每个子会话进入自己的独立 worktree（若让模型调用 `enter_worktree`，那次工具调用请求本身就是子会话首个请求，必须计入 usage；B 组也要做对称的 worktree 准备，或两臂都明确计入）。随后立即分别发送对应区域任务：只改本区域写集；若需改区域外/共享文件，先重读并停下来报告，不直接写。fixture 基线须先 commit，因为 worktree 只检出已提交树。
5. P 不再写入并归档/停止活动（普通 UI/API fork 无法单独 dispose 子/父 Agent；若用保留 AgentHandle 的宿主 harness，才可验证只 dispose P 的 handle）。确认三个子会话仍可列出、继续运行和按自身 ID 独立归档；独立 AgentHandle.dispose 只在保留 handle 的 harness 中验证。
6. 从各会话原始事件记录 usage：P 只计一次；C-A/C-B/C-C 只计各自 `inheritedEventCount` 之后的自有事件（不是整份 `tokenUsage` 投影）。A 组总成本包含“P 的共享读取输出一次 + 三个子会话的追加输入（含 cache read）+ 各自输出”。

### 4.2 B 组：读清单 + 摘要冷读

1. 不使用共享读取父会话；固定一份与 A 组相同信息的 `shared/contract.md` + 预写摘要/读清单（为隔离读取变量，该摘要由 fixture 预先固定，不额外计模型生成成本；如需由会话生成，则两臂都计入同一生成成本并单独列项）。
2. 从干净基线各建三个普通新会话 B-A、B-B、B-C（同 provider/model/preset/tools），使用与 A 组对称的宿主侧 worktree 准备，分别只读本区域文件与共享契约后完成同一区域任务；各自在独立 worktree 中执行。
3. 记录 B-A + B-B + B-C 的 usage；B 组总成本为三次冷读 + 三次任务执行。

### 4.3 记录与对照表

每个 session/turn/attempt 记录：`provider`、`model`、`reasoningEffort`、`sessionId`、`inheritedEventCount`/`isSeeded`/`origin`/`parentSession`（A 子会话应为 seeded、无 origin/parentSession；`parentSource` 需在 fork 调用处单独记录，不在 header/日志里）、`inputTokens`(=uncached)、`cacheReadTokens`、`cacheWriteTokens`、`outputTokens`、`totalTokens`（若提供）、起止时间、首个请求时间差、worktree 路径/分支、是否发生压缩或模型/工具变更、验收命令结果、写集实际文件列表。

派生指标：
- 会话总 prompt 侧 = `uncachedInputTokens + cacheReadTokens + cacheWriteTokens`；cache hit 率 = `cacheReadTokens / prompt 侧`（仅在该路由确实报告字段时计算）。
- 按 provider 当前单价估算成本（未缓存输入、缓存读/写、输出分别计价）；若单价不可得，至少并列四项 token 原始计数与总量，不自行编造单价。
- A 组 = P + 三个子会话的**自有事件**合计（父前缀只计一次）；B 组 = 三个冷读会话合计。同时记录每组任务正确性和耗时。owner 已接受的前提：压缩丢缓存属不考虑的 edge case；接受把更贵的输出成本转化为输入成本。

### 4.4 判定与失败解释

- 正确性相同、写集不相交且总计费等价成本 A < B，且 A 子会话首个任务请求出现 `cacheReadTokens > 0`（或 provider 账单证明命中），才支持 fork 方案。
- 若 A 子会话 `cacheReadTokens` 缺失/为 0：先查 (a) 该路由是否报告缓存字段；(b) 子会话请求头 provider/model/effort、preset、tools 是否与 P 一致；(c) 是否在 P 之后发生压缩/模型切换/工具变更；(d) 启动间隔是否超过 provider 缓存 TTL；(e) fork 边界是否包含读取轮。不要直接把 0 归因于方案无效。
- 3 区域单次是探索性小样本，不是统计显著结论；条件允许时重复 2–3 轮并交替 A/B 顺序，记录 provider 侧缓存共享对后跑组的影响。
- 运行中必须验证的独立性/工作树项：A 子会话出现在普通会话列表/Workspace（不是 side/subagent）；父会话归档后子会话仍存活（普通 API 没有独立 Agent dispose；若测释放，须保留 handle 的宿主 harness）；重启后按子会话 ID 恢复继承前缀与自身新增事件；子会话可各自进入/保留/独立归档 worktree；归档创建的 worktree 的清理按 DSH 规则只影响对应会话（`retainOnArchive` 会保留）；子会话没有普通 fork 的运行时父释放链。

## 五、推迟到 batch test session 的运行时检查

- [ ] 实际执行 4.1–4.3 并产出原始 usage/账单证据（当前本报告没有任何运行时结果）。
- [ ] 验证父会话归档后，普通 fork 子会话在内存与重启后仍按原 ID 存活；子会话按自身 ID 独立归档不影响父/兄弟。若需验证 AgentHandle.dispose，使用保留两个 handle 的宿主 harness，并只在 harness 内验证。
- [ ] 验证子会话可进入各自独立 worktree，header/Workspace/沙箱边界与归档清理行为符合预期。
- [ ] 验证子会话 `request/header` provider/model 与父读取轮一致；显式 effort 随记录继承，adapter-defaulted effort 重新解析；`cacheReadTokens` 来自 provider 报告。
- [ ] 验证共享读取父轮边界、无压缩、工具/预设一致、立即启动的时间窗口；记录 provider 缓存 TTL 或过期影响；确认子会话 usage 统计只取自有事件、未重复计入父前缀。

## 六、范围边界与仓库影响

- 本项只做核查与实验方案，**未改产品代码**；DSH 本体不可在本仓库修改。
- 若后续要把该模式用于 Fishball 自己的 task session：当前 Fishball task 创建/校验明确要求空白普通会话，`verifyHeader` 拒绝 `isSeeded`、`parentSession`、`origin`（`dsh-fishball/packages/core/src/manager/task-handoff.js`），且 task 会话使用 `<home>/fishball/tasks/<taskId>` 专属目录；这需要另立产品设计/实现任务，不能由本调查直接推导为已支持。

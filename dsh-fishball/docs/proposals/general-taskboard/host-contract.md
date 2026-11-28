# 普通 DSH 会话的宿主契约

**结论：可以从本机已绑定会话的日志重建一轮的最终文字和实际请求路由，可以在同一会话压缩后的下一次模型请求恢复备忘；不能把一组 `idle` 状态读数当作「全板空闲且已独占下一轮」的证明。** 前两项不需要 Fishball manager、connector 或第二个工作会话。严格自动叫醒需要额外的准入保证；缺它时只展示提醒，不向会话投递。

核对对象为已安装 DSH **0.2.2-rc.3** 的声明及实现，未启动实例、未读取用户会话。下列宿主路径均相对于该版本的 `node_modules/@deepseek-ai/`；`lib/types/` 是发行声明，`src/` 为该版随包实现。以下将宿主事实与通用板插件应补的规则分开。

## 一、谁在工作，谁能看板

| 要回答的问题 | 已有证据 | 通用板契约 |
|---|---|---|
| 哪一个会话？ | `dsh-agent/lib/types/index.d.ts` 的 `CreateAgentOptions.sessionId` 是 registry 与 journal 共用 ID；`dsh-agent/src/index.ts` 的 `AgentRegistry.get/list` 只返回本进程已发布实例。 | 插件记录本板与明确成员的持久绑定；注册、解绑有代际。每次工具执行、读取备忘、付费处理和发送前复验绑定。标题、显示名、cwd、最近活动者、浏览器当前 tab 都不是身份；不得按同目录批量读取日志。 |
| 哪一个工作区？ | `dsh-workspace/src/index.ts` 的 `list/get/archivedSessionIds`、Workspace 的 `sessionIds`；归档不删除成员槽。`dsh-working-directory/src/index.ts` 的 `WorkingDirectoryService.get(session)` 返回当前生效目录，不等于创建时的 `session.header.cwd`。 | 区分宿主 workspace ID、当前 cwd、本板成员身份；换目录、重绑、归档或权限改变时复核原目标，绝不沿目录或标题找替身。冷会话只读检查可用 `dsh-session-query/src/index.ts:140–156` 的 `observeSession/inspectSession`，不为做检查创建或恢复 Agent。 |
| 根、分叉还是子代理？ | `dsh-session/src/types.ts` 的 `SessionHeader.parentSession/isSeeded/origin/delegationDepth` 分别表达谱系/继承/粗分类/委派深度；继承前缀长为 `session.inheritedEventCount`。`dsh-subagent/src/index.ts` 的 `subagent/start,end` 报告 `runId,provider,id,parentSessionId,local`（`src/types.ts:95–115`），是一次驻留，不是一轮普通根会话执行。 | 父得权不等于子得权；子或 fork 即使带有父消息，也不能继承板绑定或替父上报。只归属当前绑定且 seq 不在继承前缀内的事实；外部 provider 缺本机日志时不能假装可观察。Team 自带的任务图是队内服务，不是本板的会话注册表。 |
| 何时装/卸？ | `dsh-agent/src/runtime-types.ts:277–310` 的 `agent/created` 是 scoped、串行且被等待；source 为 startup/resume/clear/compact。`agent/disposed` 告知实例退场，不等于删会话。`AgentSetup` 是 factory 发布前的组装，不是全局监听所有创建的入口。 | 先订阅再与 live 列表对齐；按实际对象去重，卸载撤销作用域、取消未决工作。初始化不等待自己 `whenIdle()`，不阻塞宿主建会话。恢复按 ID 和代际重绑；不要把 `created(source:compact)` 当作每次成功压缩的通知。 |

## 二、工具可见性和结果证据

`dsh-tools/lib/types/contracts.d.ts` 的 `ToolDefinition/ToolRegistrationOptions/ToolRunContext` 及 `dsh-tools/src/index.ts:121–152`：`ctx.tools.register(definition,{when})` 返回 disposer。选专属 Agent 作用域，或在插件根注册后按实际 `when({agent,modelSelection,signal})` 限制每步可见性；false 同时从声明与可调度集合移除。定义需合法 output schema/render。处理器仍须按 **exec.agent、当前绑定和修订** 授权，不能接收模型传来的工作区/会话 ID 当权限；绕过条件、缺 agent、作用域被撤回均拒绝。不要全局暴露 manager 工具，也不要将 prompt 指引当 ACL。

`dsh-tools/src/events.ts:8–49`：`tools/pre-execute` 在许可前、`tools/execute` 包围实际调度、`tools/post-execute` 仍可改写结果；旁听用 `tools/result(exec,result)`，检查 `isError`，而不是从工具名或 stream delta 声称成功。`src/pipeline.ts:406–425` 显示这是同步发起且隔离失败的通知，不是可回放队列、事务或回执。PTC 下 `run_code` 是外层：`dsh-tools/src/contracts.ts:175–201` 及 `dsh-tool-executor-ptc/src/ptc.ts` 的子调度传 `callId/rootCallId/parent/agent`；并行结果可乱序。不要据外层名称、程序文本、stdout 或切断的父调用推定内层已提交/回滚。**板操作的权威成功凭证是板存储事务的修订/回执**，而非任一层工具通知；工具观测也不是普通会话最终答复的来源。

## 三、如何可靠地观察一轮（含热装、重启和重放）

1. **取原始日志，不抓 UI。** `dsh-session/src/index.ts:68–85` 定义 `ctx.on('session/event',(session,event)=>…)`：内存日志接受 append 后通知；批量 append 发布某成员时，`session.seq` 可已越过整批。只按 `event.seq` 推进；它不是 fsync、更不是板持久化。对已授权成员，使用 `dsh-session-projection/lib/types/index.d.ts` 的纯折叠（以 header 和 inheritedEventCount 初始化），或 `dsh-session-query/src/index.ts:190–209` 的 `readSession(sessionId)` 取经重放校验的单次完整快照。后者会物化整份日志，应限授权范围和资源；不存原始对话副本。不要让新代码依赖已标明禁止新增调用的 `Session.snapshotEvents/ownEvents/eventAt`（`dsh-session/src/index.ts:739–778`）。
2. **从明确生效点连续折叠。** 绑定时记起始 seq/代际，不追认授权前的历史。先接实时事件，取一致快照至水位，再按 seq 拼接缓冲尾部；重复去重，遇缺号/截短/会话被换不跳过。新绑定跨过半轮，不能凭后半轮重建授权。暂存有限的轮/步、输入来源、最终候选和路由；以稳定的会话、板绑定代际、轮边界 seq 做观察键，结束 seq 为排序游标。receipt 与处理决定/写板在同一持久事务内；付费调用前先占用同一 receipt，崩溃后结果不明不重复扣费。重放/诊断/投影还原不触发副作用，证据不够记录跳过原因。
3. **以真实边界结束，不以「看起来空闲」结束。** `dsh-agent-loop/src/agent.ts:333–428,441–485,505–605`：`turn/start{turn}` **先于**首次 claim、pre-step、step/start；可被拒绝或空结束，完全没有请求。`step/start/end` 之间可有多次尝试，重试的 `assistant/attempt`、`interrupted:true` 的部分答复、工具调用都不是最终文字。`agent/turn-stopping` 后还可能追加输入再走一步，只认本轮匹配的 `turn/end{turn,reason}`。保守自动更新只收 `reason.kind==='completed'` 且终步有同 turn/step 的非中断、非工具调用的最终 `assistant/message`；按顺序仅取其 `data.message.content` 的 text 块。工具自行 conclude、空文本、max-tokens、blocked、aborted、interrupted、error、forked、未知结束原因均不借前一答复补齐。不得采集 reasoning、工具参数/结果、摘要或另一会话的文字。
4. **路由与来源分开。** 终条 `assistant/message.data.message.source.provider/model` 是生成这条答复的实际请求路由（`dsh-agent-loop/src/agent.ts:572–588`），并非模型供应商后台硬件/别名的证明。需要其余请求控制时按该次请求位置折叠当时有效的 `request/header`；`request/context` 只在路由、窗口等改变时写，不保证每步一条（同文件 `prepareRequest/buildRequest`）。不能用事后的 `agent.model.current()`、本机默认值或分析器模型补缺。分析器是另一次付费调用；选路、限制、超时用其自己的配置和宿主 `ctx.llm.listProviders/listModels/prepareCall`（`dsh-llm/src/index.ts`）；不改原会话模型，不另开可触发同一观察器的助手会话。现有 [模型适配器](../../../../amenities/taskboard/src/auto-model.js) 的路由/预算限制不因宿主支持更多模型而自动解除。
5. **防自激。** 回放本轮实际进入的 `user/message.data.source`，不把角色为 user 等同于人：运行时上下文、压缩 checkpoint、插件提醒都可以是 user-role。使用宿主 `MessageSourceMap` 的扩展类型和由投递方持有的 deliveryId/板记录标识提醒；不能靠匹配提示词文本。`dsh-api-session-controller/src/index.ts:483–490` 的普通 prompt 固定构造 `user|retry` 加 `rpcId`，非 owner 可带 principal，单独的 `kind:user` 不是经过认证的人类来源。用持久的 `agent/inbox/spliced` （`dsh-agent-loop/src/inbox.ts`）区分接受、取走、取消；结合已绑定的来源/实际入模记录。提醒轮、自动通知、重复投递、已知分析器来源不可再次触发提醒/付费更新；混合来源不能明确归属时不自动行动。远端 Fishball 的 `observeTurnFinished/isCurrentWorkTurn` 和 assignment 是[现有适配器](../../../../amenities/taskboard/src/auto-update.js#L17-L25)的协议，不是本机 DSH 的同名事件。

## 四、压缩后的同会话恢复

`dsh-compaction/lib/types/types.d.ts` 与 `dsh-compaction-basic/src/region.ts:204–245,491–511`：成功的 summary compaction 为同一 Session 写 `compaction/start`、计量/来源记录 `compaction/summary`、checkpoint `user/message`（surface replace，旧日志并未消失）、`compaction/end`；失败 end 带 error。以成功 end 的 `session.id + event.seq` 设待恢复标记。手动 `compactNow` 使用 `runMaintenance`，turn 可为 null，也可因没有合适范围直接返回 null。工具结果 prune 是另一类替换；不能仅凭上下文变短、summary 文字、session created 或 turn 切换推断成功。

复用既有 [registerReminder](../../../../amenities/taskboard/src/reminder.js#L23-L64)（`9cdcd701`）的语义，不换成 pre-step 塞消息：只订阅原绑定的 session，在该 Agent 作用域注册命名 `systemPrompt.context({required:true,interpolate:false,text})`，按板的已提交数据渲染有界备忘，包含压缩标记以免快照去重吞掉同文；不主动开轮。宿主 `dsh-system-prompt/src/index.ts:78–89,515–526`；`dsh-agent-loop/src/agent.ts:447–485,546–569` 在**每次尝试的循环内**先 prepareRequest，再 `refreshContext → project → buildRequest`；因此首次预组装后发生的自动压缩和同一步 request-error retry 都有下一次实际准入刷新。只有原实例的 assistant-stream start 消耗实时标记，不在 dry-run/渲染时清掉；断线恢复按成功压缩与后续 settled attempt 的日志顺序对账，fork 只看自有后缀。宿主没有声称文本已被模型理解；标记证明的是请求交付边界。板读失败则跳过并诊断，不能让宿主正常推理失败。

## 五、向已有会话开轮与严格空闲的缺口

| 原语 | 确实能证明/执行 | 不能证明 |
|---|---|---|
| `agent.status`、`agent/status`、`whenIdle()` | `dsh-agent-loop/src/agent.ts:157–169,259–285`：running 与 idle 的进程内视图；等待当前 activity 链收束。 | maintenance 映成 idle 且进出不发 status 变更；idle 可以有 parked next-step、也可立刻接收其他工作；turn/end 时 driver 也可能立即处理下一轮。不是空闲持续时长或跨成员原子快照。 |
| `agent.followup/steer/inject` | 同文件 `send/wakeDriver`：followup → next-turn + 唤醒；steer → next-step + 唤醒；inject → next-step **不唤醒**。这是开已有会话一轮的执行途径。 | 入队不是 turn/start、更不是完成。普通 RPC prompt 经异步准入/去重后调用前两者（`dsh-api-session-controller/src/commands.ts:321–375`），不支持「仅当这个版本仍空闲且其他成员也未启动」；空内容 retry 的专门分支不能当作通用 API。 |
| `agent.runMaintenance(job)` | 同文件 `:204–221,235–256`：同步拒绝非真 idle、只保留这一个 agent 的 driver；期间唤醒输入可排队，收束后再 wake。 | 不排斥人工或其他插件入队，不锁其他 session、板或归档状态。即使 job 内检查队列再 followup，也不等于全板 CAS。 |
| 会话和板之外的活动 | `dsh-agent/src/archive-admission.ts:15–37` 报告运行轮（含等审批/回答）；`dsh-workspace/src/index.ts` 的 `workspace/session-activity` 是归档前的一次 provider waterfall，可补充报告。 | 没有「本板无活动」事件。无新 token、缺 live 对象、冷存最后一条 end、UI 显示 inactive，都不能断言维护、待准入提交、后台工作或远端子代理皆停。 |

**准入建议（缺失能力，不是 rc.3 导出名）：** 只对本板显式注册的全部成员核验，包括指定会话中的普通工作，不扫描所有同 cwd 会话；未挂载成员须有权威证据确认不运行，否则 unknown。指定目标还须确实存在、同一绑定、未归档且可投递。插件应拥有板版本、未完成项、成员版本、闲置窗口、原始投递 ID 与持久回执；宿主应在同一准入点比较成员活动版本、真实 driver/maintenance、inbox、在途输入与归档资格，成功才把带插件来源的消息一次交给指定既有会话；否则返回冲突/不可用。跨 provider 没有等价权威时不宣称覆盖。丢应答按原 ID 查回执，不盲重发。单进程互斥只协调本插件，不协调普通用户输入；不能用轮询、定时器、二次读状态或延长等待冒充这个保证。没有严格保证时关闭自动投递，保留板、手动操作、可核验的观察和压缩恢复。

**验收分界：** 同一轮多次工具/重试只产生一个合格观察；用户换模型后之前的文字仍归实际请求路由；fork 继承父轮不计；热装/重放不重复分析；成功压缩后无新 turn 也可在下一实际请求恢复，失败压缩不恢复；一名成员等待用户、一名成员 maintenance、目标在检查后收到人工输入、或重启后回执不明时，均不能报告「已在全板空闲时发出一次」。

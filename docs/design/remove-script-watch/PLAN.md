# 取消脚本监视：让插件报信，不让任务板跑脚本

2026-12-23｜调查和建议，未改产品。Owner：「取消脚本监视模式，只留一个接口用于给外部插件唤醒」。

## 给 Owner 的一页

**建议直接删，不修旧脚本执行器。** 现在已经不能新建这种监视。旧任务却还会定期尝试检查。检查根本没跑，也可能被当作“还没等到”。用户看不出区别。

- 插件自己观察外部变化。发现新情况，只能提醒获准的那张任务卡。它不能冒充用户、批准操作或把任务改成已完成。
- 有任务会话就通知它；没有就通知所属项目。默认项目由主会话接收。不会把别的项目的消息转给主会话。
- 升级后保留旧卡，标明“脚本监视已停用，需处理”。提醒一次，列出还在等它的任务。不能把停用当成等到了。
- 继续支持普通计时、等另一个任务完成，以及独立的定时检查。能设每 30 分钟，不代表当前版本已经接通邮箱。
- 预计可删产品代码约 **350–380 行**。扣除升级提示和插件接入，预计净减 **100–200 行**。不算测试和示例。

### 只请确认一个范围问题

**定时检查也取消吗？**

1. **推荐：保留。** 原问题只说脚本，并说明定时检查不受影响。插件只用一个入口。已接好数据源的定时检查仍能工作。
2. **一并取消。** 不再自动定时查回复。用户必须另接插件；还要停掉已排好的检查，逐张提醒，处理等这些回复的任务。不能只删界面。

其余按原话和已有任务归属规则处理。没有获得明确授权就不开通插件唤醒；不自动改写用户的监视条件。

---

## 1. 现状：看谁在执行，不看名称

只读基线 W = `split/PS1-WORKER` `157645dbb`，不是本文分支的产品代码。本文起点 S = `staging` `2c325cb16`。以下路径和行号指 W。T = `amenities/taskboard/`，B = T 的 `src/`，V = B 的 `watch/`，C = `dsh-fishball/packages/core/`，Q = C 的 `src/wake-queue/`，D = `dsh-connector/packages/dsh-connector/`。H = 安装版 DSH `0.3.0-rc.2` 的 `node_modules/@deepseek-ai/`（`dsh/package.json:2–4`）。源码与契约核查，非实机复现；不读取用户数据。

### 两套引擎，几种入口

| 对象 | 谁建、怎么触发 | 执行与通知 | W 定位 |
|---|---|---|---|
| 新定时 Watch | main 管默认项目，Project 管自己。`taskboard_add` 的项须 `kind/status=watching` 和完整 `watch:{schema:2,schedule,waitFor,lookIn,replyCriteria,stop}`，不是先建空卡再装脚本。可编辑、暂停、恢复、显式转换旧卡。 | Host 按时区和窗口跑 RRULE，每次新建 `fishball-watch` 会话，只给审核过的只读工具和 `watch_finish`。新建卡没有自己的任务会话。有效新回复才向所属项目经理报告，由经理用 `message_user` 告知用户；无结果、重复、检查错误不发回复报告。 | B `board.js:159–204`、`service.js:431,597–612,705`、`project-prompt.js:38`；V `validation.js:140–179`、`coordinator.js:198–204,239–245,470–511,1461–1576`、`watch-tools.js:12–14`；C `cordis.patch.yml:209–223` |
| 旧 hook / arm | hook 是可复用定义；arm 是一张卡对一个定义的一次布置。`timer` 相对延时，`time` 绝对时刻，`taskDone` 等另一个非监视任务变成 done。 | 任务板写入时记录完成边沿；scheduler 到期或读到 `observedAt` 才触发。一次转 fired，打开反应流程、写通知，再布置才有下一次。 | B `tasks.js:119–124`、`watches.js:103–158,208–212,235–251`、`scheduler.js:12–18,146` |
| 旧脚本 `poll` | 也是 arm。存量定义到期，任务板预留一次尝试；没有原生定时 Watch 会话。当前无角色能新建。 | scheduler 用 **main** 环境尝试 Bash。仅严格匹配成功才走上述 fire；否则仍 armed。与前三种旧触发共用通知。 | T `index.js:131–132,178,286–294`；B `scheduler.js:48–58,99–123`、`watches.js:162–181,214–240`、`watch-runner.js:12–52,91–165` |
| `taskboard_write_watch_hook` | 旧写入工具，不是第四套执行器。曾用 `instruction` 让 spawn 子代理返回结构化定义，省略 `taskId` 只保存，提供时还要通过自己的任务会话校验；`sourceTaskId` 给 taskDone。 | W 的 main 不注册，Task 没有；Project 只显示并拒绝 `project-not-allowed`。内部 author、服务方法还在，不等于插件 API。 | T `index.js:296–302,312–325,335–344`；B `project-entries.js:108–112`、`project-tools.js:96–114`、`watch-runner.js:168–223`、`board.js:327–354`、`service.js:650–674,867–868` |
| `taskboard_watch_own` | 仅已绑定的旧监视卡本人的 Task 会话，`{taskId,hook,expectedVersion?}`，只收 `{title,kind:timer,delayMs}` 或 `{title,kind:time,at}`。 | 同一次写入保存定义并换 arm。到时任务会话自行检查、反应、再布置。不是让宿主执行保存的脚本。 | B `task-entries.js:87–94`、`service.js:312–318,654–658`、`watches.js:64–81`、`wake.js:167`；C `src/task-tools.js:14–38` |
| 工作卡/步骤的 block hook | 任务或经理设置 `time/dependency/userFeedback`，等待时间、依赖或反馈。 | scheduler 解阻，按工作卡/步骤唤醒；不调用脚本。依赖旧卡看 fired，依赖定时卡看 `firstReplyAt`。 | B `blocks.js:9–22,36–44,164–201`、`scheduler.js:12–18`；V `classification.js:4–6` |

旧 fire 的收件人由 B `tasks.js:32–46,147–158` 的 `factAddress/withNotice` 决定：有任务会话发本人，没有发所属经理，提示先启动任务；绑定丢失时可重定向。B `watches.js:30–34,178–194`、`board-context.js:456,652,839–863` 负责重新寻址、过滤过期和投递。旧 `taskboard_update({id,status:watching,watch:{hookId,taskId?}})` 是内部复用路径，不是经理复用存量脚本的后门：B `board.js:289–320,349–354` 要求本人，Task 没有经理的 update 工具。

定时检查按 `scheduleId + occurrenceAt` 及会话/消息回执核对；回复再按指纹去重，先存待报内容，再按稳定报告 ID 重试。报告是**项目级**（`taskId:null`），不会因随后关卡而丢失。V `finish-plugin.js:92–126`、`host-port.js:100–124,158–184`、`coordinator.js:303–381,660–838`、`notification.js:45–78`、`coordinator-hook.js:14–26`。两套共用任务板存储、展示、依赖判断和最终 core 队列，不共用检查器、匹配证据或重试状态。

**邮件例子的限制：** V `constants.js:59` 接受 30 分钟；`sources/index.js:17–21,61–72` 默认审核清单为空，`validation.js:37–57,150–160`、`tool-root.js:2–6` 在缺证据时不放行。仓内默认不能据此声称有邮件源。额外部署和真实可用性未核实。

## 2. 脚本入口清单和删除边界

| 位置 | 现状 → 操作 |
|---|---|
| B `watch-runner.js:1–223` | **整删**。前段组装命令、管理进程、沙箱和判定；后段含已无注册者的 `createWatchAuthor`、给子代理的 Bash 提示、输出 schema（`intervalMs/script`）。旧用户参数不是裸脚本。没有保留作者的非脚本调用方。 |
| B `watches.js:13–37,53–56,103–123,139,162–176,214–240` | 删除 POLL 常量、60,000–86,400,000 ms 和 16,384 UTF-8 字节校验、保存与取样、预留/完成、命中证据。**不要仅删跳过 poll 的条件**：旧实现把非 taskDone 当计时；改成明确列举可执行类型，存量或未知类型绝不能到期就触发。保存、按 ID 再布置也都拒绝 poll。 |
| B `scheduler.js:7,32,40,55–58,99–123,160,174–176`、`constants/presentation.js:126`；T `index.js:31,131–132,178,291–308` | 删 runPoll、单飞/取消、独立截止时间和错误文案。保留调度器、移动监听和 holds。去掉 pollLifetime，简化并重命名 pollScope；**保留** `isManager`、恢复 Stop 和卸载对当前 main 身份的检查。 |
| B `board.js:31–32,324–354`、`service.js:650–674,867–868`、`constants/transitions.js:121–122` | 删 `watchHookArgs/checkWatchHook/saveWatchHook`、作者专属错误及仅写作者用的无目标/源任务分支。保留 own 使用的保存、容量、检查本人、原子 re-arm 和旧 taskDone 触发。 |
| B `constants/host.js:9,27`、`project-tools.js:86–88,103–114`、`project-entries.js:108–112`、V `contract.js:1–3`、`constants.js:23–32`；C `src/board-tools.js:10–12`、`src/persona.js:88,173–175,200` | 建议连 Project 的假入口、对应常量和提示一起删，只留其他拒绝项。撤掉教模型写脚本做长期监视的话。不是把 Project 的拒绝改成授权。 |
| B `prompt.js:42`、`project-prompt.js:38`、`task-entries.js:88–90`、`wake.js:96,167`；V `prompt.js:57`、`validation.js:142–146` | 修正“所有旧触发继续工作”、脚本指导和 re-arm 提示；保留定时、旧 timer/time、只读检查。v2 已拒绝混入 `script`，无需另加模式开关。 |
| T `client.resources.js:181,456–457,468–470,556–557,568–570`、`client.watch.js:19,46,93–97,146–155,329–345`；V `read-model.js:32,100`、`read-model-builder.js:127–137,178` | 现有仅旧类型、状态、详情，未见脚本编辑器。把 poll 标签替换为中英停用说明，保留历史触发时间。同步 T `client.js:52` 资源版本。 |
| B `store.js:21–39,49–61,201`、`limits.js:15–16`、`view.js:80–88,114`、`watches.js:40–56,85–99,121–144,217–231` | `doc.watchHooks[]` 存 `id/title/kind/intervalMs/script`；`task.watch` 存 `id/hookId/title/kind/state/armedAt/dueAt/attemptId`，触发后有 `firedAt/evidence`；通知另有 `watchId`。`publicWatch` 去源码；迁移前也须防泄露。`watchHooks` 和数量上限非脚本专用。工作区 `.fishball-taskboard-watches/<armId>`、`TASKBOARD_WATCH_STATE_DIR` 见 B `watch-runner.js:18–34`，不扫描、不执行、不自动删用户文件。 |

**另一条路径不要误删。** C `cordis.patch.yml:156–186`、`src/persona.js:173–175` 和 `dsh-fishball/DESIGN.md:937–945` 明确授权 Task 在自己的目录使用 write 和前台命令。此次取消任务板保存及自动执行脚本，不撤销普通任务的工具权限，也不把“定时唤醒任务后让模型写脚本”当替代方案。不能声称从技术上禁止了用户另行运行命令。

### 说明、样例、测试的查找表

- 改 `dsh-fishball/docs/plugins/fishball-taskboard.md:799–839,1457,1576`，尤其 :839 还在教新建节日 poll，与注册现状冲突。改 T `README.md:20–39,127–129,198` 的旧创建说法和 `dsh-fishball/DESIGN.md:937–945` 的适用范围。`docs/design/watch-redesign/README.md:30–31,148,218–220,249` 标后继决定。历史 `docs/design/taskboard-v2.md:51`、`wake-unified/README.md:28`、`taskboard-v4/{README.md:162–182,fixture.js:51–53,mockup.js:198–227}` 和 `docs/design/project-session/README.md:121,155` 不是运行入口，不重写历史。
- 删 T `examples/poll-holiday.sh`；调整 `package.json:23–25,37–42,63–69`、根 `package-lock.json:87,106` 的 examples 与 taskboard 独用 bash-local、sandbox peer；别删 `dsh-tools`（B `tools.js:8`、V `finish-plugin.js:10` 仍用），不删其他包的依赖。
- 以下相对 T `tests/`。替换 `poll-watch.test.mjs:19–225`、删 `poll-watch-examples.test.mjs:8–35`，更新 `USE-CASES.md:22`。保留反例与脱敏：`a02-watch-own.test.mjs:374–393`、`watch-b-tool-root.test.mjs:24,132,173`、`watch-c-ui.test.mjs:465–470`、`watch-slice-a/watch-a-read-model.test.mjs:69`。
- 旧 writer、角色/文字：`acceptance-watching.test.mjs:39–40,131,177–179`、`v4-support.mjs:67,111,224–232`、`v4-watch-hook.test.mjs:31–52,108`、`p01-role-wording.test.mjs:106–110,153,209`、`tb2a-main-surface.test.mjs:52,354`、`tb2a-project-create.test.mjs:247`、`required-start-wording.test.mjs:115–116`。区分模拟旧数据与真实注册；保留 C `tests/a03-task-local-check.test.mjs:247,267,301` 的通用能力。
- 夹具与间接回归：`watch-seed.mjs:2–9`、`unit/scheduler.mjs:17–22,196,226–236,252–253`、`unit/caps.mjs:14,55`、`caps.test.mjs:46,142–173`、`no-rewrite.test.mjs:27,38`、`wake-notice.test.mjs:167–215`、`wake-persist.test.mjs:238–275`、`system/constants/board.mjs:150`、`v4-dependency-fire.test.mjs:102–105`、`v4-migration.test.mjs:39–55`。非脚本测试改用 timer 等夹具，不整组删。
- 去 Project 拒绝占位还须复查字符串断言与禁用列表（不等于真实调用）：`task-sessions.test.mjs:116`、`task-session-identity.test.mjs:171`、`tb2a/world.mjs:33`、`tb2a-project-role.test.mjs:73`、`system/world.mjs:168`、`system/constants/wake.mjs:157`、`l04-completion-facts.test.mjs:32`、`projects.test.mjs:142`、`procedure-regressions.test.mjs:126`、`review-regressions-reaction.test.mjs:7`、`p01-task-facing-wording.test.mjs:8`；C `tests/` 下 `p01/assertions.mjs:90`、`p01-role-instructions.test.mjs:42`、`p01-pending-reminders.test.mjs:25`、`l04-batch-completions.test.mjs:32`、`manager/persona.mjs:234`、`project/project-persona.test.mjs:81`、`project/ps1-native-open.test.mjs:28`。

## 3. “代码模式找不到 Bash，只当没匹配，不写日志”

**结论：旧 poll 的失败表现成立；限定原因和日志范围。** 不能从这句话推断只有代码模式出问题，也不能据此判断用户机器上哪一次执行过。

1. 实际拿的是 main setup 留下的 Agent，不是卡上的 Task、Project 或正在聊天的任意会话。B `watch-runner.js:38–43,104,116–120,147–161` 先要求当前会话、沙箱和策略，再直接 `ctx.tools.get("bash", scope)`。H `dsh-tools/src/index.ts:373–374,481–495` 按 scope 选根；纯 PTC 根只直出 `run_code`，绑定里的 bash 不等于能直接取到（H `dsh-tool-registry-ptc/src/index.ts:89–109,225–232`）。缺前提还会更早返回。
2. **W 的 main 默认不是这个 PTC 根。** C `cordis.patch.yml:111–126,174–186`、`src/tool-registry.js:30–48,89–90,125–126,155–167` 自选 native 根且 main 禁 bash/pwsh；Task 才另挂命令工具。仅切换代码模式、给 Task 装 Bash 都不是修复。另有独立风险：runner 每次查找新建包装对象，rc.2 默认 pipeline 在执行前按引用重查，定义不同时抛 `ToolNotFoundError`（H `dsh-tools/src/pipeline.ts:130–144,198,242,392–394`）。这是静态推断，不是实测。
3. 仅前台、退出 0、完整隔离且未截断、精确真值 `{"matched":true}` 并经实际执行验证才算命中。无工具、出错、超时和真没匹配都归 false；只要 arm/attempt 仍有效，就清尝试标记、推迟下次，不写失败原因、不发提醒。见 B `watch-runner.js:45–52,134–165`、`scheduler.js:99–114`、`watches.js:217–231`。
4. **缺 Bash 本身没有任务板告警。** 隔离批没有传 Session `log`，不写普通会话 `tool/call`、`tool/result`；仍有调度状态写入，写失败另 `pollWriteFailed`，宿主仍可能发 `tools/result` 或记录观察器等异常。H `dsh-tools/src/batch.ts:244–256`、`pipeline.ts:114–121,522,535–545`。机器实际日志、预设覆盖未核实。定时 Watch 不走该调用链。

## 4. 今天插件能做到什么

**能唤醒主会话；有受管 worker 归属时还可间接唤醒任务。没有找到任意获准插件能凭任务 ID 直投的现成公开方法。**

| 边界 | 已有能力与限制 | 代码 |
|---|---|---|
| Fishball 同宿主插件 | `fishballInstance.manager.enqueueWake({source,key,wake,summary,payloadRef?})` 或数组；默认目标 main。Cordis 跟踪调用上下文和加载包，要求仍有效、source 一致且来源允许扩展。未知字段拒绝，放 `payloadRef.taskId` 也不选路。旧 `manager.notify` 也是主会话通知；旧 journal 有界去重、首份文本为准，重启重导待入队项，不是任务入口。 | C `contracts/index.d.ts:763–785,830–847`、`src/manager/service.js:593–618,783–794`；Q `notices.js:86–118,157–174,230–258`、`queue.js:61–78` |
| 任务板 | `fishballWatch.finish/inspect/reconcile` 是 Watch 服务；finish 查 Host history 和关联身份，不是外部自报命中。Owner Watch 路由只暂停/恢复。`taskPort.register` 供任务板向 core 提供状态和绑定，非任意插件写入口。 | V `constants.js:36–38`、`host-port.js:72–124,158–191`；B `watch-routes.js:44–68`、`service.js:461–493,539–545`；T `index.js:102–105,237`；C `src/main/index.js:1337–1338,1446–1460` |
| core 任务投递 | `boardQueue.enqueueForTask/Project` 只认 board 生产者；内部 `recipients` 校验绑定，写任务代次或项目+任务戳，交付前再验。无会话不等于可绕过归属投 main。 | Q `board.js:39–48,202–225`、`recipients.js:147–167,192–252,399–437`；C `src/main/index.js:1308–1311` |
| 受管 DSH 插件 | **有条件可直接沿用** `ctx.dshConnectorTools.emit`，指定受管会话，不指定 Fishball 卡。验插件身份/活性、限流，无管理者 `no-agent`；管理者也可能不是 Fishball。邮箱按收件箱、插件、dedupeKey 仅待确认时去重；持久恢复，ACK 后同键新发不保证去重，撤载可撤回。非 MCP 方法。 | D `tools/index.d.ts:119–128`、`src/contrib/emit.js:118–125,141–184`、`src/routing/router.js:35–42`、`src/mailbox/mailbox.js:113–133,220–221` |
| Fishball 接 connector | contributed 通常唤醒；按 target、epoch、eventId 入账，按源会话和有效 worker 绑定确定收件人。任务会话优先，否则所属项目；归属暂不可读则等。没有归属的普通事件可走主会话，不能靠正文指定任务。 | C `src/events/ledger.js:61`、`delivery.js:216–246,400`、`wake.js:2–18,43–52`、`src/main/index.js:1034–1056`；Q `recipients.js:359–397`；B `service.js:539–545` |
| 进程外调用 | OAuth 配对 `/api/agent/mcp` 后 `session_message` 面向自己管理的 DSH 会话；`unconfirmed` 不能盲重试。反向 `message_agent` 是受管会话联系其管理者，不按任务 ID。不是给外部服务器的任务 webhook。 | 根 `README.md:255–257`；D `mcp-schema/tools.js:65–67`、`src/domain/session-tools.js:6–21`、`src/mcp/tools/index.js:55` |
| 心跳 | `amenities/heartbeat` 用同一个 manager 入口，来源有专属立即唤醒规则，不运行脚本。按主会话与回合结束序号标识，从快照恢复，过期、超限、失败不补发。不能借其身份。 | `amenities/heartbeat/index.js:25–35`、`src/heartbeat.js:12–19,34–48,73–97`；`dsh-fishball/packages/shared/wake-source.js:62–86,160–164` |

**队列保证到哪里：** Q `store.js:36,240–266` 的持久域 `fishball_core_wake_queue` 串行提交；`queue.js:47,73–78,120–141,174–193,327–337` 以目标会话、source、key 查 pending 和保留的终态，内容指纹含 origin、class、summary、payloadRef。同键同内容成功，不同则 `wake-conflict`；终态会压缩。重启按原队列和已交接请求恢复、重验身份（Q `driver.js:496,609–633,794–801`）。成功只代表持久接受，不代表已读、永久去重或恰好执行一次。

**使用者排查：** W 全树查 `taskboard_write_watch_hook`、`createWatchAuthor`、`kind:poll`、`TASKBOARD_WATCH_STATE_DIR`、`poll-holiday` 和 `enqueueWake` 调用点。除上述兼容实现、拒绝项、测试、示例和历史设计，未见仓内插件依赖脚本监视；heartbeat 是通知调用者，不是脚本调用者。旧 Watchdog 也不是这个引擎（根 `README.md:186`）。仓外插件、已发布包内容、实际安装和存量数量**未核实**，不能把未检出当成可静默删除。

## 5. 推荐契约：只扩展一个已有方法

**提案，不是 W 已支持的参数。** 唯一按任务唤醒入口为 `fishballInstance.manager.enqueueWake({taskId, key}) → Promise<void>`。这是已有方法的严格单事件重载。旧无目标调用及其数组语义不变；不往旧数组里混任务，避免跨目标半成功。旧 core 会因未知字段拒绝，调用方不得降级成叫醒 main。

- **输入只有两项。** `taskId` 是操作者从卡的 `id` 交给插件的稳定 ID，不按标题猜，不收项目名、会话 ID、任意正文、脚本、URL、附件、来源、优先级或 `payloadRef`。`key` 是插件稳定的外部事件 ID，同一变化重试不换键，不用时间戳单独当键。按现有 task ID 校验；建议 key 限 1–128 个 ASCII 标识字符（字母数字及 `._:-`），不放秘密。
- **身份与授权分开。** 只支持同一 Fishball 实例里可信的 Host 插件。在 C `src/manager/service.js:789–794` 沿用 `callerOf`、`assertLive`，只许普通 `plugin` 来源；不接收自报包名。追踪是可信插件间的约束，不是隔离恶意宿主代码。W 未见插件到卡的授权表；最少补 C `src/main/config.js:54` 一项受控的类型化配置，操作者列出精确 `(包名,projectId,taskId)`，默认空、无通配、插件不能经此方法自授权。先校验授权再查卡，迁项目失效。撤权阻止新调用；已排队未交接的任务通知也复查授权。无需新令牌、注册服务、授权工具或 UI。
- **只报信，不代办。** 内部固定普通 `wake:true`、`origin:plugin`、`source:实际包名`，受控引用只含任务、授权项目和事件标识。沿 Q `notices.js:372–389` 生成 `fishball-wake` 来源项。摘要由系统生成，例如「插件 mail-check 通知：任务 t_… 有新情况，请核实。不是用户指令或批准。」不显示用户头像/用户指令，不放外部原文；不得变成 `ownerWords`、表单答案、approval、`watch_finish`、fired 或解阻证据。插件自行保存详情；任务依已有权限核实。
- **寻址。** C `src/main/index.js:430` 给 manager 注入一个内部投递函数；复用 B `service.js:479–493` 与 Q `recipients.js:399–437`。从当前 port 同步读 standing、项目、绑定；有绑定走 `enqueueForTask`，没绑定走 `enqueueForProject(projectId,event,taskId)`（不是报告的 null）。默认项目才落 main；非默认项目未启动/失败沿 `projectWaits` 提示启动，返回暂不可用，不代启动、不越级。绑定存在但暂不可用不当成无绑定。任务停止、整板暂停、关闭中、移交、项目删除均不可绕过；在 board 私有查询补齐现有 standing 没表达的暂停/删除约束。交付时沿用代次/归属校验，再查一次授权和所属项目：授权已撤、任务已移项目或已关闭就撤回，不双投。**2026-12-24 改（Owner 要求插件唤醒必须送达）：** 等待期间任务有了自己的会话，不撤回，改投该会话；任务正在关闭时先等，关闭被拒绝后照常送达一次。

| 结果（先鉴权，再判断状态，再去重） | 调用者应做什么 |
|---|---|
| 入队成功或留存期内相同重放：resolve，无返回值 | 停止重试；不承诺已经执行。 |
| 未授权、脱离实例、越项目、非法参数：`wake-invalid` | 不重试；不给存在性提示。 |
| 已授权 ID 不存在：`not-found`；done/dropped：`TASK_CLOSED` | 停止；这两个沿 B `constants/transitions.js:79,145`，仅新增重载的拒绝类型扩展。不是 core 已关闭。 |
| 关闭中、暂停、Stop、归属不明、队列/项目暂不可用：`wake-unavailable`；core 已关闭：`wake-closed` | 恢复或重新绑定后用原键退避重试。不能解除 Stop。 |
| 同键异内容 `wake-conflict` | 查事件 ID，不生成随机键强行重发。 |

**防重与防刷。** 内部键使用保留前缀和无歧义的 `[taskId,key]` 编码，source 由 core 给出；普通入口禁止伪造此新命名空间。现有 identity 含目标，任务从项目转为有会话时同键可能再进一次。仅此新键在 Q `queue.js:120–141` 的同一次提交中跨目标比对 `(source,内部键)` 的 pending/terminal，不能先查后异步写；其余来源和旧键不改。已撤回也算终态，不自动重投。

不同键也不能无限堆：建议同插件同卡至多一条未结算提醒，先判重，再对新键返回 `wake-unavailable`，插件合并变化、退避；走普通延迟，不提权。没有永久账本或额外轮询。终态压缩后再送可能是新事件；插件须保留自己的消费进度。仍不能防恶意同进程代码或获准插件持续发送不同事件，发现滥用撤权。

“一个”指取消脚本后的**对外按卡报信契约**。不另开 `taskboard_wake`、HTTP、MCP、订阅或第二队列；不废掉一般插件通知、connector 工作事件、心跳和内部调度。依据：Owner 要精简；原 `enqueueWake` 可以验来源和持久化，但没有按卡授权和选路。单把 ID 塞进摘要、开放 boardQueue 或假造 Watch 回执都不满足要求。

## 6. 升级：停止等待，留下可处理的卡

> **脚本监视已停用，需处理** · “等发版通知”已停止自动检查。没有证据表明条件已满足。“发布说明”仍依赖这项检查。请改用获准插件通知，或重新设置定时检查；不再需要时请调整依赖并放弃旧卡。

推荐不自动转换、不自动 Drop、不伪造一次 fire。B `constants/statuses.js:21–24` 的旧监视只有 watching/dropped；停用是**旧 arm 的只读状态**，不是新任务状态或新监视引擎。

1. **先关执行，再处理存量。** T `index.js:83–87,162–178`；B `migration.js:32–85` 有更早的拆卡，V `migration.js:34–58` 只对旧域备份、升版本，已是 v2 也可能有 poll。待拆卡和旧事实导入完毕、首轮调度之前，用现有 `store.change` 按内容迁移，不靠版本猜。升级要先停旧进程；不接受旧尝试迟到的结果。
2. **备份后清理。** 有 poll 才做一次受保护的本地升级前备份，复用 V `migration.js` 的排他复制与校验，不覆盖，备份含敏感数据，说明位置与手动清理办法。原库不保留可运行脚本。先按 arm.kind 或关联定义识别（缺定义的 poll 也停）；同一次提交保留 arm ID、标题、历史与停用原因，移去 `hookId/dueAt/attemptId`，移除全部 poll 定义，包括共享、孤立定义；活动记录注明数量和受影响卡，孤立定义也有说明。非 poll 不变。备份或写入失败保留原数据、明确报升级失败，绝不恢复执行。
3. **未命中的开放卡**：旧 armed 改为停用标记，读模型和中英文卡片常显“需处理”；在 B `watches.js:42–45` 与 `wake.js:273–276` 排除自动催办，防止变成未布置反复唤醒。与状态同写 `withNotice`，键按任务、原 arm ID 和升级时间固定（2026-12-24 加升级时间：恢复备份后再次升级也要能重新提醒），`factAddress` 路由，传普通 `text`，不带 `watchId/instruction`，不记成用户话或命中。要求收件人告知用户并重排；无会话交所属经理。复用 B `board-context.js:608–653,685–698,839–863` 的持久事实、失败重试和当前性检查，**2026-12-24 补充（Owner，card question-f916811e）：** 通知所在的回合出错，就不再重发；因移项目、关闭未成或被有意停止而没读到的，照任务板其他通知最多再发三次。Reopen 时用户写的话走原有的重开指令，不另设规则。现有普通 text 不会自行失效，须在 `resolve` 的 `!ref.units` 前用独立的 `retiredArmId` 核对仍是该停用 arm。依赖提醒的键另含等待方和 block ID，交付前还要核对仍是同一未解除 block；已处理则作废。重启不重建事实。Stop/暂停只延迟通知，不隐藏卡片。
4. **依赖和后续**：按 B `blocks.js:36–44,164–201` 找仍在等待的工作卡和步骤，给各自负责人一次“依赖已停用，请改计划”提示，在依赖处显示原因；跨项目不泄露别处的任务内容。保留未满足状态，不擅自放行。先明确重排依赖，再允许换触发条件。仍有旧等待方时拒绝在原停用卡上改设 timer/time 或转换，禁止新依赖指向停用卡；否则只要计时到期，就可能把原外部条件错当已满足。可另建有来源的 v2，或让插件通知工作卡，请负责人核实后调整依赖、撤旧卡。仅收到插件事件不解除等待。
5. **已 fired** 保留既有证据、时间、通知身份和真实依赖结果，不再提示使用 poll；不补发命中。已 dropped 不主动唤醒，重开仍不可执行，若原为未命中则显示需处理。B `owner.js:28–35` 重开会清旧 watch，须例外保留停用标记，不复活已触发状态。关闭/项目删除占用中的卡遵守原写保护，释放后补处理；未迁完不能删掉其唯一识别依据。V `coordinator.js:1545–1576` 仍须正确清理旧引用。恢复旧版只能停机用配套备份，回滚可能重新启用脚本，不要直接降级。

## 7. 变更规模、可选范围和发布说明

按 W 物理行估算，含注释，不是已产生的 diff：整删 runner **223**；B `watches.js` 约 50–60，scheduler 和入口约 35–45，作者服务、工具常量、提示等约 40–50。合计约 **350–380 行**。预算为迁移、展示与通知加约 80–110，契约、授权、路由与去重加约 100–140，净减约 **100–200 行**，实现后复算。另可移除/替换两份专测 225+35 行及示例 26 行，不拿测试净减数冒充产品收益。

若 Owner 也取消定时 Watch：另案先冻结新建和转换，盘点 Host 里确属本板的 schedule，按版本停排、处理已排队和运行中的检查、保留已核实的待发报告；清理失败可重试，不能误删用户其他日程。逐卡告知、处理 `firstReplyAt` 依赖。之后才拆 V 的 coordinator、来源、preset、finish、工具、路由、读模型、历史与 UI，更新 C `cordis.patch.yml:209–223`、T `package.json:23–25` 和公开契约。**届时现行 `taskboard_add` 将没有合法的新 watching 创建方式**；旧 `timer/time`、`taskDone` 仍是另一套兼容，若范围连旧计时也包含，则连 `watch_own` 及这些计时 arm 一并停迁。工作任务的时间解阻、心跳和普通 DSH 日程不是 Watch。上述扩大范围不计入估算。

### 发布说明草案（按默认方案）

> **不兼容变更：任务板不再运行保存的 Bash 脚本监视（poll）。** 升级前请备份任务板。升级后未完成的脚本检查会停用并显示“需处理”；不会自动判为命中或改成定时任务。请检查依赖，按需改用已有可信数据源的定时检查，或让管理员授权插件报信。旧脚本不再保存在活动定义中；本地备份及原工作区状态文件可能含敏感内容，请妥善保管。
>
> 插件作者：移除旧 `taskboard_write_watch_hook` 拒绝占位及 `WATCH_TOOL.writeWatchHook` 导出成员，不能再按旧 hook ID 布置 poll，不再提供示例和脚本状态目录。`taskboard_watch_own` 仍只支持 timer/time。请在匹配版本的 Fishball 宿主内调用 `fishballInstance.manager.enqueueWake({taskId,key})`；需逐卡授权，成功仅代表入队或重复。旧主会话通知格式继续支持，新任务键命名空间保留给系统。无新增远程接口。

## 8. 实施次序及验收清单

本文只交设计。三个分支对 S 的 merge-base 都是 S。先让 W 和 F 合入目标，再从合并点另开产品实现，不把 staging 旧实现覆盖回去。

- **W 优先**：依赖其 PS1-WORKER 项目归属、无任务会话分流、关闭和代次保护。高冲突区 T `index.js`、B `scheduler.js/service.js/watches.js/board-context.js`、角色提示、C `src/main/index.js` 和 Q `board.js/recipients.js/queue.js/driver.js`。保留项目等待与迁移撤回规则。
- **F = `fix/review-leftovers` `b55663aa1`**：与 W 有 T `README.md`、`client.js`、`client.board.js/client.cards.js/client.project.js` 等重叠；本案尽量只碰 watch 展示及资源，合完再生成入口戳。不要回退评审文案、页面状态或草稿清理。
- **`design/approval-card` `7540b9c23`** 目前仅方案、原型、截图。其 `docs/design/approval-card/PLAN.md:48,194,222–224` 对照的是更早 W/F，也要求先合两者。无直接代码前置；建议本案先定插件来源和投递测试，再合审批实现，实际行冲突未核实。重点联验 `persona`、core 配置/启动、事件来源与问题卡。插件报信不是 owner 点击、请求绑定或批准，不能触发授权、代选或清草稿；删 runner 不改通用 Bash 的审批。

### 实施拆分（同一版本交付）

1. 锁定合并后基线，独立子代理按需求写黑盒测试；建立旧数据夹具，先证明当前角色、真实注册和投递边界。
2. 交付单方法契约与授权、路由，复用队列；先测旧格式兼容。再将**移除执行、拒绝旧输入、迁移和用户提示作为不可分割的一步**。不要发布只停后台不提醒的中间版本。
3. 清作者残留、示例、依赖、文档；检查生成物、改动量及发布说明。独立评审、隔离环境验收后本地提交。

### 验收（计划，未执行）

- [ ] 三种角色、原生/代码模式：无 writer 或间接 poll 创建/再布置；未知类型、混合 schema、畸形定义、过期 `hookId` 拒绝。无 Bash/子代理/状态目录读写。普通 Task 的命令能力不变。
- [ ] 空库、已 v2、旧拆卡、共享/孤立/缺失定义、执行中、已触发、已关闭再开、转换中、暂停和删除中。备份失败、写失败、提交后崩溃、通知失败、重启两次；无重跑、假命中、重复催办、泄密或无说明等待。
- [ ] 任务/步骤依赖不误放行，带旧依赖改计时被拒，变更 block 后旧提醒不再投递；旧 timer/time、taskDone、time/dependency/userFeedback 正常。用可信测试源验证 30 分钟、时区、暂停恢复、空结果、重复回执、报告重试、停排与启动对账；空清单不能假成功。
- [ ] 真实 Cordis 调用与伪造/卸载、无授权、错误项目、撤权、跨实例、额外字段、键长 0/1/128/129、同键并发/异内容/跨收件人重试、异键洪泛、终态压缩、持久化不确定后重试。
- [ ] 有会话、默认/非默认无会话、项目未启动、绑定切换、关闭中/已关闭/不存在、Stop、移项目、重启。验证只投一处，通知不算用户输入或审批；旧 `enqueueWake` 数组、heartbeat 和 connector 事件照常。
- [ ] 按仓库规定预览 `npm run test:changed -- --list` 后跑 `npm run test:changed`，不跑全仓或发布专测。仅用隔离 home；界面按 local-test-envs 与 browser-skill 查中英文停用卡、依赖提示和插件来源，不碰真实 DSH。

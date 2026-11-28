# 通用会话任务板 · 设计提案

[中文走读](walkthrough.html) · [交互样稿](index.html) · [原生 goal 与任务板续行](goal-continuation.md) · [已核实的宿主契约](host-contract.md)

每个 session 自己维护任务和备忘。板上还有可推进项，获准后就继续**原会话的下一轮**；不等其他会话，不设定时提醒。Fishball manager 使用同一种板，只在升级时一次性接收旧板。

**建议默认值：** 两个开关各自默认关。用户显式开启续行后，连续 3 个无进展板轮或本次授权累计 12 轮即停；人工接手、异常、提问、审批或原生 goal 优先。独立开启自动更新时默认跟随原会话当轮实际模型。

只含提案和静态样稿。核对范围：本仓 staging、在途模型选择方案、备忘恢复 `9cdcd701`，以及 DSH `0.2.2-rc.3` 的原生 goal/round-driver、agent loop 和 session 服务。包仍在本仓，旧行为见[Fishball 任务板](../../plugins/fishball-taskboard.md)。

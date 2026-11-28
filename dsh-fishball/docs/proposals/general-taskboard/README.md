# 通用工作区任务板 · 设计提案

[中文走读](walkthrough.html) · [交互原型](index.html) · [宿主契约与缺口](host-contract.md) · [空闲提醒状态机](idle-reminder.md)

**已定：** 普通 DSH 插件、每工作区一块板、同区全会话共享；包仍在本仓的 `amenities/taskboard`，npm 名仍为 `fishball-taskboard`。Fishball 只是安装它的一台 DSH。

**供评审：** 建议无工作区不建板；旧全局板只迁到原管理会话所属工作区；提交前检查修订号，冲突返回草稿；压缩触发按会话，备忘内容按工作区。可选的自动更新跟随来源当轮模型；建议空闲提醒只面向指定接收人，缺少安全准入时只在界面提示。

本目录只包含设计。检查基线：`staging@d84fbb2d`、已安装的 DSH `0.2.2-rc.3`、备忘恢复 `9cdcd701`、暂停的提醒试验 `61559289`；模型选择按用户指定的在途结果设计。现行行为另见[旧设计](../../plugins/fishball-taskboard.md)。

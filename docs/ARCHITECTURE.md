# 单机数据流

## 更新路径

`Refresh.cmd` 调用 `forge/__main__.py:main`。`seed` 载入 `data/openings.json` 的人工整理结构和 `data/public.json` 的公开快照。前者记录对原文的核对结果，不作为人工评测金标准。离线构建不会访问网络。

`refresh` 使用最多三个线程读取 7 家公司的 [Greenhouse Job Board API](https://developers.greenhouse.io/job-board.html)。请求只访问固定主机及代码内的公司标识。每次读取限制 24 MB，网络操作超时 15 秒，拒绝重定向。主线程收取结果，每家公司独立事务写入。没有在网络等待期间持有写锁。

| 表 | 键 | 主要字段与用途 |
| --- | --- | --- |
| listings | (board, post) | payload 保存岗位和证据，first_seen 固定首次观测，last_seen 最近出现，missing_since 最近一段缺失的起点 |
| syncs | board | checked 最近尝试，successful 最近成功，error 错误类型。暂不保存每次尝试的历史 |

主键索引用于同公司查询、幂等更新和点查。当前规模可全量生成页面。没有为字符串搜索建立额外索引。将来若改为增量接口，先用实际查询和 EXPLAIN 选索引。

`validate` 拒绝空列表、总数不符、异常 ID 和同编号冲突。`apply_board` 仅对完整响应标记缺失。岗位再次出现时清除缺失标记。相同 ID 不会有第二行，仍会更新观测时间。网络失败保留旧记录，合法空列表也会被保守地判为异常。

## 展示与个人记录

`snapshot` 生成只含公开数据的视图，核对过的关键引用丢失时撤回原建议。`render` 在同目录写临时文件再替换页面。只支持单个刷新进程，两个同时刷新可能争用同一临时文件。

`web/model.js` 决定分组、毕业窗口、搜索、排序、备份校验与状态转换。无月份时只显示需核对，不填造日期。`web/app.js` 用 textContent 构建界面。网页不主动联网，点击外链才跳转。嵌入的 JSON 转义小于号，防止 JD 中的脚本结束符截断数据。原文链接仅由固定主机、受控招聘板及数字 ID 构造。

个人记录放在 `careerforge:v1`，以 `board:id` 为键，记录 status、date、resume 和 note。已投日期为本地日历日。默认 new 可转入 saved、later 或 applied。已投退回待投需要确认，保留简历与备注。导入先校验再询问冲突覆盖。在多窗口写入前比较上次读到的快照，发现变化后停写并建议导出。此检查无法消除两个写操作恰好同时发生的竞态。

## 后续扩展

需要跨设备同步、后台提醒或多版本投递时，将私有记录迁移到本地受保护接口，拆分 applications、application_events 和 resume_versions。建模时保留“一个岗位多次申请”的可能性，事件有来源和幂等键。未经确认的模型建议不进入最终状态。

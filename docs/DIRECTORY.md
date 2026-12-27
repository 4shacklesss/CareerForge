# 如何发现新招聘板

## 数据来源

[moonie0201/ats-directory 的固定版本](https://github.com/moonie0201/ats-directory/tree/055911218e6e359ef8600f2cd875932dfdfbd90b) 以 [CC0 1.0](https://github.com/moonie0201/ats-directory/blob/055911218e6e359ef8600f2cd875932dfdfbd90b/LICENSE) 公开招聘系统标识。CareerForge 在 2026-12-26 获取其 companies.jsonl.gz 和 blocklist.txt。压缩包的 SHA-256 是 `ff7f35475169bb18c6c8cf502d03f77fb66b05e8fea04a1036e6a7d2fdb607e0`。目录仅用于发现候选。企业职位原文和招聘要求来自各自招聘平台。

原始 1,804 条记录中，按接口、状态、站点、区域和已有招聘板排除后剩 1,048 个候选。跳过标识极短、测试、特定往年和内部邀请等入口后，基础目录有 1,036 对平台与原始标识，其中 Greenhouse 361、Lever 301、Ashby 374。另从下方招聘页补入 7 个入口后，[data/directory.json](../data/directory.json) 共 1,043 个，其中 Greenhouse 367、Lever 301、Ashby 375。该文件仅包含平台与标识。

## 找更多公司

2026-12-27 复核公开招聘页。以下 8 个软件方向样例为首次试查提供排序依据。Cognitiv 原本就在目录中。另 7 个入口来自各自的公开招聘页。Sierra 的动态页面需要运行 JavaScript，方向和地点来自该页的公开索引，需进官网再核实。链接可能关闭或改变。

| 官方职位样例 | 优先查看的原因和限制 |
| --- | --- |
| [Perpay](https://job-boards.greenhouse.io/perpay/jobs/4034578007) | 2027 全栈校招，Python / Django，列出 1 至 2 段全栈实习。 |
| [OpenSesame](https://job-boards.greenhouse.io/opensesame/jobs/8418272) | 美国远程软件实习，接受在读或毕业不超过 12 个月。 |
| [Sierra](https://jobs.ashbyhq.com/sierra/149f368c-52d5-408f-ba26-ad888f318a00) | 2027 Agent 软件校招，旧金山或纽约，详见动态招聘页。 |
| [Cognitiv](https://job-boards.greenhouse.io/cognitiv/jobs/4567394009) | 机器学习基础设施，毕业窗口到 2027 年夏，另收近一年毕业生。 |
| [Moloco](https://job-boards.greenhouse.io/moloco/jobs/8220100003) | 美国后端方向暑期实习，须在实习期间保持在读。 |
| [SingleStore](https://job-boards.greenhouse.io/singlestore/jobs/8205427) | 2027 数据库引擎校招，旧金山或西雅图。 |
| [Workshop](https://job-boards.greenhouse.io/workshop/jobs/5237900007) | 2027 软件暑期实习，须能在奥马哈混合办公。 |
| [The Brattle Group](https://job-boards.greenhouse.io/thebrattlegroup/jobs/4751955005) | 数据与 AI 工程，2027 年 7 月到岗，明确无移民担保。 |

在工作台点击「找更多公司」，默认预览前 3 个未试查入口，可展开到 8 个。跳过主动关注、已暂停、同名及已有试查记录的入口。没有核过样例的只显示招聘板标识和平台。暂停探索或已达接入上限时隐藏预览。查看预览不会访问招聘接口、预留名额、创建岗位或更改投递记录。实际试查还需考虑配额、主动关注和到期复查。只有重新通过官方接口、招聘方身份和岗位规则校验的记录才计入工作台。

`forge.directory.release_pairs` 在打包时统一检查移除名单和已有平台标识。上游目录中被过滤的条目不能借样例重新加入。维护者更新时同时核对 `EXAMPLES`、`REVIEWED` 和本页，停用或已失效的样例应移除。运行时仅使用固定平台模板和职位编号构造样例链接，不读取外部链接配置。

## 手动扩展

完整项目内的 `Explore.cmd` 对应 `python -m forge --explore --open-page`。每次尝试最多 8 个入口，每本机日另有 24 个手动名额。与自动发现共用 40 个已接入来源上限、候选去重、暂停开关、请求上限和复查周期。已接入和暂停的公司不会经此入口重复试查。遇到接口限流会停止本轮，并暂停当日后续手动扩展。

手动扩展复用同一响应写入新板及其基线岗位，每个板单独提交。写入失败时整板回滚，保留已完成的其他板。运行中断会保留试查占位。手动扩展不改全量检查时间，不取消定时补查。`directory_checks.note` 的 `more:` 前缀标明手动试查，后面保留原有原因码。页面按最近一次扩展的本地日期汇总，同一天的多次手动扩展一起展示。计数是初筛时的记录，当前列表可能因审核条件、暂停或投递进度而更短。

## 每日处理顺序

Greenhouse 上，同一公开公司名两端的普通空格不表示不同公司。拒绝含控制字符、多个公司名或不公开的入口。对同一校园招聘名称的官网版与未公开分发版按重复来源处理，不把两个岗位编号自动认作两份机会。只列经验拓展、研究生方向或需要多年开发经验的招聘板不会仅因此入选。

1. 先读取本机 Watch.txt。按平台和招聘板标识去重，保留 URL 中的大小写。已验证的主动关注不占新入口名额。暂停过的自选来源不会被自动恢复。
2. 每日试查总额 5 个，自动探索最多占 3 个。校园招聘、实习与软件研发入口优先。余下顺序按平台与标识的摘要固定排列，降低按字母顺序和平台集中试查的影响。已接入的自动来源上限为 40 个。
3. 每试查一个入口，先写入当天的预留记录。只向现有三类官方 API 发出 GET 请求，重试和翻页合计每个候选最多 4 次请求。遇到 HTTP 429 停止该轮探索。中断、读取失败、完整列表无匹配岗位的最短等待期分别为 1、14、45 个本地日。有复查到期时，优先分配一个名额给最早到期的候选，其余名额先用于新候选。没有新入口时可继续复查。自选来源的优先级和每日总预算不变。
4. Greenhouse 需要一致的公司名称。Lever 和 Ashby 的地址必须和平台、原始招聘板及职位编号吻合，页面展示未经猜测的招聘板标识。不同平台的同一公司仍可能重复。请对照官网确认。
5. 只有返回完整且至少一个岗位通过美国软件实习或初级岗筛选、没有识别到硬性冲突的板才会接入。新接入的完整响应直接交给当天的批次，无需再次下载。首次接入时记录为存量。以后即使暂时没有符合条件的岗位，也保留既有状态和历史供核对。
6. 创建空文件 `Discovery.off` 暂停自动探索和接入的自动来源。手动刷新只更新已接入来源和自选来源。再次启动探索时移走该文件，重新构建即可恢复。只双击 HTML 时不进行网络发现。

接口返回格式完整的空列表时，单独标明“空列表，暂未接入”，按读取失败的等待期复查。此时没有可核实的公开职位。对已接入来源保留旧岗位，不据此判断消失或下架。若列表中有职位但没有符合初筛的岗位，记录为“无目标岗位”。在“同步详情”可以查看近期记录中属于所选日期的候选，完整的来源状态见“数据与备份”。

开发版自带有限目录，日常运行不连接 GitHub 也不抓取目录网页。维护者更新目录需重新核对原始仓库、许可、移除名单和筛选结果。更新随已验证的版本发布。

## 复现当前名单

把上述固定版本的两个数据文件放在本地 .local/directory-input/。在项目根目录运行下方 Python 检查。脚本只验证现有版本，避免把来源变更直接写进工作目录。

```python
import gzip
import hashlib
import json
from pathlib import Path
from forge import directory

folder = Path(".local/directory-input")
data = (folder / "companies.jsonl.gz").read_bytes()
assert hashlib.sha256(data).hexdigest() == "ff7f35475169bb18c6c8cf502d03f77fb66b05e8fea04a1036e6a7d2fdb607e0"
blocked = (folder / "blocklist.txt").read_text(encoding="utf-8").splitlines()
rows = list(map(json.loads, gzip.decompress(data).splitlines()))
base = directory.collect(rows, blocked)
pairs = directory.release_pairs(rows, blocked)
assert len(base) == 1036 and len(pairs) == 1043 and set(base) <= set(pairs)
assert pairs == list(directory.pool().values())
```

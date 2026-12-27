# SmartRecruiters 的美国岗位

在「全部平台」选择 SmartRecruiters 可以只看这类岗位。用完整项目中的 `EditSources.cmd` 可以向 `Watch.txt` 添加公开的公司根页或职位 URL。支持形如 `https://careers.smartrecruiters.com/Example` 和 `https://jobs.smartrecruiters.com/Example/12345678` 的链接，其中 Example 和数字仅为格式示例。粘贴前请移除个人参数。工具不会打开申请页。

## 如何理解这些机会

以下例子来自 2026 年 12 月 27 日的公开响应。当前是否在招以招聘方页面为准。

| 公开职位 | 读到的条件 | 如何处理 |
| --- | --- | --- |
| [Bosch Group · Agentic AI 平台实习](https://jobs.smartrecruiters.com/BoschGroup/744000168532854) | 标题写实习，合同字段为 `permanent`。资格段提及本科或硕士在读、Python 与项目经历。 | 列为实习并提示核实合同和期限。不据此推断有转正承诺。 |
| [Cahoot · Web 开发实习](https://jobs.smartrecruiters.com/Cahoot/744000106160845) | 平台发布日期较早，详情仍为公开状态。 | 区分新收录和新发布。先向公司确认招聘季度。 |
| [Western Digital · 软件实习](https://jobs.smartrecruiters.com/WesternDigital/744000160975819) 和 [软件工程师](https://jobs.smartrecruiters.com/WesternDigital/744000160973301) | 两个不同的职位编号都写明会同时考虑当前和未来的需求，即时空缺没有保证。 | 两个入口分别保留。勾选显示受限岗位可核对人才储备原文和不同的薪资周期。 |
| [Bosch Group · 基础模型实习](https://jobs.smartrecruiters.com/BoschGroup/744000154759734) | 资格段把带论文条件的硕士方向和博士方向并列。 | 在研究生方向查看完整引文。 |

### 12 月 27 日补充核对

| 公开职位 | 值得核实的条件 |
| --- | --- |
| [Wellmark · AI 平台](https://jobs.smartrecruiters.com/WellmarkInc/744000159260670) 和 [应用开发](https://jobs.smartrecruiters.com/WellmarkInc/744000149684819) | 前者明确涉及 API 和 AI 平台服务，后者提供全栈方向。两份岗位都在担保限制里列出 F1-OPT 与 F1-CPT。应用开发岗位的开始年份中间有空格，保留原文待核。 |
| [AbbVie · 本科数据和软件实习](https://jobs.smartrecruiters.com/AbbVie/3743990017553036) | 明示毕业区间为 2027 年 12 月至 2028 年 6 月，还要求实习后返校。后端与全栈是可能的方向。 |
| [AbbVie · 应用系统](https://jobs.smartrecruiters.com/AbbVie/3743990017349656) 和 [制造业务技术](https://jobs.smartrecruiters.com/AbbVie/3743990017525706) | 发布字段写初级。正文分别要求本科加 4 年或硕士加 2 年经验，两条都默认隐藏。 |
| [LinkedIn · 安全工程实习](https://jobs.smartrecruiters.com/linkedin3/744000166069249) | 包含 Python 或 Go 自动化开发职责，课程与项目可作为编程经验。招聘板写 Sunnyvale，正文写 Mountain View，保留两处地点待查。 |

LinkedIn 在此处代表雇主自己的招聘板。数据从 SmartRecruiters 读取。没有访问 LinkedIn 平台的求职搜索、私信或用户账户。
## 接入与完整性

- 依据 [Posting API 官方接口](https://developers.smartrecruiters.com/docs/endpoints) 读取公司公开列表与职位详情。公司标识只用来重建指定域名的请求。详情链接用经核实的编号重建。忽略列表中任意指向站外的链接、联系人及申请参数。
- 只请求 `country=us` 的列表。每页请求 100 条，核对页偏移、总数、编号、UUID、公司和国家，最多 20 页。同一批次出现重复编号、缺页、跨页总数变化、空表或无法验证的关键字段时，保留上一次数据。分批读取仍有可能遇到等量替换，接口不保证整个批次是同一瞬间的快照。
- 列表完整后，按软件相关标题、实习和初级字段选择最多 25 条详情。超过上限时整板保留上一次结果。这样会漏掉标题不直观、只有正文才写初级或开发职责的机会。未精读的编号仅用于区分改名和消失，不能单靠列表形成推荐。
- 详情必须处于公开有效状态，且与列表的职位编号、UUID、公司、标题、地点、发布时间和招聘类型一致。正文采用工作内容、资格和额外说明。薪资按明确美元字段和单位展示，不将时薪换成年薪。
- 每个进程对这个平台的公开请求至少间隔 0.8 秒。参考 [平台限流说明](https://developers.smartrecruiters.com/docs/rate-limiting)，遇到 429 时停止该板当前请求，不立即重试。自选公司继续受本地新增试查额度约束。自动候选目录仍为 Greenhouse、Lever 和 Ashby。

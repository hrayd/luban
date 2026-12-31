# Luban 对 Pi 的覆盖与扩展清单

Luban 以 Pi 为基础。**相同需求优先保留 Pi 默认行为，其次用公开配置、工具定义或扩展接口补足。只有前两种方式无法满足明确需求时才替换。** 每个例外都应能说明去掉它会发生什么，以及何时可以撤掉。

## 范围与维护

本清单记录当前实现。基线为 [package.json](../package.json) 锁定的 `@earendil-works/pi-coding-agent` 和 `@earendil-works/pi-ai` 1.12.0，比较对象为 SDK 在干净配置下的行为。仓库未维护 Pi 源码补丁。差异发生在 Host 集成、输入输出和打包层。独立终端的快捷键、主题等不逐项比较。包括当前已实现、待人工验收的修改。历史结果和执行进度见[任务板](../.ai/current-task.md#pi-defaults)。

- 影响原生默认值、能力范围、加载路径、请求或会话语义的改动，与实现一起更新本表。新项沿用分组并分配稳定编号。相同配置只维护一处，其他设计文档引用编号。
- 每项写明原生行为、实际差异、用户需求或可复现问题、代价、代码位置、验证入口和撤销条件。理由不明确的标为待复核，禁止把现有行为本身当成理由。拟议方案放研究文档，实际采用后再改此表。
- 撤销时移到末尾的恢复记录，保留编号和回归检查。升级 Pi 时先更新基线，对照上游实现逐项检查是否已可删除，特别检查内部依赖、权限、历史和实际序列化参数。验收结果只写任务板。
- 下表中“保留”表示当前有具体必要性，“复核”表示目的成立但实现仍可能过宽，“临时”表示有明确退出条件。“检查”列给出回归入口，不代表已通过所有平台和真实端点验收。测试文件均在 [tests](../tests/) 中。

## 1. 运行与连接

原生对照入口为 Pi 的 `core/sdk.js`、`core/settings-defaults.js`、`core/model-resolver.js`、`core/agent-session.js` 和 pi-ai 的 `models.js`、`api/openai-responses*.js`。Luban 入口为 [桌面启动](../apps/desktop/main.cts)、[Host](../apps/host/main.ts)、[网络](../apps/host/network.ts)、[连接](../apps/host/connection.ts)、[发现](../apps/host/discovery.ts)、[运行](../apps/host/work.ts)。

| 编号与入口 | Pi → Luban | 理由、代价与复核条件 | 检查 |
| --- | --- | --- | --- |
| M01 桌面、运行 | SDK 可读取用户及项目设置 → 私有目录、内存 SettingsManager、环境变量白名单、PI_OFFLINE、关闭模型启动刷新 | 保留。桌面启动不依赖个人 Pi 安装，不执行工作区配置，不因启动请求外网。失去个人配置继承。若 SDK 提供等效隔离启动再合并 | 隔离账户、启动与打包，app.spec |
| M02 运行、[凭据](../apps/desktop/vault.ts) | Pi 默认凭据及 models.json → 每次运行独立 ModelRuntime、内存凭据、modelsPath 为 null，连接由系统保护或仅本次保存 | 保留。并行同服务多密钥不能串用，换址不能继承授权。放弃自动凭据发现，等效隔离可用时复核 | link、p3、upgrade |
| M03 连接、发现 | SDK 可恢复或自动挑选模型 → 显式连接，内置目录过滤非 HTTPS、模板地址及四类需特殊认证的 Provider，按远端清单过滤非文本任务。自定义非回环 HTTP 需逐连接授权，手填 HTTPS 模型可离线保存 | 保留。内网兼容有明文传输风险。确保用户能用当前 API Key 明确选择目标，不静默换服务。会漏掉部分可用模型，扩展认证或模型类型时重审 | discovery、link、p3、trust |
| M04 连接、发现 | Pi 目录中的图片能力、窗口和输出上限 → 连接保存的远端元数据可覆盖对应字段 | 复核。服务可能限定账号能力，但旧值也可能遮蔽新目录。对同源模型比较实际差异，缺少可靠证据时应优先目录 | discovery、link，检查刷新和同名模型 |
| M05 连接 | 无目录定义的动态或自定义模型 → 合成最小定义，缺省窗口 128000、输出 8192、无已知定价，不声明推理能力。自定义未明确禁用图片时允许尝试，动态模型须有视觉声明 | 复核。为未收录服务建立 SDK 所需定义，避免同名误继承。数值是假设，图片可能被拒绝。获得可信能力声明后替换相应假设 | link、coding-policy、p3，检查未知用量 |
| M06 连接 | 自定义 Responses 默认省略 strict → 仅规范化后的官方 https://api.openai.com/v1 声明支持该字段，由 Pi 发出 strict=false | 保留。实测省略时模型给可选参数填占位值，导致 CSV 查询失败。设置影响该连接全部工具。Pi 原生能识别此目标后撤掉 | coding-policy，真实对照见[任务板 R2](../.ai/current-task.md#model-options) |
| M07 运行 | SDK 默认允许重试，Agent 默认上限 3 次 → 禁用 Agent 重试，provider.maxRetries=0 | 保留。提交回执丢失或执行到一半时避免重复费用和副作用。短暂故障需手动重发。只有可证明幂等且符合产品重发规则时再放宽 | p3、coding-policy、app.spec 丢失回执 |
| M08 Host、网络 | 默认请求路径 → 采用环境或系统代理首选路径，回环直连，禁止重定向和静默换路。仅显式 HTTP 放行、证书探测与指纹固定请求限定同源。自定义 HTTPS 可逐连接固定叶证书 SHA-256，保留地址与有效期检查 | 保留。满足内网自签名、办公代理和密钥目标绑定。固定证书需独立握手，换证后重新确认。依赖跳转的地址需改用最终端点。SDK 提供等价策略时移除封装 | network、trust、p3、app.spec 自定义连接 |
| M09 连接、运行、[模型按钮](../apps/web/Selectors.tsx) | Pi 续作可能优先恢复历史档位 → 用户选择按连接内模型保存，每轮开始取快照，重置后续作按当前模型的 Pi 默认值重新映射 | 保留。避免旧会话覆盖新设置，代价是不会逐会话记忆等级。若 Pi 可直接表示相同优先级再撤掉。显式 off 必须保留 | link、coding-policy、app.spec，重启、切换、重置、CLI |
| M10 连接 | SDK 未在包根导出默认档常量 → 经包入口定位内部 core/defaults.js，调用公开 clampThinkingLevel | 临时。界面与续作需在发送前知道默认值，避免复制 medium。内部路径变化会影响启动。上游公开默认值接口时优先移除 | 每次升级验证包内 Host 导入、新会话实际请求和重置后续作 |

## 2. 提示、资源与工具

对照 Pi 的 `core/resource-loader.js`、`core/system-prompt.js`、`core/settings-manager.js`、`core/tools/`。入口为 [运行](../apps/host/work.ts)、[技能](../apps/host/skills.ts)、[项目约定](../apps/host/project-context.ts)、[工具](../apps/host/tools.ts)、[办公工具](../apps/host/office/index.ts)、[随包资源](../scripts/resources.mjs)。

| 编号与入口 | Pi → Luban | 理由、代价与复核条件 | 检查 |
| --- | --- | --- | --- |
| P01 [主提示](../apps/host/system-prompt.ts) | 默认编程身份、工具摘要、规则、Pi 文档段 → Luban 自定义主提示。工具声明、项目上下文、技能展开及配置更新仍交由 Pi 组装 | [复核](research/Pi-系统提示替换复评.md)。保留办公格式、原件与授权规则，代价是缺少默认编程指导。若 Pi 公开接口能独立调整身份与办公边界，再缩小替换范围 | system-prompt、coding-office、coding-quality |
| P02 [运行](../apps/host/work.ts) | 通用提示 → 按实际工具、Plan、项目约定与目标生成本轮规则，Plan 按需探索、澄清后整份修订，按可用工具选择提交方式，目标原文保留用户角色，要求复用有效验证，已展开技能不能扩大权限 | 保留。避免只读或无工具时仍要求写入。需与工具名称同步，实际授权由工具层执行。原生支持等效权限提示时去重 | system-prompt、project-trust、office-skills |
| P03 运行、技能 | 默认发现全局和项目资源 → 自定义 ResourceLoader，仅 Goal 执行或目标上下文恢复、清理时提供内存扩展，按步骤读取当前绑定以应对运行内压缩，外部扩展、提示模板、主题列表为空，不自动加载外部系统提示 | 保留。避免执行未信任扩展或携带无关指令。第三方扩展、个人快捷模板不可直接沿用。出现可控的分项授权后复核 | work、office-skills，检查外部资源未注入 |
| P04 技能、工具 | 默认技能发现 → loadSkills 关闭默认扫描，仅加载四项内置技能和应用技能目录。按技能开放工作区外必要资源读取 | 保留。让办公技能可复现并限制越界读取。未自动使用项目技能。可信范围可由 SDK 表达时减少封装 | office-skills、tools |
| P05 项目约定、运行 | Pi 可沿祖先及全局目录发现规则 → 仅信任项目根 AGENTS.md，检查路径、链接、编码和 32 KiB 上限，关闭工具和手动压缩不新加载 | 保留。用户只授权当前项目。会错过父目录约定，且历史中已发送内容仍存在。原生支持相同发现边界时替换 | coding、project-trust，重开及规则变化 |
| T01 工具、运行 | Pi 默认 read/bash/edit/write → 加入原生 ls/find/grep，Windows 选 PowerShell，按权限筛选实际清单 | 保留。只读检索无需 Shell，Plan 禁写且禁命令。增加工具声明成本。Pi 默认覆盖相同场景后去重 | tools、coding-policy、app.spec |
| T02 工具、随包资源 | 默认系统环境与工具查找 → 非 Windows 指定 /bin/bash，关闭会话环境暴露，随包固定 rg/fd 并检查可执行性 | 保留。干净账号也要可用并减少环境泄露。固定 Shell 有兼容代价。平台范围或上游分发变化时复核 | tools、整包二进制探针 |
| T03 工具 | 核对工作目录、文件路径与链接，写入前复检目标 | 保留。防止文件工具越界或在 Git 检查期间换目标。增加文件系统访问，Pi 提供等效保护后移除。Shell 无沙箱 | tools、work、project-trust |
| T04 办公工具 | 原生工具之外增加 office_read / office_write、独立 worker、输入输出限制、另存和防覆盖 | 保留。二进制办公材料需结构化处理和原件保护。增加依赖与工具参数。出现等效原生工具时按文件回读标准替换 | office、office-skills、coding-office |
| T06 [目标](../apps/host/goal.ts)、[运行](../apps/host/work.ts) | Pi 无内置目标检查 → 仅有工具的 Goal 执行增加 finish_goal（仅状态与答复）、完成规则与结束前检查。沿用 SDK 终止批次和续作。按 Pi 成功结果检查 Office 输出可用性与写后 office_read 回读，普通文件由执行模型核验 | 保留。避免遗漏工作和固定审核请求，需维护工具结果、预算及队列顺序。上游提供等效目标与证据检查时移除 | goal-pi、goal、system-prompt |
| T07 [规划](../apps/host/intent.ts)、[运行](../apps/host/work.ts) | Pi 无内置计划提交。Plan 在只读工具之外注册 submit_plan，单独提交 Markdown 并用 terminate 结束规划，连续三次无效提交停止，禁用工具时沿用末行标记 | 保留。避免依赖正文格式，需维护批次、历史兼容与确认边界。Pi 提供等效非阻塞计划提交后移除 | goal-pi、goal、system-prompt、app.spec |
| T05 [实验策略](../apps/host/coding-policy.ts) | 历史 A–D 组可指定推理或追加工具指引。[提示对照](../tests/coding-quality.mjs)沿用 Pi 推理默认值，仅测试进程可切旧提示或追加可用文本工具的原生指导 | 临时。将推理与提示效果分开验证。需维护旧提示夹具，停止对照时移除，正式客户端无实验开关 | coding-policy、system-prompt、coding-quality、server 参数白名单 |

## 3. 会话、呈现与交付

| 编号与入口 | Pi → Luban | 理由、代价与复核条件 | 检查 |
| --- | --- | --- | --- |
| S01 [运行](../apps/host/work.ts)、[目录](../apps/host/folders.ts) | Pi 会话文件 → 私有 SessionManager 目录，custom 条目记录目标版本、计划确认、终止结果引用及附件所属消息、正文长度和文档名，另存工作区和历史索引，按会话 ID 记录运行状态，重开检查绑定 | 保留。多端共享同一会话的运行状态，防止重复启动。不同会话可在同一目录并行，同文件修改可能冲突。承担索引恢复成本。每次含附件的输入增加一条记录，区分手写正文和导入材料。Pi 原生区分这些内容时移除附件记录。上游支持相同绑定及会话互斥再合并 | work、p3、app、upgrade |
| S02 [服务](../apps/host/server.ts)、[运行](../apps/host/work.ts)、[CLI](../apps/host/cli.ts) | SDK 调用 → Host 统一提交、计划原文绑定、回执及停止，按运行标识验证 steer / followUp，通过 Pi 原生队列展示待处理补充，停止时清队列并在 Host 内存保留未消费文字供手动恢复 | 保留。避免断线重发及把迟到输入交给另一轮。恢复内容仅保留到下次发送、删除会话或 Host 退出。独立终端命令未全量映射。原生有等效跨端生命周期再复核 | host、p3、app.spec |
| S03 [Git 检查](../apps/host/git-status.ts)、[核对](../apps/host/run-review.ts) | 工具结果增加退出码和截断信息，沿用 Pi custom 条目保存运行核对和有过程的任务用时，纯计时条目不附 Git 快照 | 保留。区分原有修改和本次动作，避免把无关修改归给模型。额外 Git 检查可能不完整，计时增加会话条目。上游支持同等归因和计时后去重 | coding、work、app.spec |
| S04 [运行](../apps/host/work.ts)、[界面](../apps/web/main.tsx) | Pi 消息投影为正文、附件卡和工具结果。原样展示 Pi 图片提示，仅明确绑定且仍可用的文档转为卡片，CLI 保留文档名。已绑定的 submit_plan 和 finish_goal 仅展示一次计划或最终答复，隐藏计划标记和续作提醒，隐藏思考块。图形界面正常完成后每轮折叠 commentary、toolUse 随附文字及工具详情。过程与文件入口独立开合。只按成功的 Pi write、edit 记录归并路径。弹窗按文件或单次操作展示当时的写入参数或差异，不推断命令改动及净变更。保留最终正文、办公成果与异常提醒，Git 路径核对留在 CLI。缺失用量或价格时隐藏不可靠统计 | 保留。减少过程占屏并避免虚假零费用。图片和成功写入的正文随会话视图传输，随工具返回的正文和单次失败需展开查看，签名格式、stopReason、write.content 与 edit 的 diff 行格式需随 Pi 核对，旧记录用时为估算。上游提供同等分组和显示能力时复核 | work、outcome、app.spec（coding review、round two） |
| S05 [标题](../apps/host/session-title.ts)、[运行](../apps/host/work.ts)、[呈现](../apps/web/SessionTitle.tsx) | Pi 支持命名和首消息回退，缺少自动概括。新会话通过 Pi completeSimple 独立请求当前模型一次，使用最低可用推理档，只送首条正文，成功后保存到历史索引并逐字展示 | 保留。长输入截取难辨识主题。增加一次模型用量及并发请求，独立于会话用量，失败沿用截取，手动改名优先。Pi 提供等效异步命名和手动保护时移除 | session-title、app.spec |

## 4. 已恢复和继续沿用

- **T03 部分恢复**　标准模式沿用 Pi 直接执行。撤销命令及敏感写入审批，避免规则误判和反复打断。删除、安装、发布等可直接生效。仅在有明确需求时重新设计。回归见 tools、coding、work 及 app.spec 双端执行。

- **M00 已恢复**　原先所有正常请求显式固定 off，现已撤销。新会话未选择时由 SDK 取默认。续作见 M09。当前 Pi 默认请求 medium，缺档时由 Pi 映射，可能升到 high。未知能力的自定义连接不会因同名自动继承目录模型档位。
- **继续沿用**　Agent 循环、会话消息格式、工具调用和校验、模型协议转换、自动压缩及其阈值、手动压缩算法、队列逐条处理、传输选择、图片自动缩放与推理预算仍由 Pi 负责。调整这些行为前先证明默认值导致的具体问题。

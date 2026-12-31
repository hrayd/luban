<p align="center">
  <img src="apps/web/public/icons/app.png" width="96" height="96" alt="Luban 榫卯图标">
</p>

<h1 align="center">Luban</h1>

<p align="center">
  <strong>A lightweight desktop AI agent built on Pi.</strong>
</p>

<p align="center">基于 Pi 构建的轻量级桌面 AI Agent，适用于编程与日常办公。</p>

<p align="center">
  <a href="https://github.com/hrayd/luban/releases">下载安装</a> ·
  <a href="https://github.com/hrayd/luban/issues">问题反馈</a>
</p>

![Luban 工作台示例：按图书类别汇总书展销售数据，生成 Excel 报表](docs/assets/workbench.png)

## 为什么做 Luban

我们喜欢 [Pi](https://github.com/earendil-works/pi) 的简单、灵活与强大，也希望更多人能够轻松使用它。

因此，我们构建了 Luban。

Luban 保留 Pi 的核心能力，提供开箱即用的桌面体验，并将 Agent 的使用场景从编程拓展到日常办公。

我们相信，好的工具应该让人专注于工作本身。为此，我们尽量减少不必要的功能、配置和抽象，谨慎地对待每一项新增能力。

**保持简单，保持克制。**

## 设计理念

- **轻量** — 一个安装包，配置好模型即可开始工作，无需额外部署服务或安装运行环境。
- **本地优先** — 直接使用已有的文件夹和项目，工作成果、会话与配置保存在本机。
- **自由选择** — 使用自己的 API Key，自由选择模型服务商，无需注册 Luban 账号。
- **安静可控** — 减少不必要的打扰，按需查看执行细节，随时调整方向或停止任务。
- **尊重上游** — 优先复用 Pi 的原生能力，通过公开接口扩展，保持架构简单。

## 一个工作台，多种用途

### 编程

阅读和理解代码，检索项目，修改文件，执行命令，运行测试，检查修改差异。

### 办公

阅读 PDF 和 Word 文档，分析 Excel 和 CSV 数据，整理资料，生成报告，处理日常办公文件。

### 更多可能

通过 Skills 扩展能力，让 Luban 适应自己的工作习惯和业务场景。

## 一个核心，三个入口

Luban 提供桌面、浏览器和命令行三种使用方式，共享同一个本机服务、工作区和会话。

| 入口 | 使用场景 |
| --- | --- |
| **Desktop** | 开箱即用的桌面工作台 |
| **Web** | 在浏览器中使用完整的工作台 |
| **CLI** | 在终端中提交任务、查看进度 |

你可以在不同入口之间切换，继续同一项工作。

## 下载安装

| 平台 | 架构 | 下载 |
| --- | --- | --- |
| Windows | x64 | [安装包](https://github.com/hrayd/luban/releases/download/v0.1.0-rc.1/Luban.Setup.0.1.0.exe) |
| macOS | Apple Silicon | [安装包](https://github.com/hrayd/luban/releases/download/v0.1.0-rc.1/Luban-0.1.0-arm64.dmg) |

[查看所有版本 →](https://github.com/hrayd/luban/releases)

> 当前为预发布版本。Windows 安装包尚未签名，macOS 安装包采用临时签名，未经 Apple 公证。首次安装或打开时可能出现系统安全提示。

## 快速开始

1. 下载并安装 Luban。
2. 打开「设置 → 模型」，配置模型服务和 API Key。
3. 新建会话，直接开始或选择已有的工作目录。
4. 告诉 Luban 你想完成什么。

## 隐私与安全

Luban 在本机运行。使用在线模型时，任务所需的内容会发送至你选择的模型服务商，相关费用由服务商收取。

Luban 可以直接读写文件和执行系统命令。标准模式下，删除文件、修改配置和联网命令可直接执行。当前没有命令沙箱，请在可信的工作环境中使用，并备份重要文件。

## 开发

```bash
git clone https://github.com/hrayd/luban.git
cd luban
pnpm install
pnpm dev:web
```

- [总体架构](docs/总体架构.md)
- [Pi 差异清单](docs/Pi-差异清单.md)
- [模型接入](docs/模型接入.md)
- [办公文件与技能](docs/办公文件与技能.md)
- [工作区权限与隔离](docs/工作区权限与隔离.md)
- [构建指南（Windows / macOS）](docs/0.1.0/build.md)

## 致谢

Luban 构建于 [Pi](https://github.com/earendil-works/pi) 之上。

感谢 Pi 的作者、贡献者以及开源社区。

## License

[MIT](LICENSE) © 2026 hrayd

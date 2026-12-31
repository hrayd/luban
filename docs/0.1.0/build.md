# Luban 构建指南（Windows / macOS）

生成团队分发的安装包：Windows 为 NSIS 每用户安装包，macOS 为 Apple Silicon DMG。不需要签名证书（macOS 本地临时签名、不公证），不上传制品。仅支持 `win32-x64` 和 `darwin-arm64`。

## 构建

要求 Node.js 24.x，首次构建需访问 npm 仓库和 GitHub Releases。在仓库根目录执行：

```bash
npm install --global pnpm@10.33.4
pnpm install --frozen-lockfile
pnpm run typecheck
```

Windows：

```bash
pnpm run dist --win nsis --x64 --publish never
```

macOS：

```bash
pnpm run dist --mac dmg --arm64 --publish never
```

`dist` 包含编译、Web 构建、下载并校验随包资源（ripgrep、fd，按 SHA-256 核验）、安装 Electron 和生成安装程序。不要复用其他系统上的 `node_modules`、`.luban` 或 `release`。

## 结果

安装包在 `release` 根目录，文件名以构建日志的 `file=` 为准：

- Windows：`Luban Setup 0.1.0.exe`
- macOS：`Luban-0.1.0-arm64.dmg`

计算 SHA-256：

```bash
shasum -a 256 release/*.exe release/*.dmg
```

记录系统版本、提交号、Node / pnpm 版本、安装包文件名、字节数和 SHA-256。安装与升级见[下载与安装说明](download.md)。

## 常见问题

- **`Invalid archive` 或 GitHub 下载超时**：检查网络或代理后重跑构建；归档与内置 SHA-256 不符时脚本会自动移除。
- **锁文件不匹配或缺原生依赖**：用同一版本源码和锁文件，在全新目录重新安装依赖。
- **macOS 提示无法验证发布者**：未公证，属预期情况，处理方式见[下载与安装说明](download.md)。

仍失败时提供出错步骤、首条错误与最后约 30 行日志，并先移除凭据和私人路径。
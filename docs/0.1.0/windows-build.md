# 在 Windows x64 构建 Luban 0.1.0

目标是生成一个供团队使用的 **NSIS 每用户安装包**。只在构建电脑上准备下面的工具。安装使用 Luban 的同事只需要最后生成的安装程序和可信的校验值。此流程不需要申请证书，不会自动上传制品。

## 1. 准备源码和工具

- 在 Windows x64 上使用普通 PowerShell 窗口。准备 [Node.js](https://nodejs.org/zh-cn/download) **24.x 的 Windows x64 版本**（项目本机基线为 24.19.0，包含 npm）。安装后重新打开 PowerShell。
- 已拉取仓库时，进入含有 `package.json` 和 `pnpm-lock.yaml` 的 Luban 根目录。使用源码 ZIP 时先完整解压到一个新的可写目录，再进入含这两个文件的目录。建议使用较短的路径，例如 `C:\src\luban`。不要复制其他系统上的 `node_modules`、`dist`、`.luban` 或 `release`。
- 首次构建需要访问 npm 仓库、GitHub Releases 和下载重定向地址。请勿使用 WSL 运行构建，资源脚本按 Node 的实际运行平台下载并执行工具。无需配置模型密钥、创建 `.env` 或启动 Luban。
- 在资源管理器中打开源码根目录，在地址栏输入 `powershell` 并回车。后续代码块在同一个窗口执行。这里使用 `.cmd` 入口，无需调整 PowerShell 执行策略。

检查平台和命令。第二行应显示 `win32-x64`，最后一行应显示 `luban 0.1.0 pnpm@10.33.4`。

```powershell
node.exe --version
node.exe -p "process.platform + '-' + process.arch"
npm.cmd --version
Get-Command curl.exe, tar.exe -ErrorAction Stop
node.exe -p "const p = require('./package.json'); [p.name, p.version, p.packageManager].join(' ')"
```

如果尚未安装项目指定版本的 pnpm，执行一次下面的命令。若已安装，可直接检查版本。

```powershell
npm.cmd install --global pnpm@10.33.4
pnpm.cmd --version
```

## 2. 安装依赖并打包

确认上一步输出 `10.33.4`。在源码根目录复制执行整个代码块。任一步报错时先解决该错误，避免把旧文件当作新包。

```powershell
& {
    $ErrorActionPreference = 'Stop'
    if ((node.exe -p "process.platform + '-' + process.arch") -ne 'win32-x64') {
        throw 'Expected win32-x64'
    }
    if (-not (Test-Path -LiteralPath '.\pnpm-lock.yaml')) { throw 'Check project root' }
    pnpm.cmd install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
    pnpm.cmd run typecheck
    if ($LASTEXITCODE -ne 0) { throw 'Type check failed' }
    pnpm.cmd run dist --win nsis --x64 --publish never
    if ($LASTEXITCODE -ne 0) { throw 'Packaging failed' }
}
```

`dist` 已包含编译、构建 Web、准备资源、安装 Electron 和生成安装程序。构建日志应显示 ripgrep 15.1.0、fd 10.3.0、Windows x64 打包信息和 NSIS 输出路径。首次下载可能需要等待。

## 3. 确认结果

最终安装包在 **`release` 根目录**，默认文件名预计为 `Luban Setup 0.1.0.exe`，以本次成功构建日志的 `file=` 路径为准。`release\win-unpacked\Luban.exe` 是解包后的应用入口，不能单独发给同事。`.blockmap` 也无需发送。

```powershell
Get-ChildItem -LiteralPath .\release -Filter '*.exe' -File |
    Format-Table Name, Length, LastWriteTime
Get-FileHash -Path '.\release\*.exe' -Algorithm SHA256 |
    Format-List Path, Hash
```

如果有多个文件，按日志和生成时间核对本次安装包。保留系统版本、源码提交号（Git 仓库执行 `git rev-parse HEAD`，源码包用压缩包文件名）、Node 与 pnpm 版本、安装包名称、字节数和 SHA-256，供任务板 C07 核验。

可先在普通账号上双击安装，从开始菜单打开 Luban，确认工作台、托盘和浏览器入口，再从托盘退出。安装包未签名，系统可能提示未知发布者或阻止安装。若来源、校验值或系统策略有问题，请暂停并联系团队负责人，保留系统安全设置。安装与升级详见[下载与安装说明](download.md)。

## 4. 常见问题

| 现象 | 处理 |
| --- | --- |
| 找不到 `node.exe`、`npm.cmd` 或 `pnpm.cmd` | 重新打开 PowerShell 并切回项目根目录，使用 `Get-Command node.exe, npm.cmd, pnpm.cmd` 检查路径。若全局安装受限，可用 `npm.cmd exec --yes --package=pnpm@10.33.4 -- pnpm --version`，并将构建代码块每条命令开头的 `pnpm.cmd` 替换为 `npm.cmd exec --yes --package=pnpm@10.33.4 -- pnpm` |
| 输出 `linux-x64` 或不支持的构建平台 | 使用 Windows PowerShell 和 Windows x64 版 Node，回到全新源码目录重新安装依赖 |
| `curl`、`tar` 找不到，或 GitHub 下载超时 | 确认 `curl.exe`、`tar.exe` 在 PATH 中。按错误里的下载地址核对网络或公司代理。修复后重跑第 2 节 |
| `Invalid archive` | 工具压缩包与内置 SHA-256 不符，脚本会移除不匹配的归档。检查下载是否被替换，再重新构建，保留校验 |
| 锁文件不匹配或缺少 Windows 原生依赖 | 确认使用同一版本源码和锁文件，在全新解压目录执行第 2 节。不要跳过可选依赖或使用其他平台的依赖目录 |
| 文件占用或拒绝访问 | 从托盘退出正在使用构建目录的 Luban，关闭占用输出目录的程序，确认源码目录可写。若提示无权创建符号链接，记录具体报错和路径交给团队排查 |

仍失败时，提供出错的步骤、首条错误与最后约 30 行日志。请先移除账号、私人路径、服务凭据和代理认证信息。

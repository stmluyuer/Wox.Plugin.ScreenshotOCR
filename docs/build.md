# 从源码打包 · Build from source

[中文首页](../README.md) · [English](../README.en.md) · [安装现成包](guide.md#start) · [Install a package](guide.en.md#start)

本文对应 **1.1.0**，运行需要 Wox 2.5.2+ 和 Node.js。打包不会安装或发布插件。  
This page covers the **1.1.0 build**. Running it requires Wox 2.5.2+ and Node.js. Packaging neither installs nor publishes it.

## 开发环境 / Toolchain

只在**构建机**上需要以下工具。用现成 `.wox` 不需要安装 .NET、Visual Studio 或 pnpm。  
These are **build** dependencies, not requirements for users of the packaged plugin.

- Windows x64, Node.js, pnpm 10.18.1 ([package.json](../package.json))
- .NET 10 SDK, Visual Studio 2022 or later with **Desktop development with C++**, Windows SDK and the x64 VC++ redistributable files

## 构建 / Package

在本版本源码根目录执行。打包会重新生成 `dist/`；格式化是单独的步骤。  
Run from the source root. Packaging regenerates `dist/`. Formatting is a separate step.

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm run package
```

- `pnpm run package` 默认构建 Native AOT 助手，在仓库根目录生成 **`wox.plugin.screenshotocr.wox`**。文件名固定，版本看包内 `plugin.json`。调试符号另存于 `tools/WindowsOcr/bin/symbols/`。
- The default package task builds the Native AOT helper and writes **`wox.plugin.screenshotocr.wox`** at the repository root. The filename is fixed; check the bundled `plugin.json` for the version. Debug symbols stay outside the archive. Double-click the package to open the Wox installer.

## 对照构建 / Managed comparison

默认版本通过 Native AOT 发布 Windows 助手。仅在比较编译模式时，用单独的 PowerShell 会话执行以下命令。  
The default build uses Native AOT. To compare it with the managed helper, run the following in a separate PowerShell session:

```powershell
$env:OCR_PUBLISH_MODE = 'Managed'
pnpm run package
```

对照版使用 `tmp/managed-dist/`，生成 `tmp/wox.plugin.screenshotocr-1.1.0-managed.wox`，不替换默认产物。  
The comparison build uses `tmp/managed-dist/` and writes `tmp/wox.plugin.screenshotocr-1.1.0-managed.wox`. It doesn't replace the default artifacts.

## 维护 / Maintenance

- [打包脚本 / Packaging](../scripts/package.mjs) · [构建与运行库 / Build and redistributables](../scripts/build.mjs) · [组件说明 / Third-party components](../tools/WindowsOcr/ThirdParty.txt)
- 本项目由作者在 OpenAI Codex 协助下开发和测试。需求、审阅、验证与发布决策由作者负责。  
  Developed and tested with assistance from OpenAI Codex. The author owns product decisions, review, verification and releases.

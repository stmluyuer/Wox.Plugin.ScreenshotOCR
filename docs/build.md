# 从源码打包 · Build from source

[中文首页](../README.md) · [English](../README.en.md) · [安装现成包](guide.md#start) · [Install a package](guide.en.md#start)

## 开发环境 / Toolchain

只在**构建机**上需要以下工具。用现成 `.wox` 不需要安装 .NET、Visual Studio 或 pnpm。  
These are **build** dependencies, not requirements for users of the packaged plugin.

- Windows x64, Node.js, pnpm 10.18.1 ([package.json](../package.json))
- .NET 10 SDK, Visual Studio 2022 or later with **Desktop development with C++**, Windows SDK and the x64 VC++ redistributable files

## 构建 / Package

在本版本源码根目录执行。构建会运行格式化并重新生成 `dist/`，请留意工作区改动。  
Run from the source root. Packaging formats project files and regenerates `dist/`.

```powershell
pnpm install --frozen-lockfile
pnpm test
pnpm run package
```

- `pnpm run package` 包含构建，输出 `wox.plugin.screenshotocr-<版本号>.wox`，不会安装插件。版本取自项目清单。调试符号另存于 `tools/WindowsOcr/bin/symbols/`。
- The package task includes the build. It writes `wox.plugin.screenshotocr-<version>.wox` using the manifest version without installing it. Debug symbols stay outside the archive. Double-click the package to open the Wox installer.

## 对照构建 / Managed comparison

默认版本通过 Native AOT 发布 Windows 助手。仅在比较编译模式时，用单独的 PowerShell 会话执行以下命令。  
The default build uses Native AOT. To compare it with the managed helper, run the following in a separate PowerShell session:

```powershell
$env:OCR_PUBLISH_MODE = 'Managed'
pnpm run package
```

对照版使用 `tmp/managed-dist/` 和单独的 `-managed.wox` 包，不替换默认产物。  
The managed build uses `tmp/managed-dist/` and a separate `-managed.wox` archive. It does not replace the default artifacts.

## 维护 / Maintenance

- [打包脚本 / Packaging](../scripts/package.mjs) · [构建与运行库 / Build and redistributables](../scripts/build.mjs) · [组件说明 / Third-party components](../tools/WindowsOcr/ThirdParty.txt)
- 本项目由作者在 OpenAI Codex 协助下开发和测试。需求、审阅、验证与发布决策由作者负责。  
  Developed and tested with assistance from OpenAI Codex. The author owns product decisions, review, verification and releases.

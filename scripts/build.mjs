import { execFileSync } from "node:child_process"
import {
  copyFileSync, existsSync, readdirSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync
} from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)))
export const publishMode = process.env.OCR_PUBLISH_MODE || "Aot"
if (!["Aot", "Managed"].includes(publishMode)) throw new Error("OCR_PUBLISH_MODE must be Aot or Managed.")
const native = publishMode === "Aot"
// 对照构建独立存放，不能替换日常部署入口。
export const dist = native ? join(root, "dist") : join(root, "tmp", "managed-dist")
const json = path => JSON.parse(readFileSync(path, "utf8"))
export const { version } = json(join(root, "package.json"))
const manifest = json(join(root, "plugin.json"))
if (!/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(version) || version !== manifest.Version) {
  throw new Error("The release version in package.json and plugin.json must match.")
}
if (manifest.Id !== "76d3be7c-7f4d-4a9d-9f8a-1e8d4c6b5a2f" || manifest.Entry !== "index.js") {
  throw new Error("Unexpected Screenshot OCR plugin ID or entry.")
}

const options = { cwd: root, stdio: "inherit", windowsHide: true }

// 只从编译机的 VS 可再发行目录取 ORT 使用的 x64 CRT，不从系统路径或另一台开发机复制。
const crt = ["msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll"]
function findCrt() {
  let redist = process.env.VCToolsRedistDir
  if (!redist) {
    const vswhere = join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe")
    const vs = execFileSync(vswhere, [
      "-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
      "-property", "installationPath", "-utf8"
    ], { encoding: "utf8", windowsHide: true }).trim()
    if (!vs) throw new Error("Install Visual Studio C++ x64 build tools to build the Windows helper.")
    const version = readFileSync(join(vs, "VC/Auxiliary/Build/Microsoft.VCRedistVersion.default.txt"), "utf8").trim()
    redist = join(vs, "VC/Redist/MSVC", version)
  }
  const dir = join(redist, "x64")
  const runtime = readdirSync(dir).find(name => /^Microsoft\.VC14\d\.CRT$/i.test(name)
    && crt.every(file => existsSync(join(dir, name, file))))
  if (!runtime) throw new Error("Missing Visual C++ x64 redistributable files in " + dir)
  return join(dir, runtime)
}

// 随实际链接的运行库附带声明，不根据机器上最新安装的 SDK 猜版本。
function includeNotices(artifacts, folder) {
  const assets = json(join(artifacts, "obj/WindowsOcr/project.assets.json"))
  const id = native ? "Microsoft.NETCore.App.Runtime.NativeAOT.win-x64" : "Microsoft.NETCore.App.Runtime.win-x64"
  const dep = Object.values(assets.project.frameworks).flatMap(f => f.downloadDependencies || []).find(d => d.name === id)
  const patch = dep?.version.match(/^\[([^,\]]+)/)?.[1]
  const pack = patch && Object.keys(assets.packageFolders).map(dir => join(dir, id.toLowerCase(), patch))
    .find(dir => existsSync(join(dir, "LICENSE.TXT")))
  if (!pack) throw new Error("Cannot locate runtime notices for " + id)
  copyFileSync(join(pack, "LICENSE.TXT"), join(folder, "DotNet-LICENSE.txt"))
  copyFileSync(join(pack, "THIRD-PARTY-NOTICES.TXT"), join(folder, "DotNet-ThirdPartyNotices.txt"))
  copyFileSync(join(root, "tools/WindowsOcr/ThirdParty.txt"), join(folder, "ThirdParty.txt"))
}

// 直接启动各工具声明的 CLI，避免 .cmd、空格路径和 shell 对 glob 的二次解析。
function cli(name, args, command = name) {
  const folder = join(root, "node_modules", name)
  const { bin } = json(join(folder, "package.json"))
  execFileSync(process.execPath, [join(folder, typeof bin === "string" ? bin : bin[command]), ...args], options)
}

cli("eslint", ["src"])
cli("prettier", ["--write", "src/**/*.ts", "plugin.json", "package.json", "README.md", "README.en.md"])

// 新构建完全就绪前不动上一个 dist。失败时只清理本次私有的临时目录。
const work = mkdtempSync(join(root, ".ocr-build-"))
const output = join(work, "dist")
const previous = join(work, "previous")
let promoted = false
try {
  cli("@vercel/ncc", ["build", "src/index.ts", "-o", output], "ncc")
  cli("@babel/cli", [output, "--out-dir", output], "babel")

  const artifacts = join(work, "artifacts")
  const helper = join(output, "bin", "WindowsOcr")
  const published = join(work, "publish")
  const redist = findCrt()
  execFileSync("dotnet", [
    "publish", "tools/WindowsOcr/WindowsOcr.csproj", "-c", "Release", "-r", "win-x64",
    "--self-contained", "true", "-p:OcrPublishMode=" + publishMode, "-p:Version=" + version, "--artifacts-path", artifacts, "-o", published
  ], {
    ...options,
    env: {
      ...process.env,
      OS: process.platform === "win32" ? "Windows_NT" : process.env.OS,
      DOTNET_CLI_HOME: join(root, ".dotnet-home"),
      DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
      DOTNET_CLI_TELEMETRY_OPTOUT: "1"
    }
  })

  // 发布目录同时含符号和导入库。原生包只组装运行所需文件，杜绝把托管回退版误装为 AOT。
  const common = ["WindowsOcr.exe", "onnxruntime.dll", "onnxruntime_providers_shared.dll",
    "ONNXRuntime-LICENSE.txt", "ONNXRuntime-ThirdPartyNotices.txt"]
  if (native && ["WindowsOcr.dll", "coreclr.dll", "clrjit.dll"].some(file => existsSync(join(published, file)))) {
    throw new Error("Expected Native AOT output, got a managed runtime.")
  }
  mkdirSync(helper, { recursive: true })
  const files = native ? common : readdirSync(published).filter(file => !/\.(lib|pdb)$/i.test(file))
  for (const file of files) copyFileSync(join(published, file), join(helper, file))
  for (const file of crt) copyFileSync(join(redist, file), join(helper, file))
  includeNotices(artifacts, helper)
  const symbols = join(root, "tools/WindowsOcr/bin/symbols", version, publishMode)
  mkdirSync(symbols, { recursive: true })
  copyFileSync(join(published, "WindowsOcr.pdb"), join(symbols, "WindowsOcr.pdb"))

  const assets = [
    "plugin.json", "images/app.svg", "scripts/capture-windows.ps1", "scripts/read-clipboard-image-windows.ps1", "LICENSE"
  ]
  for (const file of assets) {
    mkdirSync(dirname(join(output, file)), { recursive: true })
    copyFileSync(join(root, file), join(output, file))
  }
  const required = [...common, ...crt, "DotNet-LICENSE.txt", "DotNet-ThirdPartyNotices.txt", "ThirdParty.txt"]
  if (!native) required.push("WindowsOcr.dll", "coreclr.dll")
  for (const file of ["index.js", ...assets, ...required.map(name => join("bin", "WindowsOcr", name))]) {
    const info = statSync(join(output, file))
    if (!info.isFile() || !info.size) throw new Error("Missing build artifact: " + file)
  }
  if (json(join(output, "plugin.json")).Version !== version) {
    throw new Error("Version changed during build.")
  }

  mkdirSync(dirname(dist), { recursive: true })
  if (existsSync(dist)) {
    if (!lstatSync(dist).isDirectory() || realpathSync(dist) !== dist ||
        json(join(dist, "plugin.json")).Id !== manifest.Id) {
      throw new Error("Refusing to replace an unrelated dist directory.")
    }
    renameSync(dist, previous)
  }
  try {
    renameSync(output, dist)
    promoted = true
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, dist)
    throw error
  }
} finally {
  // 若回滚也失败，保留 previous 便于手动恢复。
  if ((promoted || !existsSync(previous)) &&
      dirname(resolve(work)) === root && realpathSync(work) === work) {
    rmSync(work, { recursive: true })
  }
}

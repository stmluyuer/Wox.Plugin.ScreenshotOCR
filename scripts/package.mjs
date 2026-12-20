import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, renameSync, statSync, unlinkSync } from "node:fs"
import { join } from "node:path"
// 与 pnpm run build 共用完整构建流程；构建异常时绝不打包旧 dist。
import { dist, root, version, publishMode } from "./build.mjs"

const output = publishMode === "Aot"
  ? join(root, "wox.plugin.screenshotocr.wox")
  : join(root, "tmp", "wox.plugin.screenshotocr-" + version + "-managed.wox")
const archive = join(root, ".ocr-package-" + randomUUID() + ".zip")
const options = { cwd: dist, stdio: "inherit", windowsHide: true }

try {
  if (process.platform === "win32") {
    const powershell = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    // Wox 要求 plugin.json 位于根目录。显式统一分隔符使其他平台也能解包。
    const compress = String.raw`
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      $folder = $env:OCR_BUILD_DIST
      $zip = [IO.Compression.ZipFile]::Open($env:OCR_BUILD_ZIP, 'Create')
      try {
        foreach ($file in [IO.Directory]::EnumerateFiles($folder, '*', 'AllDirectories')) {
          $key = $file.Substring($folder.Length + 1).Replace('\', '/')
          [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file, $key, 'Optimal')
        }
      } finally {
        $zip.Dispose()
      }
    `
    execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", compress], {
      ...options, env: { ...process.env, OCR_BUILD_DIST: dist, OCR_BUILD_ZIP: archive }
    })
  } else {
    execFileSync("zip", ["-q", "-r", archive, "."], options)
  }

  if (!statSync(archive).size) throw new Error("Empty Screenshot OCR package")
  renameSync(archive, output)
  console.log("Packaged Screenshot OCR (" + publishMode + "): " + output)
} finally {
  if (existsSync(archive)) unlinkSync(archive)
}

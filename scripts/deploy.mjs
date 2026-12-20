import { cpSync, existsSync, lstatSync, readFileSync, realpathSync } from "node:fs"
import { join } from "node:path"
import { homedir } from "node:os"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const dist = join(root, "dist")
const manifest = dir => JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8"))

if (process.env.OCR_PUBLISH_MODE && process.env.OCR_PUBLISH_MODE !== "Aot") {
  throw new Error("Only the default AOT build can be deployed. Clear OCR_PUBLISH_MODE first.")
}
const expected = manifest(root)
const { Id, Version, MinWoxVersion, Entry } = manifest(dist)
if (Id !== "76d3be7c-7f4d-4a9d-9f8a-1e8d4c6b5a2f" || !/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(Version) ||
    Id !== expected.Id || Version !== expected.Version || MinWoxVersion !== expected.MinWoxVersion ||
    Entry !== "index.js" || !existsSync(join(dist, Entry)) || !existsSync(join(dist, "bin/WindowsOcr/WindowsOcr.exe")) ||
    existsSync(join(dist, "bin/WindowsOcr/coreclr.dll"))) {
  throw new Error("Missing or outdated AOT output. Run pnpm run build before deploying.")
}

// 只更新本版本目录，不遍历或清理旧版本、历史和用户配置。
const parent = realpathSync(join(homedir(), ".wox", "wox-user", "plugins"))
const target = join(parent, Id + "@" + Version)
if (existsSync(target)) {
  if (!lstatSync(target).isDirectory() || realpathSync(target) !== target) throw new Error("Unexpected plugin directory.")
  const installed = manifest(target)
  if (installed.Id !== Id || installed.Version !== Version) throw new Error("Refusing to overwrite another plugin.")
}
cpSync(dist, target, { recursive: true })
console.log("Deployed Screenshot OCR to " + target)

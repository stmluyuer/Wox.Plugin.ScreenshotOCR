import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

export const modelKeys = ["paddle_v6", "paddle"] as const;
export type ModelKey = (typeof modelKeys)[number];
export const packs = {
  paddle_v6: {
    name: "PP-OCRv6 Small",
    directory: "ppocr-v6-small",
    det: 9929594,
    rec: 21234383,
  },
  paddle: {
    name: "PP-OCRv5 Mobile",
    directory: "ppocr-v5-mobile",
    det: 4819576,
    rec: 16631306,
  },
} as const;

export function hasModels(root: string | undefined, key: ModelKey) {
  // 查询时只检查大小；每次新建模型会话时由本地助手按版本校验 SHA-256。
  if (!root || process.platform !== "win32") return false;
  const pack = packs[key];
  try {
    return (
      statSync(join(root, pack.directory, "det.onnx")).size === pack.det &&
      statSync(join(root, pack.directory, "rec.onnx")).size === pack.rec
    );
  } catch {
    return false;
  }
}

export function modelDirectory(root: string | undefined, mode: string) {
  if (!root) return undefined;
  const key =
    mode === "balanced"
      ? modelKeys.find((k) => hasModels(root, k))
      : modelKeys.find((k) => k === mode && hasModels(root, k));
  return key && join(root, packs[key].directory);
}

export function helperPath(directory: string) {
  return join(directory, "bin", "WindowsOcr", "WindowsOcr.exe");
}

export class LocalModels {
  private job?: Promise<void>;
  private controller?: AbortController;
  constructor(
    readonly root: string,
    private readonly plugin: string,
  ) {}
  get busy() {
    return !!this.job;
  }
  install(key: ModelKey) {
    if (this.job) return Promise.reject(new Error("model_busy"));
    this.controller = new AbortController();
    this.job = promisify(execFile)(
      helperPath(this.plugin),
      ["--install-models", join(this.root, packs[key].directory)],
      {
        timeout: 190_000,
        windowsHide: true,
        signal: this.controller.signal,
      },
    )
      .then(() => {
        if (!hasModels(this.root, key)) throw new Error("model_missing");
      })
      .finally(() => {
        this.job = undefined;
        this.controller = undefined;
      });
    return this.job;
  }
  close() {
    this.controller?.abort();
  }
}

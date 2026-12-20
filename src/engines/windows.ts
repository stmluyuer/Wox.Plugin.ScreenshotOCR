import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { modelDirectory, helperPath, packs, type ModelKey } from "./models";
import { findProviderRow } from "../settings";
import type { PluginSettings } from "../types";
type Mode = "windows_app_sdk" | "balanced" | ModelKey;
import { I18nError, type OcrRequest, type OcrResult } from "../types";

const WINDOWS_FAILURES = new Map([
  ["model_missing", "engine_model_missing"],
  ["model_shape", "engine_model_failed"],
  ["language_unavailable", "engine_windows_language"],
  ["invalid_language", "engine_windows_tag"],
  ["image_unreadable", "engine_image"],
  ["recognition_failed", "engine_failed"],
]);

type Pending = {
  resolve: (data: string) => void;
  reject: (error: Error) => void;
};

// 同时只缓存一个空闲助手。并行识别不共用正在读写的管道，避免取消后串包。
const pool: { idle?: WindowsSession } = {};
const sessions = new Set<WindowsSession>();
export function closeEngines(): void {
  for (const session of sessions) session.close("engine_cancelled");
}

class WindowsSession {
  private readonly child: ChildProcessWithoutNullStreams;
  private timer?: NodeJS.Timeout;
  private lastSuccess?: number;
  private idleMs = 45_000;
  private pending?: Pending;
  private buffer = "";

  constructor(
    readonly path: string,
    readonly modelDir?: string,
    preload = false,
  ) {
    this.child = spawn(
      path,
      preload && modelDir ? ["--server", modelDir] : ["--server"],
      {
        windowsHide: true,
      },
    );
    sessions.add(this);
    this.child.stderr.resume();
    this.child.once("error", () => this.close());
    this.child.once("close", () => this.close());
    this.child.stdin.on("error", () => this.close());
    this.child.stdout.on("error", () => this.close());
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      if (!this.pending) return;
      this.buffer += chunk;
      const end = this.buffer.indexOf("\n");
      if (end < 0) return;
      const line = this.buffer.slice(0, end);
      this.buffer = "";
      this.pending.resolve(line);
      this.pending = undefined;
    });
  }

  matches(path: string, modelDir?: string) {
    return (
      this.path === path &&
      this.modelDir === modelDir &&
      this.child.exitCode === null &&
      !this.child.killed
    );
  }

  // 框选不算空闲。取消或截图异常时恢复正常租期；旧回调不能覆盖下一次框选/识别的定时器。
  reserve() {
    this.keepIdle(600_000);
    const lease = this.timer;
    return () => {
      if (pool.idle === this && this.timer === lease)
        this.keepIdle(this.idleMs);
    };
  }

  private keepIdle(ms: number) {
    if (!sessions.has(this)) return;
    if (pool.idle !== this) pool.idle?.close();
    pool.idle = this;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(), ms);
    this.timer.unref?.();
  }
  close(key = "engine_windows_helper"): void {
    if (!sessions.delete(this)) return;
    if (pool.idle === this) pool.idle = undefined;
    clearTimeout(this.timer);
    this.pending?.reject(new I18nError(key));
    this.pending = undefined;
    this.buffer = "";
    if (this.child.exitCode === null && !this.child.killed) this.child.kill();
  }

  async recognize(
    request: OcrRequest,
    signal: AbortSignal,
    mode: Mode,
    reused: boolean,
  ): Promise<OcrResult> {
    clearTimeout(this.timer);
    if (request.timing)
      request.timing.session = !reused
        ? 0
        : this.lastSuccess === undefined
          ? 1
          : 2;
    const cancel = () => this.close("engine_cancelled");
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const response = await new Promise<string>((resolve, reject) => {
        this.pending = { resolve, reject };
        this.child.stdin.write(
          JSON.stringify({
            imagePath: request.imagePath,
            language: request.settings.windowsLanguage || "auto",
            engine: mode,
            imageMode: request.settings.imageMode,
            modelDir: this.modelDir,
            refine:
              request.settings.imageMode !== "code" &&
              request.settings.format === "text" &&
              (request.settings.textMode === "corrected" ||
                request.settings.textMode === "smart"),
            allowSystemFallback:
              mode === "paddle_v6" && !!request.settings.allowSystemFallback,
          }) + "\n",
        );
      });
      const data = JSON.parse(response) as Partial<OcrResult> & {
        error?: string;
        engine?: Mode;
        missingLanguages?: string[];
        timing?: Record<string, unknown>;
      };
      if (request.timing && data.timing) request.timing.native = data.timing;
      if (
        data.error === "recognition_failed" &&
        (mode === "paddle" || mode === "paddle_v6")
      )
        throw new I18nError("engine_model_failed");
      if (data.error)
        throw new I18nError(
          WINDOWS_FAILURES.get(data.error) ?? "engine_windows_helper",
        );
      if (typeof data.text !== "string")
        throw new I18nError("engine_windows_helper");
      // 偶尔用一次仍只保留一分钟；短时间连续成功才延至三、五分钟。
      const now = performance.now();
      this.idleMs =
        this.lastSuccess !== undefined && now - this.lastSuccess < 120_000
          ? Math.min(300_000, this.idleMs + 120_000)
          : 60_000;
      this.lastSuccess = now;
      this.keepIdle(this.idleMs);
      const paddle =
        data.engine === "paddle" || data.engine === "paddle_v6"
          ? data.engine
          : undefined;
      return {
        providerKey: paddle ?? "windows_app_sdk",
        providerName: paddle ? packs[paddle].name : "Windows OCR",
        text: data.text,
        lines: data.lines,
        language: data.language,
        fallback:
          data.fallback ??
          (data.missingLanguages?.length
            ? "fallback_windows_language"
            : undefined),
      };
    } catch (e) {
      this.close();
      throw e instanceof I18nError ? e : new I18nError("engine_windows_helper");
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
}

export function usesNative(settings: PluginSettings) {
  const name = settings.defaultOcrProvider;
  return (
    ["windows_app_sdk", "paddle", "paddle_v6", "balanced"].includes(name) ||
    (["wechat_qq", "snipping_tool"].includes(name) &&
      !findProviderRow(settings, name)?.command?.trim())
  );
}

// 从按下截图快捷键到框选结束有一段自然空档。只在明确触发时启动，取消后仍按时释放。
export function prepareWindows(settings: PluginSettings, directory: string) {
  if (process.platform !== "win32" || !usesNative(settings)) return;
  const path = helperPath(directory);
  const warm = modelDirectory(settings.modelsRoot, settings.defaultOcrProvider);
  try {
    if (pool.idle?.matches(path, warm)) return pool.idle.reserve();
    pool.idle?.close();
    if (existsSync(path)) return new WindowsSession(path, warm, true).reserve();
  } catch {
    /* 识别时独立重试并报告错误。 */
  }
  return undefined;
}

export function recognizeWindows(
  request: OcrRequest,
  signal: AbortSignal,
  mode: Mode = "windows_app_sdk",
): Promise<OcrResult> {
  if (process.platform !== "win32")
    throw new I18nError("engine_windows_platform");
  if (!request.pluginDirectory) throw new I18nError("engine_windows_helper");
  if (signal.aborted) throw new I18nError("engine_cancelled");
  const modelDir = modelDirectory(request.settings.modelsRoot, mode);
  if (
    !modelDir &&
    (mode === "paddle" ||
      (mode === "paddle_v6" && !request.settings.allowSystemFallback))
  )
    throw new I18nError("engine_model_missing");
  const path = helperPath(request.pluginDirectory);
  if (!pool.idle?.matches(path, modelDir)) pool.idle?.close();
  const idle = pool.idle;
  pool.idle = undefined;
  const session = idle ?? new WindowsSession(path, modelDir);
  return session.recognize(request, signal, mode, !!idle);
}

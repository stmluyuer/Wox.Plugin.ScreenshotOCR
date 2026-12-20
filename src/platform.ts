import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Context, PublicAPI } from "@wox-launcher/wox-plugin";
import {
  CapturedImage,
  ClipboardImageProvider,
  I18nError,
  ScreenshotCaptureMethod,
  ScreenshotProvider,
} from "./types";

const execFileAsync = promisify(execFile);

interface ScriptOptions {
  pluginDirectory: string;
  cacheDirectory?: string;
}

function hasImage(path: string | undefined): path is string {
  if (!path) return false;
  const file = statSync(path, { throwIfNoEntry: false });
  return !!file?.isFile() && file.size > 0;
}

async function scriptImage(
  options: ScriptOptions,
  source: "capture" | "clipboard",
  skipConfirm: boolean,
  signal?: AbortSignal,
): Promise<CapturedImage | null> {
  signal?.throwIfAborted();
  const capture = source === "capture";
  if (process.platform !== "win32") {
    throw new I18nError(
      capture
        ? "error_builtin_capture_platform_unsupported"
        : "error_clipboard_platform_unsupported",
    );
  }
  try {
    const dir = options.cacheDirectory || join(tmpdir(), "wox-screenshot-ocr");
    mkdirSync(dir, { recursive: true });
    const output = join(dir, source + "-" + randomUUID() + ".png");
    const script = join(
      options.pluginDirectory,
      "scripts",
      capture ? "capture-windows.ps1" : "read-clipboard-image-windows.ps1",
    );
    const powershell = process.env.SystemRoot
      ? join(
          process.env.SystemRoot,
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        )
      : "powershell.exe";

    const { stdout } = await execFileAsync(
      powershell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-STA",
        "-File",
        script,
        "-OutputPath",
        output,
        ...(skipConfirm ? ["-SkipConfirm"] : []),
      ],
      {
        windowsHide: true,
        encoding: "utf8",
        timeout: capture ? 600_000 : 15_000,
        signal,
      },
    );
    signal?.throwIfAborted();
    const result = JSON.parse(stdout.trim());
    if (result.status === (capture ? "cancelled" : "empty")) return null;
    // 仅将本次指定的临时文件交给清理器；脚本输出不能把别的路径标成插件所有。
    if (result.status === "ok" && result.path === output && hasImage(output)) {
      const image: CapturedImage = { path: output, source, owned: true };
      const rect = result.desktopRect;
      if (
        capture &&
        Array.isArray(rect) &&
        rect.length === 4 &&
        rect.every(Number.isSafeInteger) &&
        rect[2] > 0 &&
        rect[3] > 0
      ) {
        image.desktopRect = [rect[0], rect[1], rect[2], rect[3]];
      }
      return image;
    }
  } catch {
    signal?.throwIfAborted();
    // 进程异常包含完整命令行和路径，不能传入 UI 或日志。
  }
  throw new I18nError(
    capture ? "error_windows_capture_failed" : "error_clipboard_read_failed",
    { message: "" },
  );
}

export class WoxScreenshotProvider implements ScreenshotProvider {
  constructor(private readonly options: ScriptOptions & { api: PublicAPI }) {}

  async captureRegion(
    ctx: Context,
    captureMethod: ScreenshotCaptureMethod,
    skipConfirm = false,
    signal?: AbortSignal,
  ): Promise<CapturedImage | null> {
    signal?.throwIfAborted();
    // 显隐由调用方统一管理；这里不重复隐藏窗口，避免让当前查询失效。
    if (captureMethod === "builtin")
      return scriptImage(this.options, "capture", skipConfirm, signal);

    const { api } = this.options;
    if (typeof api.Screenshot === "function") {
      try {
        const result = await api.Screenshot(ctx, {
          HideAnnotationToolbar: true,
          AutoConfirm: skipConfirm,
        });
        // Wox 没有传给截图 API 的取消句柄。晚到的路径属于 Wox，不能删除或再触发一次截图。
        signal?.throwIfAborted();
        if (!result.Success && result.ErrMsg === "cancelled") return null;
        if (result.Success && hasImage(result.ScreenshotPath))
          return { path: result.ScreenshotPath, source: "capture" };
        throw new I18nError("error_wox_screenshot_failed", { message: "" });
      } catch (error) {
        signal?.throwIfAborted();
        // 只有明确的 JSON-RPC Method not found 才允许兼容回退。
        if ((error as { code?: number } | null)?.code !== -32601)
          throw new I18nError("error_wox_screenshot_failed", { message: "" });
      }
    }
    if (process.platform !== "win32")
      throw new I18nError("error_wox_screenshot_unavailable");
    const image = await scriptImage(
      this.options,
      "capture",
      skipConfirm,
      signal,
    );
    return image && { ...image, fallback: "fallback_capture_builtin" };
  }
}

export class WindowsClipboardImageProvider implements ClipboardImageProvider {
  constructor(private readonly options: ScriptOptions) {}

  readImage(signal?: AbortSignal): Promise<CapturedImage | null> {
    return scriptImage(this.options, "clipboard", false, signal);
  }
}

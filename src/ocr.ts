import {
  I18nError,
  type OcrProvider,
  type OcrProviderName,
  type OcrProviderSettingsRow,
  type OcrRequest,
  type OcrResult,
} from "./types";
import {
  recognizeWindows,
  closeEngines as closeWindows,
} from "./engines/windows";
import { recognizeOffline, recognizeBridge } from "./engines/local";
import { recognizeVision } from "./engines/vision";
import { packs } from "./engines/models";

export { imageDataUrl } from "./engines/vision";

const active = new Set<AbortController>();

export function closeEngines(): void {
  for (const controller of active) controller.abort();
  closeWindows();
}

async function run(
  provider: OcrProviderName,
  request: OcrRequest,
  signal: AbortSignal,
): Promise<OcrResult> {
  switch (provider) {
    case "paddle_v6":
    case "paddle":
    case "balanced":
    case "windows_app_sdk":
      return recognizeWindows(request, signal, provider);
    case "offline":
      return recognizeOffline(request, signal);
    case "bridge":
      return recognizeBridge(
        request,
        signal,
        providerDisplayName(provider, request.providerRow),
      );
    case "wechat_qq":
    case "snipping_tool":
      if (request.providerRow?.command?.trim())
        return recognizeBridge(
          request,
          signal,
          providerDisplayName(provider, request.providerRow) + " (bridge)",
        );
      return {
        ...(await recognizeWindows(request, signal)),
        fallback: "fallback_windows_bridge",
      };
    case "llm":
      return recognizeVision(request, signal);
    default:
      // 保留旧服务表行不代表允许使用其中未启用的厂商接口，更不能兜底发往模型。
      throw new I18nError("engine_unavailable");
  }
}

export function createOcrProvider(name: OcrProviderName): OcrProvider {
  return {
    name,
    async recognize(request) {
      if (request.signal?.aborted) throw new I18nError("engine_cancelled");
      const controller = new AbortController();
      active.add(controller);
      let timedOut = false;
      const abort = () => controller.abort();
      request.signal?.addEventListener("abort", abort, { once: true });
      // 超时覆盖启动、识别、读取响应正文及解析整个生命周期。
      const timer = setTimeout(() => {
        timedOut = true;
        abort();
      }, request.settings.requestTimeoutMs);
      try {
        const result = await run(name, request, controller.signal);
        if (controller.signal.aborted) throw new I18nError("engine_cancelled");
        result.providerKey ??= name;
        if (name !== "llm" && request.format && request.format !== "text")
          result.fallback ??= "fallback_format_plain";
        return result;
      } catch (error) {
        if (controller.signal.aborted)
          throw new I18nError(timedOut ? "engine_timeout" : "engine_cancelled");
        if (error instanceof I18nError) throw error;
        throw new I18nError(
          name === "llm" ? "engine_service_error" : "engine_failed",
        );
      } finally {
        clearTimeout(timer);
        active.delete(controller);
        request.signal?.removeEventListener("abort", abort);
      }
    },
  };
}

export function providerDisplayName(
  provider: OcrProviderName,
  row?: OcrProviderSettingsRow,
): string {
  const labels: Partial<Record<OcrProviderName, string>> = {
    windows_app_sdk: "Windows OCR",
    paddle_v6: packs.paddle_v6.name,
    paddle: packs.paddle.name,
    balanced: "Windows OCR / PP-OCR",
    snipping_tool: "Snipping Tool OCR",
    wechat_qq: "WeChat/QQ OCR",
    llm: "Vision OCR",
    bridge: "OCR Bridge",
    offline: "Tesseract",
  };
  return row?.name?.trim() || labels[provider] || provider;
}

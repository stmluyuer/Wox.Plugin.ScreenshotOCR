import type { Context } from "@wox-launcher/wox-plugin";

export class I18nError extends Error {
  constructor(
    public readonly key: string,
    public readonly params: Record<string, string> = {},
    fallbackMessage?: string,
  ) {
    super(fallbackMessage || key);
    this.name = "I18nError";
  }
}

export type ImageSource = "capture" | "clipboard" | "file";
export type ScreenshotCaptureMethod = "wox" | "builtin";

export interface CapturedImage {
  path: string;
  source: ImageSource;
  owned?: boolean;
  desktopRect?: [number, number, number, number];
  fallback?: string;
}

export const bridgeProviders = ["bridge", "bridge_2", "bridge_3"] as const;
export type BridgeProvider = (typeof bridgeProviders)[number];

export type OcrProviderName =
  | "balanced"
  | "paddle_v6"
  | "paddle"
  | "windows_app_sdk"
  | "llm"
  | BridgeProvider
  | "offline";

export interface OcrProviderSettingsRow {
  name?: string;
  provider?: "llm" | BridgeProvider;
  apiKey?: string;
  baseUrl?: string;
  command?: string;
  model?: string;
}

export interface PluginSettings {
  defaultOcrProvider: OcrProviderName;
  defaultCommand: "handoff" | "capture" | "clipboard" | "copy";
  screenshotCaptureMethod: ScreenshotCaptureMethod;
  providerRows: OcrProviderSettingsRow[];
  requestTimeoutMs: number;
  autoTranslateAfterOcr: boolean;
  autoExecuteCommands: boolean;
  skipConfirmAfterSelection: boolean;
  translateQueryPrefix: string;
  translationLayout?: "auto" | "paragraphs" | "keep";
  windowsLanguage: string;
  modelsRoot?: string;
  allowSystemFallback?: boolean;
  offlineCommand: string;
  offlineLanguages: string;
  copyNotice: boolean;
  autoRecognizeSelection: boolean;
  historyMode: "off" | "text" | "images";
  historyLimit: number;
  historyDays: number;
  imageMode: ImageMode;
  textMode: TextMode;
  format: RecognitionFormat;
  presets: Preset[];
  presetErrors: string[];
}

// 只在本次截图的调用栈中传递，不属于历史记录或外部服务请求体。
export interface CaptureTiming {
  start: number;
  snapshot?: number;
  prepared?: number;
  recognized?: number;
  session?: number;
  native?: Record<string, unknown>;
}

export interface OcrRequest {
  timing?: CaptureTiming;
  imagePath: string;
  settings: PluginSettings;
  providerRow?: OcrProviderSettingsRow;
  pluginDirectory?: string;
  format?: RecognitionFormat;
  signal?: AbortSignal;
}

export interface OcrResult {
  text: string;
  filterApplied?: boolean;
  providerName: string;
  providerKey?: OcrProviderName;
  lines?: OcrLine[];
  language?: string;
  fallback?: string;
}

export interface OcrProvider {
  name: OcrProviderName;
  recognize(request: OcrRequest): Promise<OcrResult>;
}

export interface ScreenshotProvider {
  captureRegion(
    ctx: Context,
    captureMethod: ScreenshotCaptureMethod,
    skipConfirm?: boolean,
    signal?: AbortSignal,
  ): Promise<CapturedImage | null>;
}

export interface ClipboardImageProvider {
  readImage(signal?: AbortSignal): Promise<CapturedImage | null>;
}

export type FinishAction = "view" | "copy" | "handoff";
export type ImageMode =
  | "adaptive"
  | "none"
  | "general"
  | "game"
  | "document"
  | "code"
  | "manga";
export type TextMode =
  | "corrected"
  | "raw"
  | "smart"
  | "plain"
  | "single"
  | "code";
export type RecognitionFormat =
  | "text"
  | "markdown"
  | "table"
  | "formula"
  | "handwriting"
  | "layout";
export interface Preset {
  name: string;
  command: string;
  source: ImageSource;
  engine?: OcrProviderName;
  imageMode?: ImageMode;
  textMode?: TextMode;
  format?: RecognitionFormat;
  action?: FinishAction;
  skipConfirm?: boolean;
  translateQueryPrefix?: string;
  translationLayout?: PluginSettings["translationLayout"];
}
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface OcrLine {
  text: string;
  edited?: boolean;
  refined?: string;
  breakBefore?: boolean;
  language?: string;
  box?: Box;
}
export interface PageResult {
  imagePath?: string;
  original?: { text: string; lines: OcrLine[] };
  filterApplied?: boolean;
  text: string;
  formatted: string;
  lines: OcrLine[];
  provider: string;
  language?: string;
  fallback?: string;
  error?: string;
  engine: OcrProviderName;
  imageMode: ImageMode;
  format: RecognitionFormat;
  skipped?: string;
  captureFallback?: string;
}
export interface RecognitionRecord {
  id: string;
  // 仅会话内保留预设明确指定的输出参数。历史不记命令、票据或服务配置。
  target?: Pick<Preset, "translateQueryPrefix" | "translationLayout">;
  reference?: boolean;
  at: number;
  pages: PageResult[];
  mode: TextMode;
  action: FinishAction;
  delivery:
    | "pending"
    | "shown"
    | "copied"
    | "requested"
    | "failed"
    | "superseded";
}

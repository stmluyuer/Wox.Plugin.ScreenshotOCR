import type { Context, PublicAPI } from "@wox-launcher/wox-plugin";
import { hasModels } from "./engines/models";
import { reservedCommands } from "./commands";
import type {
  ImageMode,
  TextMode,
  RecognitionFormat,
  ImageSource,
  FinishAction,
  Preset,
  OcrProviderName,
  OcrProviderSettingsRow,
  PluginSettings,
  ScreenshotCaptureMethod,
} from "./types";

export const DEFAULT_SETTINGS: PluginSettings = {
  defaultOcrProvider:
    process.platform === "win32" ? "windows_app_sdk" : "offline",
  defaultCommand: "capture",
  screenshotCaptureMethod: "wox",
  providerRows: [],
  requestTimeoutMs: 15000,
  autoTranslateAfterOcr: false,
  autoExecuteCommands: false,
  autoRecognizeSelection: false,
  skipConfirmAfterSelection: true,
  translateQueryPrefix: "tr",
  translationLayout: "auto",
  windowsLanguage: "auto",
  offlineCommand: "tesseract",
  offlineLanguages: "chi_sim+jpn+eng",
  copyNotice: true,
  imageMode: "adaptive",
  textMode: "corrected",
  format: "text",
  historyMode: "off",
  historyLimit: 50,
  historyDays: 30,
  presets: [],
  presetErrors: [],
};

const localWindows: OcrProviderName[] = [
  "windows_app_sdk",
  "snipping_tool",
  "wechat_qq",
];
const engines: OcrProviderName[] = [
  ...localWindows,
  "balanced",
  "paddle_v6",
  "paddle",
  "llm",
  "offline",
  "bridge",
];
const knownRows: OcrProviderName[] = [
  ...engines,
  "baidu",
  "youdao",
  "volcano",
  "bing",
  "google_vision",
];
const imageModes: ImageMode[] = [
  "adaptive",
  "none",
  "general",
  "game",
  "document",
  "code",
  "manga",
];
const textModes: TextMode[] = [
  "corrected",
  "raw",
  "smart",
  "plain",
  "single",
  "code",
];
const formats: RecognitionFormat[] = [
  "text",
  "markdown",
  "table",
  "formula",
  "handwriting",
  "layout",
];
const sources: ImageSource[] = ["capture", "clipboard", "file"];
const actions: FinishAction[] = ["view", "copy", "handoff"];

function oneOf<T extends string>(
  value: unknown,
  list: readonly T[],
): T | undefined {
  return list.find((candidate) => candidate === value);
}

export function normalizeOcrProvider(value: string): OcrProviderName {
  return oneOf(value, knownRows) ?? DEFAULT_SETTINGS.defaultOcrProvider;
}
export function normalizeFreeOcrProvider(value: string): OcrProviderName {
  return oneOf(value, localWindows) ?? DEFAULT_SETTINGS.defaultOcrProvider;
}
export function normalizeScreenshotCaptureMethod(
  value: string,
): ScreenshotCaptureMethod {
  return value === "builtin" ? "builtin" : "wox";
}

function table(value: string): unknown[] | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // 表格可能含有服务密钥。不要把解析器异常或原始值写入日志。
  }
  return undefined;
}

function isRow(row: unknown): row is Record<string, unknown> {
  return typeof row === "object" && row !== null && !Array.isArray(row);
}

export function parseProviderRows(value: string): OcrProviderSettingsRow[] {
  return (table(value) ?? []).filter(
    (row): row is OcrProviderSettingsRow =>
      isRow(row) &&
      !!oneOf(row.provider, knownRows) &&
      [
        "apiKey",
        "secretKey",
        "baseUrl",
        "name",
        "command",
        "model",
        "appId",
        "region",
      ].every((key) => row[key] == null || typeof row[key] === "string"),
  );
}

function readPreset(row: unknown): Preset | undefined {
  if (
    !isRow(row) ||
    typeof row.name !== "string" ||
    typeof row.command !== "string"
  )
    return;
  const name = row.name.trim(),
    command = row.command.trim().toLowerCase();
  const source = oneOf(row.source, sources);
  if (
    !name ||
    !source ||
    !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(command) ||
    reservedCommands.has(command)
  )
    return;

  let invalid = false;
  function choice<T extends string>(
    value: unknown,
    options: readonly T[],
  ): T | undefined {
    if (value == null || value === "" || value === "default") return;
    const selected = oneOf(value, options);
    if (!selected) invalid = true;
    return selected;
  }
  const engine = choice(row.engine, engines);
  const action = choice(row.action, actions);
  const imageMode = choice(row.imageMode, imageModes);
  const textMode = choice(row.textMode, textModes);
  const format = choice(row.format, formats);
  const confirm = choice(
    typeof row.skipConfirm === "boolean"
      ? String(row.skipConfirm)
      : row.skipConfirm,
    ["true", "false"],
  );
  if (invalid) return;
  const preset: Preset = { name, command, source };
  if (engine) preset.engine = engine;
  if (action) preset.action = action;
  if (imageMode) preset.imageMode = imageMode;
  if (textMode) preset.textMode = textMode;
  if (format) preset.format = format;
  if (confirm) preset.skipConfirm = confirm === "true";
  return preset;
}

export function parsePresets(
  value: string,
): Pick<PluginSettings, "presets" | "presetErrors"> {
  const rows = table(value);
  const presets: Preset[] = [],
    presetErrors: string[] = [];
  if (!rows) return { presets, presetErrors: ["?"] };
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (isRow(row) && typeof row.command === "string") {
      const command = row.command.trim().toLowerCase();
      counts.set(command, (counts.get(command) ?? 0) + 1);
    }
  }
  // 重名时全部停用，不能因为表格排序变化让相同快捷键改为外发。
  rows.forEach((row, i) => {
    const preset = readPreset(row);
    if (preset && counts.get(preset.command) === 1) presets.push(preset);
    else presetErrors.push(String(i + 1));
  });
  return { presets, presetErrors };
}

export async function getSetting(
  api: PublicAPI,
  ctx: Context,
  key: string,
  fallback: string,
): Promise<string> {
  try {
    const value = await api.GetSetting(ctx, key);
    return value.trim() || fallback;
  } catch {
    return fallback;
  }
}

function bounded(
  value: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(n) && n >= min
    ? Math.min(n, max)
    : fallback;
}

function resolveEngine(values: Record<string, string>): OcrProviderName {
  // Wox 按插件 ID 存储用户值，未保存时才回查新清单。旧版的服务类型和
  // 免配置选项现在只读，不写回用户配置，也不因非 Windows 平台自动改用云端。
  const fallback = process.platform === "win32" ? "windows_app_sdk" : "offline";
  if (values.ocr_engine && values.ocr_engine !== "default")
    return oneOf(values.ocr_engine, engines) ?? fallback;
  if (values.ocr_service_type === "llm") return "llm";
  if (values.ocr_service_type === "free")
    return (
      oneOf(
        values.default_free_ocr_provider || values.default_ocr_provider,
        localWindows,
      ) ?? fallback
    );
  return (
    oneOf(values.default_free_ocr_provider, localWindows) ??
    oneOf(values.default_ocr_provider, engines) ??
    fallback
  );
}

const keys = [
  "default_command",
  "screenshot_capture_method",
  "skip_confirm_after_selection",
  "auto_execute_commands",
  "auto_recognize_selected_image",
  "auto_translate_after_ocr",
  "translate_query_prefix",
  "translation_layout",
  "copy_notice",
  "ocr_engine",
  "ocr_service_type",
  "default_free_ocr_provider",
  "default_ocr_provider",
  "ocr_provider_table",
  "windows_language",
  "offline_command",
  "offline_languages",
  "request_timeout_ms",
  "image_mode",
  "text_mode",
  "recognition_format",
  "history_mode",
  "history_limit",
  "history_days",
  "ocr_presets",
];

export async function readSettingValues(
  api: PublicAPI,
  ctx: Context,
): Promise<Record<string, string>> {
  return Object.fromEntries(
    await Promise.all(
      keys.map(async (k) => [k, await getSetting(api, ctx, k, "")]),
    ),
  );
}

export function configuredBridges(rows: OcrProviderSettingsRow[]) {
  return new Set(
    ["wechat_qq", "snipping_tool"].filter((provider) =>
      rows.find((row) => row.provider === provider)?.command?.trim(),
    ),
  );
}

export function engineSelection(
  v: Record<string, string>,
  bridges: Set<string>,
  modelsRoot?: string,
) {
  let defaultOcrProvider = resolveEngine(v);
  // 保留明确选择的服务、桥接和系统语言；只有本地默认与未配命令的旧桥接回退可升级。
  const bridgeFallback =
    ["wechat_qq", "snipping_tool"].includes(defaultOcrProvider) &&
    !bridges.has(defaultOcrProvider);
  const autoLocal =
    (!v.ocr_engine || v.ocr_engine === "default") &&
    ((defaultOcrProvider === "windows_app_sdk" &&
      (v.default_free_ocr_provider || v.default_ocr_provider) !==
        "windows_app_sdk") ||
      bridgeFallback) &&
    (!v.windows_language || v.windows_language.toLowerCase() === "auto");
  const allowSystemFallback = autoLocal && hasModels(modelsRoot, "paddle_v6");
  // 默认直接走 V6，自适应分行可省去先跑一次 Windows OCR。仅装 V5 时沿用原均衡模式。
  if (allowSystemFallback) defaultOcrProvider = "paddle_v6";
  else if (autoLocal && hasModels(modelsRoot, "paddle"))
    defaultOcrProvider = "balanced";
  return { defaultOcrProvider, allowSystemFallback, bridgeFallback };
}

export async function loadSettings(
  api: PublicAPI,
  ctx: Context,
  modelsRoot?: string,
): Promise<PluginSettings> {
  return parseSettings(await readSettingValues(api, ctx), modelsRoot);
}

export function parseSettings(
  v: Record<string, string>,
  modelsRoot?: string,
): PluginSettings {
  const d = DEFAULT_SETTINGS;
  const providerRows = parseProviderRows(v.ocr_provider_table);
  const { defaultOcrProvider, allowSystemFallback } = engineSelection(
    v,
    configuredBridges(providerRows),
    modelsRoot,
  );
  return {
    defaultOcrProvider,
    modelsRoot,
    allowSystemFallback,
    defaultCommand:
      oneOf(v.default_command, [
        "capture",
        "clipboard",
        "translate",
        "copy",
      ] as const) ?? d.defaultCommand,
    screenshotCaptureMethod: normalizeScreenshotCaptureMethod(
      v.screenshot_capture_method,
    ),
    providerRows,
    requestTimeoutMs: bounded(
      v.request_timeout_ms,
      d.requestTimeoutMs,
      1,
      2147483647,
    ),
    autoTranslateAfterOcr: v.auto_translate_after_ocr === "true",
    autoExecuteCommands: v.auto_execute_commands === "true",
    autoRecognizeSelection: v.auto_recognize_selected_image === "true",
    skipConfirmAfterSelection: v.skip_confirm_after_selection !== "false",
    translateQueryPrefix: v.translate_query_prefix || d.translateQueryPrefix,
    translationLayout:
      oneOf(v.translation_layout, ["auto", "paragraphs", "keep"] as const) ??
      d.translationLayout,
    windowsLanguage: v.windows_language || d.windowsLanguage,
    offlineCommand: v.offline_command || d.offlineCommand,
    offlineLanguages: v.offline_languages || d.offlineLanguages,
    copyNotice: v.copy_notice !== "false",
    imageMode: oneOf(v.image_mode, imageModes) ?? d.imageMode,
    textMode: oneOf(v.text_mode, textModes) ?? d.textMode,
    format: oneOf(v.recognition_format, formats) ?? d.format,
    historyMode:
      oneOf(v.history_mode, ["off", "text", "images"] as const) ??
      d.historyMode,
    historyDays: bounded(v.history_days, d.historyDays, 0, 3650),
    historyLimit: bounded(v.history_limit, d.historyLimit, 1, 1000),
    ...parsePresets(v.ocr_presets || "[]"),
  };
}

export function findProviderRow(
  settings: PluginSettings,
  provider: OcrProviderName,
): OcrProviderSettingsRow | undefined {
  return settings.providerRows.find((row) => row.provider === provider);
}

export function isLocalOcrProvider(settings: PluginSettings): boolean {
  // 自动粘贴只允许内置助手。离线可执行文件和桥接是用户可改的命令，不能自动传图。
  if (process.platform !== "win32") return false;
  const provider = settings.defaultOcrProvider;
  return (
    provider === "windows_app_sdk" ||
    provider === "balanced" ||
    provider === "paddle_v6" ||
    provider === "paddle" ||
    ((provider === "snipping_tool" || provider === "wechat_qq") &&
      !findProviderRow(settings, provider)?.command?.trim())
  );
}

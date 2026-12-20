import type { Context, PublicAPI } from "@wox-launcher/wox-plugin";
import { hasModels } from "./engines/models";
import { reservedCommands } from "./commands";
import { bridgeProviders } from "./types";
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

const nativeEngines: OcrProviderName[] = [
  "windows_app_sdk",
  "balanced",
  "paddle_v6",
  "paddle",
];
const externalServices = ["llm", ...bridgeProviders] as const;
const engines: OcrProviderName[] = [
  ...nativeEngines,
  ...externalServices,
  "offline",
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
      !!oneOf(row.provider, externalServices) &&
      ["apiKey", "baseUrl", "name", "command", "model"].every(
        (key) => row[key] == null || typeof row[key] === "string",
      ),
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

// Wox 按插件 ID 保存设置，无法区分重名键来自哪个版本。
// 新版使用独立的键，不读写旧值，尤其不能据此启用外部识别或自动联动。
const keys = [
  "default_action",
  "capture_backend",
  "recognize_on_release",
  "run_complete_commands",
  "recognize_pasted_image",
  "auto_handoff",
  "handoff_prefix",
  "translation_layout",
  "copy_notice",
  "ocr_engine",
  "external_services",
  "windows_language",
  "offline_command",
  "offline_languages",
  "ocr_timeout_ms",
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

export function engineSelection(
  values: Record<string, string>,
  modelsRoot?: string,
) {
  const pinned = oneOf(values.ocr_engine, engines);
  if (pinned)
    return {
      defaultOcrProvider: pinned,
      allowSystemFallback: false,
      automatic: false,
    };

  // 自动模式只选本地引擎。指定系统语言时尊重语言选择，不让模型覆盖它。
  let defaultOcrProvider: OcrProviderName =
    process.platform === "win32" ? "windows_app_sdk" : "offline";
  if (
    process.platform === "win32" &&
    (!values.windows_language ||
      values.windows_language.toLowerCase() === "auto")
  ) {
    if (hasModels(modelsRoot, "paddle_v6")) defaultOcrProvider = "paddle_v6";
    else if (hasModels(modelsRoot, "paddle")) defaultOcrProvider = "balanced";
  }
  return {
    defaultOcrProvider,
    allowSystemFallback: defaultOcrProvider === "paddle_v6",
    automatic: true,
  };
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
  const { defaultOcrProvider, allowSystemFallback } = engineSelection(
    v,
    modelsRoot,
  );
  return {
    defaultOcrProvider,
    modelsRoot,
    allowSystemFallback,
    defaultCommand:
      oneOf(v.default_action, [
        "capture",
        "clipboard",
        "handoff",
        "copy",
      ] as const) ?? d.defaultCommand,
    screenshotCaptureMethod: normalizeScreenshotCaptureMethod(v.capture_backend),
    providerRows: parseProviderRows(v.external_services),
    requestTimeoutMs: bounded(
      v.ocr_timeout_ms,
      d.requestTimeoutMs,
      1,
      2147483647,
    ),
    autoTranslateAfterOcr: v.auto_handoff === "true",
    autoExecuteCommands: v.run_complete_commands === "true",
    autoRecognizeSelection: v.recognize_pasted_image === "true",
    skipConfirmAfterSelection: v.recognize_on_release !== "false",
    translateQueryPrefix: v.handoff_prefix || d.translateQueryPrefix,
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
  return (
    process.platform === "win32" &&
    nativeEngines.includes(settings.defaultOcrProvider)
  );
}

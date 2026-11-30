import {
  ActionContext,
  Context,
  Plugin,
  PluginInitParams,
  PublicAPI,
  Query,
  Result,
  UpdatableResult,
  WoxImage,
} from "@wox-launcher/wox-plugin";
import { existsSync } from "node:fs";
import { basename, extname } from "node:path";
import { buildTranslateHandoff, parseCommand } from "./commands";
import { createOcrProvider, providerDisplayName, providerI18nKey } from "./ocr";
import {
  createClipboardImageProvider,
  createScreenshotProvider,
  PlatformUnsupportedError,
} from "./platform";
import { findProviderRow, isLocalOcrProvider, loadSettings } from "./settings";
import {
  CapturedImage,
  ClipboardImageProvider,
  I18nError,
  OcrProviderName,
  PluginSettings,
  ScreenshotProvider,
} from "./types";

let api: PublicAPI;
let pluginDirectory = "";
let screenshotProvider: ScreenshotProvider;
let clipboardImageProvider: ClipboardImageProvider;
const runningAutoRuns = new Map<string, string>();
let captureWorkflowInProgress = false;

const PLUGIN_ICON: WoxImage = {
  ImageType: "relative",
  ImageData: "images/app.svg",
};
const IMAGE_FILE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".jfif",
  ".webp",
  ".gif",
  ".bmp",
  ".tif",
  ".tiff",
  ".avif",
  ".heic",
  ".heif",
]);

async function t(ctx: Context, key: string): Promise<string> {
  try {
    const value = await api.GetTranslation(ctx, key);
    return value.trim() === "" ? key : value;
  } catch {
    return key;
  }
}

async function resolveI18nMessage(
  ctx: Context,
  key: string,
  params: Record<string, string>,
  fallback: string,
): Promise<string> {
  let msg = await t(ctx, key);
  if (msg === key) return fallback;
  // Keep interpolation local so provider and platform errors can share i18n keys.
  for (const [k, v] of Object.entries(params)) {
    msg = msg.replace(`{${k}}`, v);
  }
  return msg;
}

async function buildHelpResult(ctx: Context): Promise<Result> {
  const cmd = await t(ctx, "help_preview_command");
  const desc = await t(ctx, "help_preview_description");
  const title = await t(ctx, "help_title");
  const settings = await loadSettings(api, ctx);
  const def = settings.defaultCommand;
  const actionName =
    def === "clipboard"
      ? await t(ctx, "action_clipboard")
      : def === "capture"
        ? await t(ctx, "action_capture")
        : await t(ctx, "action_translate_capture");
  return {
    Title: title,
    SubTitle: await t(ctx, "help_subtitle"),
    Icon: PLUGIN_ICON,
    Score: 100,
    Preview: {
      PreviewType: "markdown",
      PreviewData: [
        `# ${title}`,
        "",
        `| ${cmd} | ${desc} |`,
        "| --- | --- |",
        `| ocr capture / cap | ${await t(ctx, "help_preview_capture")} |`,
        `| ocr clipboard / cb | ${await t(ctx, "help_preview_clipboard")} |`,
        `| ocr file <path> / f <path> | ${await t(ctx, "help_preview_file")} |`,
        `| ocr translate / tr | ${await t(ctx, "help_preview_translate")} |`,
        `| ocr clipboard translate / cb tr | ${await t(ctx, "help_preview_clipboard_translate")} |`,
        `| ocr <command> --run | ${await t(ctx, "help_preview_auto_run")} |`,
      ].join("\n"),
      PreviewProperties: {},
    },
    Actions: [
      {
        Name: actionName,
        IsDefault: true,
        PreventHideAfterAction: true,
        Action: async (actionCtx: Context, actionContext: ActionContext) => {
          if (def === "clipboard") {
            await runWorkflow(actionCtx, actionContext, "clipboard", false);
          } else {
            await runWorkflow(
              actionCtx,
              actionContext,
              "capture",
              def === "translate",
            );
          }
        },
      },
    ],
  };
}

async function buildUnknownResult(
  ctx: Context,
  i18nKey: string,
  i18nParams: Record<string, string>,
  fallbackMessage: string,
): Promise<Result> {
  let message = await t(ctx, i18nKey);
  for (const [k, v] of Object.entries(i18nParams)) {
    message = message.replace(`{${k}}`, v);
  }
  return {
    Title: message || fallbackMessage,
    SubTitle: await t(ctx, "unknown_help_subtitle"),
    Icon: PLUGIN_ICON,
    Score: 100,
  };
}

async function buildImageCommandResult(
  ctx: Context,
  source: "capture" | "clipboard" | "file",
  translate: boolean,
  filePath?: string,
): Promise<Result> {
  const title =
    source === "capture"
      ? translate
        ? await t(ctx, "action_translate_capture")
        : await t(ctx, "action_capture")
      : source === "clipboard"
        ? translate
          ? await t(ctx, "action_translate_clipboard")
          : await t(ctx, "action_clipboard")
        : await t(ctx, "action_file");

  return {
    Title: title,
    SubTitle: await t(ctx, "result_ready"),
    Icon: PLUGIN_ICON,
    Score: 100,
    Preview: {
      PreviewType: "markdown",
      PreviewData: filePath ? `# ${title}\n\n${filePath}` : `# ${title}`,
      PreviewProperties: {},
    },
    Actions: [
      {
        Name: title,
        IsDefault: true,
        PreventHideAfterAction: true,
        Action: async (actionCtx: Context, actionContext: ActionContext) => {
          await runWorkflow(
            actionCtx,
            actionContext,
            source,
            translate,
            filePath,
          );
        },
      },
    ],
  };
}

async function buildAutoRunResult(
  ctx: Context,
  resultId: string,
  source: "capture" | "clipboard" | "file",
  translate: boolean,
  filePath?: string,
): Promise<Result> {
  const result = await buildImageCommandResult(
    ctx,
    source,
    translate,
    filePath,
  );
  return {
    ...result,
    Id: resultId,
    SubTitle: await t(ctx, "result_auto_running"),
  };
}

function resolveImageFile(filePath?: string): CapturedImage {
  if (!filePath || !existsSync(filePath)) {
    throw new I18nError(
      "error_image_file_missing",
      { path: filePath || "" },
      `Image file does not exist: ${filePath || ""}`,
    );
  }
  return { path: filePath, source: "file" };
}

async function resolveImage(
  ctx: Context,
  source: "capture" | "clipboard" | "file",
  settings: PluginSettings,
  skipConfirm: boolean,
  filePath?: string,
): Promise<CapturedImage | null> {
  if (source === "file") {
    return resolveImageFile(filePath);
  }

  if (source === "capture") {
    return screenshotProvider.captureRegion(
      ctx,
      settings.screenshotCaptureMethod,
      skipConfirm,
    );
  }

  return clipboardImageProvider.readImage();
}

async function updateStatus(
  ctx: Context,
  resultId: string,
  title: string,
  subtitle?: string,
): Promise<boolean> {
  return api.UpdateResult(ctx, {
    Id: resultId,
    Title: title,
    SubTitle: subtitle,
    Icon: PLUGIN_ICON,
  } as UpdatableResult);
}

async function recognizeImage(
  settings: PluginSettings,
  provider: OcrProviderName,
  image: CapturedImage,
): Promise<{
  text: string;
  providerName: string;
  providerI18nKey: string;
  providerI18nParams: Record<string, string>;
}> {
  const providerRow = findProviderRow(settings, provider);
  const ocrProvider = createOcrProvider(provider);
  const result = await ocrProvider.recognize({
    imagePath: image.path,
    settings,
    providerRow,
    pluginDirectory,
  });
  const pName =
    result.providerName || providerDisplayName(provider, providerRow);
  let pKey = providerI18nKey(provider);
  const pParams: Record<string, string> = {};
  // LLM providers include the model in the display name; expose it for i18n.
  if (provider === "llm") {
    const match = pName.match(/\((.+)\)$/);
    if (match) {
      pKey = "provider_llm_with_model";
      pParams.model = match[1];
    }
  }
  return {
    text: result.text.trim(),
    providerName: pName,
    providerI18nKey: pKey,
    providerI18nParams: pParams,
  };
}

async function openTranslation(
  ctx: Context,
  prefix: string,
  text: string,
): Promise<void> {
  await api.ChangeQuery(ctx, buildTranslateHandoff(prefix, text));
}

async function buildOcrTextActions(ctx: Context, prefix: string, text: string) {
  return [
    {
      Name: await t(ctx, "action_copy_text"),
      IsDefault: true,
      Action: async (copyCtx: Context) => {
        await api.Copy(copyCtx, { type: "text", text });
      },
    },
    {
      Name: await t(ctx, "action_translate_text"),
      Action: async (translateCtx: Context) => {
        await openTranslation(translateCtx, prefix, text);
      },
    },
  ];
}

async function describeOcrFailure(ctx: Context, error: unknown) {
  const rawMessage = error instanceof Error ? error.message : String(error);
  await api.Log(
    ctx,
    "Error",
    error instanceof Error ? error.stack || error.message : rawMessage,
  );
  if (error instanceof PlatformUnsupportedError) {
    return {
      title: await resolveI18nMessage(
        ctx,
        error.i18nKey,
        error.i18nParams,
        rawMessage,
      ),
      subtitle: undefined,
      rawMessage,
    };
  }
  return {
    title: await t(ctx, "result_failed"),
    subtitle:
      error instanceof I18nError
        ? await resolveI18nMessage(ctx, error.key, error.params, rawMessage)
        : rawMessage,
    rawMessage,
  };
}

async function runWorkflow(
  ctx: Context,
  actionContext: ActionContext,
  source: "capture" | "clipboard" | "file" | "selection",
  translate: boolean,
  filePath?: string,
  automaticSettings?: PluginSettings,
): Promise<void> {
  // ShowApp 会切走当前的图片选择查询，选择流程应就地更新结果。
  const isSelection = source === "selection";
  let ownsCaptureWorkflow = false;
  if (source === "capture") {
    if (captureWorkflowInProgress) {
      await api.Log(
        ctx,
        "Warning",
        "Ignored duplicate screenshot workflow while another capture is still running.",
      );
      return;
    }
    captureWorkflowInProgress = true;
    ownsCaptureWorkflow = true;
  }

  const settings = automaticSettings ?? (await loadSettings(api, ctx));
  const shouldTranslate = translate || settings.autoTranslateAfterOcr;
  const provider = settings.defaultOcrProvider;

  try {
    // Long-running work updates the existing Wox result instead of returning
    // a new result list, which keeps keyboard focus and action state stable.
    const started = await updateStatus(
      ctx,
      actionContext.ResultId,
      source === "capture"
        ? await t(ctx, "result_capture_processing")
        : source === "clipboard"
          ? await t(ctx, "result_clipboard_processing")
          : await t(ctx, "result_processing"),
    );
    if (isSelection && !started) return;

    const image = await resolveImage(
      ctx,
      isSelection ? "file" : source,
      settings,
      settings.skipConfirmAfterSelection,
      filePath,
    );
    if (!image) {
      // A null image means a normal user cancellation or empty clipboard.
      const title =
        source === "clipboard"
          ? await t(ctx, "result_no_clipboard_image")
          : await t(ctx, "result_cancelled");
      await updateStatus(ctx, actionContext.ResultId, title);
      if (!isSelection) await api.ShowApp(ctx);
      return;
    }

    const processingTitle = await t(ctx, "result_processing");
    const processing = await updateStatus(
      ctx,
      actionContext.ResultId,
      processingTitle,
      image.path,
    );
    if (isSelection && !processing) return;
    const ocr = await recognizeImage(settings, provider, image);
    const displayName = await resolveI18nMessage(
      ctx,
      ocr.providerI18nKey,
      ocr.providerI18nParams,
      ocr.providerName,
    );
    if (ocr.text === "") {
      // Empty OCR is a valid provider response, not an exception.
      await updateStatus(
        ctx,
        actionContext.ResultId,
        await t(ctx, "result_empty"),
        displayName,
      );
      if (!isSelection) await api.ShowApp(ctx);
      return;
    }

    if (shouldTranslate) {
      if (
        isSelection &&
        !(await updateStatus(
          ctx,
          actionContext.ResultId,
          processingTitle,
          image.path,
        ))
      ) {
        return;
      }
      await openTranslation(ctx, settings.translateQueryPrefix, ocr.text);
      if (!isSelection) await api.ShowApp(ctx);
      return;
    }

    if (!isSelection) await api.ShowApp(ctx);
    await api.UpdateResult(ctx, {
      Id: actionContext.ResultId,
      Title: ocr.text,
      SubTitle: `${displayName} | ${image.path}`,
      Icon: PLUGIN_ICON,
      Preview: {
        PreviewType: "markdown",
        PreviewData: [
          `# ${await t(ctx, "preview_text")}`,
          "",
          ocr.text,
          "",
          `## ${await t(ctx, "preview_provider")}`,
          displayName,
          "",
          `## ${await t(ctx, "preview_source_image")}`,
          image.path,
        ].join("\n"),
        PreviewProperties: {},
      },
      Actions: await buildOcrTextActions(
        ctx,
        settings.translateQueryPrefix,
        ocr.text,
      ),
    } as UpdatableResult);
  } catch (error) {
    const { title, subtitle, rawMessage } = await describeOcrFailure(ctx, error);
    if (!isSelection) await api.ShowApp(ctx);
    await api.UpdateResult(ctx, {
      Id: actionContext.ResultId,
      Title: title,
      SubTitle: subtitle,
      Icon: PLUGIN_ICON,
      Preview: {
        PreviewType: "markdown",
        PreviewData: `# ${title}\n\n${subtitle || rawMessage}`,
        PreviewProperties: {},
      },
    } as UpdatableResult);
  } finally {
    if (ownsCaptureWorkflow) {
      captureWorkflowInProgress = false;
    }
  }
}

async function buildSelectedImageResult(
  ctx: Context,
  filePath: string,
): Promise<Result> {
  return {
    Title: basename(filePath),
    SubTitle: filePath,
    Icon: PLUGIN_ICON,
    Score: 100,
    Preview: {
      PreviewType: "image",
      PreviewData: `absolute:${filePath}`,
      PreviewProperties: {},
    },
    Actions: [
      {
        Name: await t(ctx, "action_recognize_selected_image"),
        IsDefault: true,
        PreventHideAfterAction: true,
        Action: async (actionCtx, actionContext) => {
          await runWorkflow(
            actionCtx,
            actionContext,
            "selection",
            false,
            filePath,
          );
        },
      },
      {
        Name: await t(ctx, "action_translate_selected_image"),
        PreventHideAfterAction: true,
        Action: async (actionCtx, actionContext) => {
          await runWorkflow(
            actionCtx,
            actionContext,
            "selection",
            true,
            filePath,
          );
        },
      },
    ],
  };
}

async function runBatchWorkflow(
  ctx: Context,
  actionContext: ActionContext,
  filePaths: string[],
  translate: boolean,
): Promise<void> {
  const settings = await loadSettings(api, ctx);
  const resultId = actionContext.ResultId;
  const recognizedTexts: string[] = [];
  const failures: string[] = [];
  for (const [index, filePath] of filePaths.entries()) {
    const progress = await resolveI18nMessage(
      ctx,
      "result_batch_processing",
      { current: String(index + 1), total: String(filePaths.length) },
      `Recognizing image ${index + 1}/${filePaths.length}`,
    );
    await updateStatus(ctx, resultId, progress, filePath);
    try {
      const image = resolveImageFile(filePath);
      const ocr = await recognizeImage(
        settings,
        settings.defaultOcrProvider,
        image,
      );
      if (ocr.text === "") {
        failures.push(`- ${filePath} — ${await t(ctx, "result_empty")}`);
      } else {
        recognizedTexts.push(ocr.text);
      }
    } catch (error) {
      const { title, subtitle } = await describeOcrFailure(ctx, error);
      failures.push(`- ${filePath} — ${subtitle ?? title}`);
    }
  }

  const text = recognizedTexts.join("\n\n");
  // 有失败时保留本页的逐图原因，用户仍可从结果翻译已识别的文字。
  if (failures.length === 0 && (translate || settings.autoTranslateAfterOcr)) {
    await openTranslation(ctx, settings.translateQueryPrefix, text);
    return;
  }

  const summary = await resolveI18nMessage(
    ctx,
    "result_batch_summary",
    {
      success: String(recognizedTexts.length),
      failed: String(failures.length),
    },
    `${recognizedTexts.length} recognized, ${failures.length} failed`,
  );
  const preview = text ? [`# ${await t(ctx, "preview_text")}`, "", text] : [];
  if (failures.length > 0) {
    preview.push("", `## ${await t(ctx, "result_failed")}`, "", ...failures);
  }
  const actions = text
    ? await buildOcrTextActions(ctx, settings.translateQueryPrefix, text)
    : [];
  await api.UpdateResult(ctx, {
    Id: resultId,
    Title: text || (await t(ctx, "result_batch_no_text")),
    SubTitle: summary,
    Icon: PLUGIN_ICON,
    Preview: {
      PreviewType: "markdown",
      PreviewData: preview.join("\n"),
      PreviewProperties: {},
    },
    Actions: actions,
  } as UpdatableResult);
}

async function buildBatchResult(
  ctx: Context,
  filePaths: string[],
): Promise<Result> {
  const title = await t(ctx, "action_recognize_selected_images");
  return {
    Title: title,
    SubTitle: await resolveI18nMessage(
      ctx,
      "result_selected_images_count",
      { count: String(filePaths.length) },
      `${filePaths.length} images`,
    ),
    Icon: PLUGIN_ICON,
    Score: 99,
    Actions: [
      {
        Name: title,
        IsDefault: true,
        PreventHideAfterAction: true,
        Action: async (actionCtx, actionContext) => {
          await runBatchWorkflow(actionCtx, actionContext, filePaths, false);
        },
      },
      {
        Name: await t(ctx, "action_translate_selected_images"),
        PreventHideAfterAction: true,
        Action: async (actionCtx, actionContext) => {
          await runBatchWorkflow(actionCtx, actionContext, filePaths, true);
        },
      },
    ],
  };
}

function autoRunKey(
  query: Query,
  source: "capture" | "clipboard" | "file",
  translate: boolean,
  filePath?: string,
): string {
  return [
    query.Type,
    query.TriggerKeyword,
    query.Search.trim().toLowerCase(),
    source,
    translate ? "translate" : "ocr",
    filePath || "",
  ].join("|");
}

function queueAutoRun(
  ctx: Context,
  resultId: string,
  key: string,
  source: "capture" | "clipboard" | "file",
  translate: boolean,
  filePath?: string,
): void {
  if (runningAutoRuns.get(key)) {
    return;
  }

  runningAutoRuns.set(key, resultId);
  // Defer execution until Wox has rendered the placeholder result we update.
  setTimeout(() => {
    void runWorkflow(
      ctx,
      {
        ResultId: resultId,
        ResultActionId: "auto_run",
        ContextData: {},
      },
      source,
      translate,
      filePath,
    ).finally(() => {
      // Keep the key briefly to absorb duplicate query refreshes from Wox.
      setTimeout(() => {
        if (runningAutoRuns.get(key) === resultId) {
          runningAutoRuns.delete(key);
        }
      }, 1500);
    });
  }, 0);
}

async function querySelectedImages(
  ctx: Context,
  query: Query,
): Promise<Result[]> {
  if (query.Selection.Type !== "file") return [];
  const filePaths = query.Selection.FilePaths.filter((filePath) =>
    IMAGE_FILE_EXTENSIONS.has(extname(filePath).toLowerCase()),
  );
  if (filePaths.length === 0) return [];

  const results = await Promise.all(
    filePaths.map((filePath) => buildSelectedImageResult(ctx, filePath)),
  );
  if (filePaths.length > 1) {
    results.push(await buildBatchResult(ctx, filePaths));
    return results;
  }
  if (query.Selection.FilePaths.length !== 1) return results;

  const settings = await loadSettings(api, ctx);
  if (!settings.autoRecognizeSelectedImage || !isLocalOcrProvider(settings)) {
    return results;
  }

  const resultId = `selected-image:${query.Id}`;
  const pendingResult: Result = {
    ...results[0],
    Id: resultId,
    SubTitle: await t(ctx, "result_auto_running"),
    Actions: [],
  };
  if (!(await api.PushResults(ctx, query, [pendingResult]))) return [];

  // 宿主已接收占位结果，识别可以在查询返回后更新它。
  setTimeout(() => {
    void runWorkflow(
      ctx,
      { ResultId: resultId, ResultActionId: "auto_run", ContextData: {} },
      "selection",
      false,
      filePaths[0],
      settings,
    ).catch((error: unknown) =>
      api.Log(
        ctx,
        "Error",
        error instanceof Error ? error.stack || error.message : String(error),
      ),
    );
  }, 0);
  return [];
}

export const plugin: Plugin = {
  init: async (ctx: Context, initParams: PluginInitParams) => {
    api = initParams.API;
    pluginDirectory = initParams.PluginDirectory;
    screenshotProvider = createScreenshotProvider(pluginDirectory, api);
    clipboardImageProvider = createClipboardImageProvider(pluginDirectory);
    await api.Log(
      ctx,
      "Info",
      `Screenshot OCR initialized from ${pluginDirectory}`,
    );
  },

  query: async (ctx: Context, query: Query): Promise<Result[]> => {
    if (query.Type === "selection") return querySelectedImages(ctx, query);
    const command = parseCommand(query.Search);
    if (command.kind === "help") {
      return [await buildHelpResult(ctx)];
    }
    if (command.kind === "unknown") {
      return [
        await buildUnknownResult(
          ctx,
          command.i18nKey,
          command.i18nParams,
          command.fallbackMessage,
        ),
      ];
    }
    const settings = await loadSettings(api, ctx);
    if (
      query.Type === "input" &&
      (command.autoRun || settings.autoExecuteCommands)
    ) {
      const key = autoRunKey(
        query,
        command.source,
        command.translate,
        command.filePath,
      );
      const resultId = runningAutoRuns.get(key) || `auto-run:${query.Id}`;
      queueAutoRun(
        ctx,
        resultId,
        key,
        command.source,
        command.translate,
        command.filePath,
      );
      return [
        await buildAutoRunResult(
          ctx,
          resultId,
          command.source,
          command.translate,
          command.filePath,
        ),
      ];
    }
    return [
      await buildImageCommandResult(
        ctx,
        command.source,
        command.translate,
        command.filePath,
      ),
    ];
  },
};

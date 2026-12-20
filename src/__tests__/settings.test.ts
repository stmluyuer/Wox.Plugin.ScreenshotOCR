import {
  loadSettings,
  normalizeScreenshotCaptureMethod,
  parseProviderRows,
  parsePresets,
  isLocalOcrProvider,
} from "../settings";
import { SettingsPage } from "../settings-page";
import { options } from "../recognition";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const manifest: {
  SettingDefinitions: { Value: { Key?: string; DefaultValue?: string } }[];
} = JSON.parse(readFileSync(join(__dirname, "../../plugin.json"), "utf8"));

const defaults = Object.fromEntries(
  manifest.SettingDefinitions.flatMap(({ Value }) =>
    Value.Key ? [[Value.Key, Value.DefaultValue]] : [],
  ),
);
function read(values: Record<string, string> = {}) {
  // Wox 先读取已保存设置，缺失时才使用当前安装的清单默认值。
  return loadSettings(
    {
      GetSetting: async (_ctx: unknown, key: string) =>
        values[key] ?? defaults[key] ?? "",
    } as never,
    {} as never,
  );
}

describe("settings", () => {
  test("new installs do not implicitly send images or recognized text", async () => {
    const settings = await read();
    expect(settings).toMatchObject({
      defaultOcrProvider:
        process.platform === "win32" ? "windows_app_sdk" : "offline",
      defaultCommand: "capture",
      autoTranslateAfterOcr: false,
      autoExecuteCommands: false,
      autoRecognizeSelection: false,
      historyMode: "off",
      historyLimit: 50,
      historyDays: 30,
      providerRows: [],
      presets: [],
      presetErrors: [],
    });
    expect(normalizeScreenshotCaptureMethod("bad")).toBe("wox");
    expect(normalizeScreenshotCaptureMethod("builtin")).toBe("builtin");
  });

  test("shared plugin ID does not activate 0.1.x settings or dispatch text", async () => {
    const row = { provider: "llm", baseUrl: "http://localhost:8080" };
    const settings = await read({
      default_command: "translate",
      ocr_service_type: "llm",
      default_ocr_provider: "llm",
      default_free_ocr_provider: "wechat_qq",
      ocr_provider_table: JSON.stringify([row]),
      screenshot_capture_method: "builtin",
      skip_confirm_after_selection: "false",
      request_timeout_ms: "28000",
      translate_query_prefix: "other -ja",
      auto_translate_after_ocr: "true",
      auto_execute_commands: "true",
      auto_recognize_selected_image: "true",
    });
    expect(settings).toEqual(await read());
    const bridge = { provider: "bridge_2", command: "ocr.exe" };
    const configured = await read({
      ocr3_engine: "bridge_2",
      ocr3_external_services: JSON.stringify([bridge]),
      ocr3_default_action: "copy",
      ocr3_capture_backend: "builtin",
      ocr3_recognize_on_release: "false",
      ocr3_timeout_ms: "28000",
      ocr3_handoff_prefix: "other -ja",
      ocr3_auto_handoff: "true",
      ocr3_run_complete_commands: "true",
      ocr3_recognize_pasted_image: "true",
    });
    expect(configured).toMatchObject({
      defaultCommand: "copy",
      defaultOcrProvider: "bridge_2",
      providerRows: [bridge],
      screenshotCaptureMethod: "builtin",
      skipConfirmAfterSelection: false,
      requestTimeoutMs: 28000,
      translateQueryPrefix: "other -ja",
      autoTranslateAfterOcr: true,
      autoExecuteCommands: true,
      autoRecognizeSelection: true,
    });
    expect(isLocalOcrProvider(configured)).toBe(false);
  });

  test("non-Windows does not silently switch a local configuration to a vision service", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      expect((await read()).defaultOcrProvider).toBe("offline");
      expect(
        (await read({ ocr_service_type: "free" })).defaultOcrProvider,
      ).not.toBe("llm");
      expect((await read({ ocr3_engine: "llm" })).defaultOcrProvider).toBe(
        "llm",
      );
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  test("history opt-in and invalid ranges", async () => {
    expect(
      await read({
        ocr3_history_mode: "images",
        ocr3_history_days: "0",
        ocr3_history_limit: "1001",
      }),
    ).toMatchObject({
      historyMode: "images",
      historyDays: 0,
      historyLimit: 1000,
    });
    expect(
      await read({
        ocr3_history_mode: "bad",
        ocr3_history_days: "-1",
        ocr3_history_limit: "0",
        ocr3_timeout_ms: "x",
      }),
    ).toMatchObject({
      historyMode: "off",
      historyDays: 30,
      historyLimit: 50,
      requestTimeoutMs: 15000,
    });
  });

  test("only accepts supported services and rejects malformed rows without logging them", () => {
    const rows = [
      { name: "Local vision", provider: "llm" },
      { provider: "bridge", command: "example" },
    ];
    expect(
      parseProviderRows(
        JSON.stringify([
          ...rows,
          { provider: "snipping_tool", command: "ocr.exe" },
          { provider: "llm", model: 12 },
          null,
        ]),
      ),
    ).toEqual(rows);
    expect(parseProviderRows("not JSON")).toEqual([]);
  });

  test("rejects reserved, duplicate, malformed or invalid presets without falling back to another action", () => {
    const input = { name: "Game", source: "capture" };
    const rows = [
      { ...input, command: "game", action: "copy" },
      { ...input, command: "GAME", action: "handoff" },
      { ...input, command: "tr" },
      { ...input, command: "retry" },
      { ...input, command: "result" },
      { ...input, command: "bad preset" },
      { ...input, command: "invalid", action: "invalid" },
      {
        ...input,
        command: "ok",
        engine: "default",
        action: "default",
        skipConfirm: "false",
      },
    ];
    expect(parsePresets(JSON.stringify(rows))).toEqual({
      presets: [{ ...input, command: "ok", skipConfirm: false }],
      presetErrors: ["1", "2", "3", "4", "5", "6", "7"],
    });
    expect(parsePresets("{}").presetErrors).toHaveLength(1);
  });

  test("preset target and layout inherit independently without enabling an action", async () => {
    const base = { name: "Read", source: "clipboard" };
    const settings = await read({
      ocr3_handoff_prefix: "other /once",
      ocr3_translation_layout: "keep",
      ocr3_presets: JSON.stringify([
        { ...base, command: "old" },
        {
          ...base,
          command: "jp",
          translateQueryPrefix: "  tr /read /ja:zh  ",
          translationLayout: "default",
        },
        {
          ...base,
          command: "novel",
          translateQueryPrefix: " ",
          translationLayout: "paragraphs",
        },
        { ...base, command: "comic", translationLayout: "auto" },
      ]),
    });
    expect(settings.presetErrors).toEqual([]);
    expect(settings.presets[0]).toEqual({ ...base, command: "old" });
    expect(
      settings.presets.map((preset) => {
        const resolved = options(settings, preset);
        return [resolved.translateQueryPrefix, resolved.translationLayout];
      }),
    ).toEqual([
      ["other /once", "keep"],
      ["tr /read /ja:zh", "keep"],
      ["other /once", "paragraphs"],
      ["other /once", "auto"],
    ]);
    expect(settings.presets.every((preset) => !preset.action)).toBe(true);
  });

  test("invalid overrides disable the row instead of sending to the global target", () => {
    const invalid = [
      { translateQueryPrefix: ["tr"] },
      { translateQueryPrefix: "OCR copy" },
      { translateQueryPrefix: "截图识别 tr" },
      { translateQueryPrefix: "other\nocr" },
      { translateQueryPrefix: "tr /help" },
      { translateQueryPrefix: "tr /ja:auto" },
      { translationLayout: "unknown" },
    ];
    const rows = invalid.map((fields, index) => ({
      name: "Reject",
      source: "clipboard",
      action: "handoff",
      command: "preset" + index,
      ...fields,
    }));
    expect(parsePresets(JSON.stringify(rows))).toEqual({
      presets: [],
      presetErrors: rows.map((_, i) => String(i + 1)),
    });
  });

  test("the preset editor keeps handoff overrides inside its collapsed group", () => {
    const page = new SettingsPage("");
    page.initialize({}, "presets");
    expect(page.definition("ocr3_presets")).toMatchObject({
      Value: {
        Groups: [{ Key: "overrides", CollapsedByDefault: true }],
        Columns: expect.arrayContaining(
          ["translateQueryPrefix", "translationLayout"].map((Key) =>
            expect.objectContaining({
              Key,
              HideInTable: true,
              Group: "overrides",
            }),
          ),
        ),
      },
    });
  });
});

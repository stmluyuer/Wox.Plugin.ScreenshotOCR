import {
  loadSettings,
  normalizeScreenshotCaptureMethod,
  parseProviderRows,
  parsePresets,
  isLocalOcrProvider,
} from "../settings";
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
      ocr_engine: "bridge_2",
      external_services: JSON.stringify([bridge]),
      default_action: "copy",
      capture_backend: "builtin",
      recognize_on_release: "false",
      ocr_timeout_ms: "28000",
      handoff_prefix: "other -ja",
      auto_handoff: "true",
      run_complete_commands: "true",
      recognize_pasted_image: "true",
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
      expect((await read({ ocr_engine: "llm" })).defaultOcrProvider).toBe(
        "llm",
      );
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  test("history opt-in and invalid ranges", async () => {
    expect(
      await read({
        history_mode: "images",
        history_days: "0",
        history_limit: "1001",
      }),
    ).toMatchObject({
      historyMode: "images",
      historyDays: 0,
      historyLimit: 1000,
    });
    expect(
      await read({
        history_mode: "bad",
        history_days: "-1",
        history_limit: "0",
        ocr_timeout_ms: "x",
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
});

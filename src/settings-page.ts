import type { PublicAPI } from "@wox-launcher/wox-plugin";
import advanced from "./advanced-settings.json";
import {
  configuredBridges,
  engineSelection,
  parseProviderRows,
} from "./settings";

type Definition = ReturnType<Parameters<PublicAPI["OnGetDynamicSetting"]>[1]>;
// Wox 2.5.1/2.5.2 用空对象隐藏占位项；Node 宿主不接受 null，旧 SDK 未声明此返回值。
const hidden = {} as Definition;
const label = (name: string): Definition => ({
  Type: "label",
  Value: { Content: "i18n:" + name },
  DisabledInPlatforms: [],
  IsPlatformSpecific: false,
});

const fields = new Map(
  Object.entries(advanced).flatMap(([section, definitions]) =>
    definitions.map((field) => [field.Value.Key, { section, field }] as const),
  ),
);

export class SettingsPage {
  private values: Record<string, string> = {};
  private bridges = new Set<string>();
  constructor(private readonly modelsRoot: string) {}

  initialize(values: Record<string, string>, section: string) {
    this.update("settings_section", section);
    for (const [key, value] of Object.entries(values)) this.update(key, value);
  }

  update(key: string, value: string) {
    if (key === "ocr_provider_table") {
      // 只判断旧桥接是否有命令，不持有或返回服务密钥、地址和程序路径。
      this.bridges = configuredBridges(parseProviderRows(value));
    } else if (
      [
        "settings_section",
        "history_mode",
        "ocr_engine",
        "windows_language",
        "ocr_service_type",
        "default_free_ocr_provider",
        "default_ocr_provider",
      ].includes(key) ||
      fields.get(key)?.field.Type === "select"
    ) {
      this.values[key] = value.trim();
    }
  }

  private engineStatus(): Definition {
    const { defaultOcrProvider, allowSystemFallback, bridgeFallback } =
      engineSelection(this.values, this.bridges, this.modelsRoot);
    const automatic =
      !this.values.ocr_engine || this.values.ocr_engine === "default";
    if (
      bridgeFallback &&
      ["wechat_qq", "snipping_tool"].includes(defaultOcrProvider)
    )
      return label("engine_active_windows_app_sdk");
    if (!automatic) return hidden;
    return label(
      "engine_active_" +
        (defaultOcrProvider === "paddle_v6" && !allowSystemFallback
          ? "v6_only"
          : defaultOcrProvider),
    );
  }

  definition(key: string): Definition {
    if (key === "engine_status") return this.engineStatus();
    const item = fields.get(key);
    if (!item || item.section !== this.values.settings_section) return hidden;
    const { field, section } = item;
    // 宿主先按平台筛占位项，再请求动态定义，不会再次筛选返回值。
    if (
      "DisabledInPlatforms" in field &&
      field.DisabledInPlatforms?.includes(process.platform)
    )
      return hidden;
    if (
      section === "history" &&
      !["text", "images"].includes(this.values.history_mode)
    )
      return key === "history_limit" ? label("hint_history_disabled") : hidden;

    const { Value } = field;
    const definition: Definition = {
      Type: field.Type as Definition["Type"],
      Value,
      DisabledInPlatforms: [],
      IsPlatformSpecific: false,
    };
    // 动态占位项在 Wox 中的默认值是空串，优先于返回定义里的 DefaultValue。
    // 仅在无保存值时给空串匹配默认选项；不写回，用户再次选择时仍沿用原键和原值。
    if (!this.values[key] && "Options" in Value && Value.Options) {
      const Options = Value.Options.map((option) =>
        option.Value === Value.DefaultValue ? { ...option, Value: "" } : option,
      );
      definition.Value = { ...Value, Options };
    }
    return definition;
  }
}

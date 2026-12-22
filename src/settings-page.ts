import type { PublicAPI } from "@wox-launcher/wox-plugin";
import advanced from "./advanced-settings.json";
import { hasModels, modelKeys } from "./engines/models";
import { engineSelection } from "./settings";

export const modelActionKey = "ocr3_model_action";
type Definition = ReturnType<Parameters<PublicAPI["OnGetDynamicSetting"]>[1]>;
// Wox 2.5.2 用空对象隐藏占位项；Node 宿主不接受 null，旧 SDK 未声明此返回值。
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
  constructor(private readonly modelsRoot: string) {}

  initialize(values: Record<string, string>, section: string) {
    this.update("ocr3_settings_section", section);
    for (const [key, value] of Object.entries(values)) this.update(key, value);
  }

  update(key: string, value: string) {
    // 只缓存影响展示的选项，服务表、密钥和命令路径不进入页面状态。
    if (
      [
        "ocr3_settings_section",
        "ocr3_history_mode",
        "ocr3_engine",
        "ocr3_windows_language",
      ].includes(key) ||
      fields.get(key)?.field.Type === "select"
    ) {
      this.values[key] = value.trim();
    }
  }

  private engineStatus(): Definition {
    const { defaultOcrProvider, automatic } = engineSelection(
      this.values,
      this.modelsRoot,
    );
    return automatic ? label("engine_active_" + defaultOcrProvider) : hidden;
  }

  private modelActions(): Definition {
    if (process.platform !== "win32") return hidden;
    return {
      Type: "select",
      Value: {
        Key: modelActionKey,
        Label: "i18n:field_local_models",
        Tooltip: "i18n:hint_local_models",
        DefaultValue: "",
        Options: [
          { Value: "", Label: "i18n:model_choose" },
          ...modelKeys.map((key) => {
            const operation = hasModels(this.modelsRoot, key)
              ? "repair"
              : "install";
            return { Value: key, Label: `i18n:model_${operation}_${key}` };
          }),
          { Value: "status", Label: "i18n:model_status" },
        ],
      },
      DisabledInPlatforms: [],
      IsPlatformSpecific: false,
    };
  }

  definition(key: string): Definition {
    if (key === "ocr3_engine_status") return this.engineStatus();
    if (key === modelActionKey) return this.modelActions();
    const item = fields.get(key);
    if (!item || item.section !== this.values.ocr3_settings_section)
      return hidden;
    const { field, section } = item;
    // 宿主先按平台筛占位项，再请求动态定义，不会再次筛选返回值。
    if (
      "DisabledInPlatforms" in field &&
      field.DisabledInPlatforms?.includes(process.platform)
    )
      return hidden;
    if (
      section === "history" &&
      !["text", "images"].includes(this.values.ocr3_history_mode)
    )
      return key === "ocr3_history_limit"
        ? label("hint_history_disabled")
        : hidden;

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

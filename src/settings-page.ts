import type { PublicAPI } from "@wox-launcher/wox-plugin";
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

export class SettingsPage {
  private readonly values: Record<string, string> = {};
  constructor(private readonly modelsRoot: string) {}

  initialize(values: Record<string, string>) {
    // 启动读取与变更通知可能交错，不能用较早的快照覆盖刚选的引擎。
    for (const key of ["ocr3_engine", "ocr3_windows_language"]) {
      this.values[key] ??= values[key] ?? "";
    }
  }

  update(key: string, value: string) {
    if (key === "ocr3_engine" || key === "ocr3_windows_language")
      this.values[key] = value.trim();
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
    return hidden;
  }
}

import type {
  ActionContext,
  Context,
  PluginInitParams,
  PublicAPI,
  Query,
  Result,
} from "@wox-launcher/wox-plugin";
import { isAbsolute } from "node:path";
import { buildTranslateHandoff, handoffBase } from "./commands";
import { I18nError, type CapturedImage } from "./types";
import { engineMessages } from "./engines/messages";

const LUX_ID = "263fa95c-db99-4dc8-be68-784b5ae421f8";
interface Metadata {
  Installed: boolean;
  Enabled: boolean;
  Ready?: boolean;
  Version?: string;
  TriggerKeywords: string[];
}
// 未知版本仍使用普通查询；不探测服务、不向目标重复发送识别文字。
function luxProtocol(version?: string) {
  const match = /^v?(\d+)\.(\d+)\.\d+(?:\+[\w.-]+)?$/.exec(version || "");
  if (!match) return "unknown";
  // 1.1 是正式编号的起点。内部 2.0 未实现正文分隔；仍保留对 2.1+ 联调包的支持。
  const major = Number(match[1]), minor = Number(match[2]);
  return major > 2 || ((major === 1 || major === 2) && minor >= 1)
    ? "enhanced"
    : "legacy";
}

function ocrMarker(rect?: CapturedImage["desktopRect"]) {
  // 与接收端 /ocr:x,y,w,h 的范围一致。缺少可信选区时仍要隔开指令与正文。
  if (
    rect?.length === 4 &&
    rect.every(Number.isSafeInteger) &&
    Math.abs(rect[0]) <= 9999999 &&
    Math.abs(rect[1]) <= 9999999 &&
    rect[2] > 0 &&
    rect[2] <= 999999 &&
    rect[3] > 0 &&
    rect[3] <= 999999
  )
    return " /ocr:" + rect.join(",");
  return " /ocr";
}

interface ExtraAPI {
  GetDataFolder(
    ctx: Context,
    options: object,
  ): Promise<{ Success: boolean; Path: string }>;
  GetPluginInfo(ctx: Context, options: { PluginId: string }): Promise<Metadata>;
  GetTriggerKeywords(
    ctx: Context,
    options: object,
  ): Promise<{ TriggerKeywords: string[] }>;
  ShowToastMsg(
    ctx: Context,
    options: { Message: string },
  ): Promise<{ Success: boolean }>;
}
const messages: Record<string, [string, string]> = {
  ...engineMessages,
  empty: [
    "未识别到文字。可换引擎或关闭预处理后重试。",
    "No text found. Try another engine or disable preprocessing.",
  ],
  error_windows_capture_failed: [
    "无法使用内置选区窗口。",
    "Could not use the built-in selector.",
  ],
  error_clipboard_read_failed: [
    "无法读取剪贴板图片。",
    "Could not read the clipboard image.",
  ],
  error_wox_screenshot_failed: [
    "Wox 截图未返回可读取的图片。",
    "Wox did not return a readable screenshot.",
  ],
  error_builtin_capture_platform_unsupported: [
    "内置选区窗口仅支持 Windows。",
    "The built-in selector requires Windows.",
  ],
  error_clipboard_platform_unsupported: [
    "请直接在 Wox 中粘贴或拖入图片。",
    "Paste or drop the image into Wox instead.",
  ],
  noClipboard: ["剪贴板里没有图片。", "No image in the clipboard."],
  badTarget: [
    "目标命令无效或指回了截图 OCR，请检查查询前缀。",
    "Check the target prefix. It must not lead back to Screenshot OCR.",
  ],
  noTarget: [
    "LuxTranslate 未就绪或触发词不匹配，已保留原文。",
    "LuxTranslate is unavailable or its keyword differs. Text kept.",
  ],
  sendFailed: [
    "未能发起查询。用 ocr last 复制或重新发送。",
    "Could not open the query. Use ocr last to copy or retry.",
  ],
  showFailed: [
    "已保留文字。输入 ocr last 查看。",
    "Text kept. Open ocr last to view it.",
  ],
  copyFailed: [
    "复制请求失败。用 ocr last 重试。",
    "Copy request failed. Retry from ocr last.",
  ],
  historyFailed: [
    "无法读写 OCR 历史，请检查本地存储。",
    "Cannot read or write OCR history. Check local storage.",
  ],
  previewFailed: [
    "无法生成定位图，显示原图。",
    "Could not mark this image. Showing the original.",
  ],
  superseded: [
    "当前查询已变化。用 ocr last 查看已识别的文字。",
    "The active query changed. Use ocr last to retrieve your text.",
  ],
};

export type Words = (cn: string, en: string) => string;
export const icon = {
  ImageType: "relative",
  ImageData: "images/app.svg",
} as const;
export function sessionID(ctx: Context, query?: Query) {
  return (
    ctx.Values?.SessionId ||
    (query as (Query & { SessionId?: string }) | undefined)?.SessionId ||
    ""
  );
}
export class Host {
  readonly api: PublicAPI & ExtraAPI;
  readonly directory: string;
  zh = false;
  trigger = "ocr";
  aliases = ["ocr", "截图识别"];
  constructor(params: PluginInitParams) {
    // 2.5.2 的 Node 宿主已提供这些方法，当前 SDK 的声明尚未补齐。
    this.api = params.API as PublicAPI & ExtraAPI;
    this.directory = params.PluginDirectory;
  }
  say: Words = (cn, en) => (this.zh ? cn : en);
  message = (key: string) => {
    const pair = Object.prototype.hasOwnProperty.call(messages, key)
      ? messages[key]
      : messages.engine_failed;
    return this.say(pair[0], pair[1]);
  };
  async init(ctx: Context) {
    const [, list, data] = await Promise.all([
      this.language(ctx),
      this.api
        .GetTriggerKeywords(ctx, {})
        .catch(() => ({ TriggerKeywords: [] })),
      this.api.GetDataFolder(ctx, {}),
    ]);
    const keywords = list.TriggerKeywords.filter((k) => k && k !== "*");
    if (keywords.length) {
      this.trigger = keywords[0];
      this.aliases.push(...keywords);
    }
    // 仅使用宿主分配的数据根目录，故障时不能改在旧版目录写入或清理。
    if (!data.Success || !data.Path || !isAbsolute(data.Path))
      throw new Error("Wox plugin data folder unavailable");
    return data.Path;
  }
  async language(ctx: Context) {
    try {
      this.zh = (await this.api.GetTranslation(ctx, "ux_locale")) === "zh";
    } catch {
      this.zh = false;
    }
  }
  async notify(ctx: Context, message: string) {
    try {
      if ((await this.api.ShowToastMsg(ctx, { Message: message }))?.Success)
        return;
    } catch {
      /* 弹层不可用时改用系统通知。 */
    }
    try {
      await this.api.Notify(ctx, message);
    } catch {
      /* 非关键提示不得触发第二次交付。 */
    }
  }
  async update(ctx: Context, id: string, row: Partial<Result>) {
    if (!id) return false;
    try {
      return await this.api.UpdateResult(ctx, { ...row, Id: id });
    } catch {
      return false;
    }
  }
  async stillVisible(ctx: Context, id: string) {
    // 让宿主同时校验 SessionId、QueryId 和行是否还在；仅看窗口可见性会误改新查询。
    return (await this.api.IsVisible(ctx)) && (await this.update(ctx, id, {}));
  }
  async copy(ctx: Context, text: string) {
    if (!text.trim()) throw new I18nError("empty");
    try {
      await this.api.Copy(ctx, { type: "text", text });
    } catch {
      throw new I18nError("copyFailed");
    }
  }
  async go(ctx: Context, route: string) {
    await this.api.ChangeQuery(ctx, {
      QueryType: "input",
      QueryText: this.trigger + " " + route,
    });
  }
  async handoff(
    ctx: Context,
    prefix: string,
    text: string,
    allowed: () => Promise<boolean>,
    {
      luxRef,
      desktopRect,
    }: {
      luxRef?: string;
      desktopRect?: CapturedImage["desktopRect"];
    } = {},
  ) {
    // 补框的收件人固定为 LuxTranslate，不能借用用户日常配置的其他目标。
    const base = handoffBase(luxRef ? "tr" : prefix);
    if (!base) throw new I18nError("badTarget");
    const keyword = base.split(" ", 1)[0];
    if (
      [...this.aliases, this.trigger].some(
        (k) => keyword.toLowerCase() === k.toLowerCase(),
      )
    )
      throw new I18nError("badTarget");
    // Wox 只能按插件 ID 查询安装状态，不能按任意关键词可靠推断收件人。
    let target = base;
    let protocol: ReturnType<typeof luxProtocol> = "unknown";
    if (keyword.toLowerCase() === "tr") {
      const info = await this.api.GetPluginInfo(ctx, { PluginId: LUX_ID });
      const actual = info.TriggerKeywords?.find(
        (k) => k.toLowerCase() === keyword.toLowerCase(),
      );
      if (!info.Installed || !info.Enabled || info.Ready === false || !actual)
        throw new I18nError("noTarget");
      // Wox 的触发词匹配区分大小写。只使用实际注册的拼写，避免正文落到全局搜索。
      protocol = luxProtocol(info.Version);
      // 老版本保留用户原来的字面量分隔符，但不允许发送配置里过期的选区。
      const route =
        protocol === "enhanced" || luxRef
          ? base
          : prefix.trim().replace(/ \/ocr:\S+$/i, " /ocr");
      target = actual + route.slice(keyword.length);
    }
    if (luxRef) {
      if (protocol !== "enhanced" || !/^[0-9a-f]{32}$/.test(luxRef))
        throw new I18nError("noTarget");
      target += " /ref:" + luxRef;
    } else if (protocol === "enhanced") {
      target += ocrMarker(desktopRect);
    }
    if (!(await allowed())) return false;
    // selection 请求在 2.5.x 的 Node 转发层不携带目标关键词，不能用它传递私有选区。
    await this.api.ChangeQuery(ctx, buildTranslateHandoff(target, text));
    if (
      protocol === "legacy" &&
      target.toLowerCase() === "tr" &&
      /^(?:history|his|--refresh|--config=\S+|ms|microsoft|youdao|yd|caiyun|cy|deepl|openai|claude|anthropic|deepseek|custom|llm|llm_custom|openai_compatible|(?:auto|[a-z]{2})?:[a-z]{2,4}|zh|en|ja|ko|ru|ar|auto|es|fr|de|it|pt)(?:\s|$)/i.test(
        text.trimStart(),
      )
    ) {
      await this.notify(
        ctx,
        this.say(
          "开头可能被目标当作指令。完整原文保留在 ocr last。",
          "The target may interpret the first word as a command. Full text is in ocr last.",
        ),
      );
    }
    return true;
  }
}

export type Handler = (ctx: Context, a: ActionContext) => Promise<void>;
export function action(
  host: Host,
  name: string,
  run: Handler,
  main = false,
  stay = true,
) {
  return {
    Name: name,
    IsDefault: main,
    PreventHideAfterAction: stay,
    Action: async (ctx: Context, a: ActionContext) => {
      try {
        await run(ctx, a);
      } catch (error) {
        await host.notify(
          ctx,
          host.message(
            error instanceof I18nError ? error.key : "engine_failed",
          ),
        );
      }
    },
  };
}

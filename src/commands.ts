import type {
  ImageSource,
  FinishAction,
  PluginSettings,
  Preset,
} from "./types";

export type OcrCommand =
  | { kind: "help" }
  | { kind: "last" | "history"; filter: string }
  | {
      kind: "image";
      source: ImageSource;
      action: FinishAction;
      autoRun: boolean;
      luxRef?: string;
      filePath?: string;
      preset?: Preset;
    }
  | { kind: "unknown"; reason: "path" | "unknown" | "preset" };

const actions = new Map<string, FinishAction>([
  ["tr", "handoff"],
  ["copy", "copy"],
  ["view", "view"],
]);
const sources = new Map<string, ImageSource>([
  ["capture", "capture"],
  ["clipboard", "clipboard"],
  ["cb", "clipboard"],
  ["file", "file"],
]);

// 包括内部恢复入口：预设名不能遮住系统命令，也不能被另一条流程误解释。
export const reservedCommands = new Set([
  ...sources.keys(),
  ...actions.keys(),
  "help",
  "last",
  "history",
  "result",
  "retry",
  "models",
  // 不把旧命令重新分配给可能外发的预设。
  "cap",
  "f",
  "translate",
  "ocr",
  "截图识别",
]);

export function parseCommand(
  search: string,
  settings?: PluginSettings,
): OcrCommand {
  // 结果筛选词不是命令，保留尾部的 !、--run 等字面值。
  const input = search.trim();
  const read = /^(last|history)(?:\s+([\s\S]*))?$/i.exec(input);
  if (read)
    return {
      kind: read[1].toLowerCase() === "last" ? "last" : "history",
      filter: read[2] || "",
    };

  // 补框只认完整的一次性命令，不能把文件名或普通查询里的同名片段当作回传指令。
  const reference = /^tr --lux-ref=([0-9a-f]{32}) --run$/.exec(input);
  if (reference)
    return {
      kind: "image",
      source: "capture",
      action: "handoff",
      autoRun: true,
      luxRef: reference[1],
    };

  const flag = /(?:^|\s)(?:--run|!)$/i.exec(input);
  const body = flag ? input.slice(0, flag.index).trimEnd() : input;
  if (!body || /^help$/i.test(body)) return { kind: "help" };
  const [, first, tail = ""] = /^(\S+)(?:\s+([\s\S]*))?$/.exec(body)!;
  const name = first.toLowerCase();
  const preset = settings?.presets.find((item) => item.command === name);
  let action = actions.get(name);
  let source = preset?.source ?? sources.get(name);
  let rest = tail;

  if (action) {
    if (rest) {
      const parts = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rest)!;
      source = sources.get(parts[1].toLowerCase());
      rest = parts[2] || "";
    } else {
      source = "capture";
    }
  }
  if (!source) return { kind: "unknown", reason: "unknown" };

  let filePath: string | undefined;
  if (source === "file") {
    // 仅移除路径外层的匹配引号；不要压缩文件名中的连续空格。
    const suffix = /\s+(tr|copy|view)$/i.exec(rest);
    if (suffix && !action) {
      action = actions.get(suffix[1].toLowerCase());
      rest = rest.slice(0, suffix.index);
    }
    const quote = rest[0];
    if (quote === '"' || quote === "'") {
      if (!rest.endsWith(quote) || rest.length < 3)
        return { kind: "unknown", reason: "path" };
      rest = rest.slice(1, -1);
    }
    if (!rest.trim()) return { kind: "unknown", reason: "path" };
    filePath = rest;
  } else if (rest) {
    const suffix = actions.get(rest.toLowerCase());
    if (!suffix || action)
      return { kind: "unknown", reason: preset ? "preset" : "unknown" };
    action = suffix;
  }

  // capture 本身就是“查看结果”的明确指令；缺省联动只对未指定动作的输入生效。
  const inherited = settings?.autoTranslateAfterOcr ? "handoff" : "view";
  return {
    kind: "image",
    source,
    action:
      action ??
      preset?.action ??
      (!preset && source === "capture" ? "view" : inherited),
    autoRun: Boolean(flag),
    ...(filePath ? { filePath } : {}),
    ...(preset ? { preset } : {}),
  };
}

// 逐字输入时，能解析不代表用户已经说完。单个动作还可以换来源，
// 单个来源或预设还可以换动作；即使只查看，外部引擎也可能已经拿到图片。
export function canAutoExecute(
  search: string,
  cmd: Extract<OcrCommand, { kind: "image" }>,
  settings: PluginSettings,
): boolean {
  if (!settings.autoExecuteCommands) return false;
  const input = search.trim();
  if (cmd.source !== "file") return /\s/.test(input);

  // 不能用路径当前恰好存在来推断已经输完。前置动作时等到引号闭合，
  // 后置动作时还要等到具体动作，不能用文件名末尾的 tr 等字样当作动作。
  const actionFirst = actions.has(input.split(/\s/, 1)[0].toLowerCase());
  return actionFirst
    ? /^\S+\s+\S+\s+(["'])[\s\S]+\1$/.test(input)
    : /^\S+\s+(["'])[\s\S]+\1\s+(?:tr|copy|view)$/i.test(input);
}

// 与 LuxTranslate 的翻译指令区对齐。页面操作与一次性 /ref 不属于目标配置。
function luxOption(token: string): boolean {
  return (
    /^\/(?:once|read|book|write|bar|panel|copy|9|35|pro|microsoft|youdao|caiyun|deepl|via:\S+)$/i.test(
      token,
    ) ||
    /^\/(?:(?:auto|zh|en|ja|ko|ru|ar|fr|de)?:)?(?:zh|en|ja|ko|ru|ar|fr|de)$/i.test(
      token,
    )
  );
}

export function handoffBase(prefix: string): string | undefined {
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(prefix)) return;
  const target = prefix.trim();
  const [keyword, ...args] = target.split(/ +/);
  if (!keyword || /\s/.test(keyword) || /^(?:ocr|截图识别|\*)$/i.test(keyword))
    return;
  if (keyword.toLowerCase() !== "tr") return target;
  // 配置里可以写分隔符，但其中的坐标不能跨截图复用。保留 /via 里标识的大小写。
  if (
    /^(?:\/ocr(?::-?\d+,-?\d+,\d+,\d+)?|\/text|--)$/i.test(
      args[args.length - 1],
    )
  )
    args.pop();
  if (args.every(luxOption)) return [keyword, ...args].join(" ");
  return;
}

export function buildTranslateQuery(prefix: string, text: string): string {
  return (prefix.trim() || "tr") + " " + text;
}

export function buildTranslateHandoff(prefix: string, text: string) {
  return {
    QueryType: "input" as const,
    QueryText: buildTranslateQuery(prefix, text),
  };
}

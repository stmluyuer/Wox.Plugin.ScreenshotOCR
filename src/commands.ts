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
  ["cap", "capture"],
  ["clipboard", "clipboard"],
  ["cb", "clipboard"],
  ["file", "file"],
  ["f", "file"],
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

export function buildTranslateQuery(prefix: string, text: string): string {
  return (prefix.trim() || "tr") + " " + text;
}

export function buildTranslateHandoff(prefix: string, text: string) {
  return {
    QueryType: "input" as const,
    QueryText: buildTranslateQuery(prefix, text),
  };
}

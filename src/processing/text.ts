import { allowDeclarationRepair, repairStructuredText } from "./repair";
import { isIP } from "node:net";
import type { OcrLine, TextMode } from "../types";
import { paragraphLayout } from "./layout";

function normalizeBreaks(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029\f]/g, "\n\n");
}

export function splitParagraphs(text: string): string[] {
  return paragraphLayout(normalizeBreaks(text), [], true).paragraphs.map(
    (p) => p.source,
  );
}

const eastAsianGap =
  /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、，。？！：；（）《》「」]) +(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー、，。？！：；（）《》「」])/gu;
function readable(line: string): string {
  // 消去 CJK 字符间 OCR 插入的空格，不拼接英文单词、数字或中英交界。
  return line
    .trim()
    .replace(/\s+/gu, " ")
    .replace(eastAsianGap, "$1")
    .replace(/ +([，。！？：；、])/gu, "$1");
}

export function formatText(
  text: string,
  mode: TextMode,
  lines: OcrLine[] = [],
): string {
  if (mode === "raw") return text;
  // 代码不做全半角、空白和标点改写；按平台无关的 LF 输出。
  if (mode === "code") return text.replace(/\r\n?/g, "\n");
  // 只用严格对齐的整行候选，避免外部引擎的行表不完整时截断原文。
  const edited = lines.some((line) => line.edited);
  if (edited && (mode === "corrected" || mode === "smart")) {
    // 人工校对高于自动字形和结构校正；仅重整未改行，保留每个原始换行符。
    const parts = text.split(/(\r\n|[\r\n\f\u2028\u2029])/);
    if (
      parts.length === lines.length * 2 - 1 &&
      lines.every((line, i) => line.text === parts[2 * i])
    ) {
      const declarations = allowDeclarationRepair(text);
      lines.forEach((line, i) => {
        if (!line.edited)
          parts[2 * i] = repairStructuredText(
            line.refined || line.text,
            declarations,
          );
      });
      text = parts.join("");
    }
  } else if (
    (mode === "smart" || mode === "corrected") &&
    lines.some((l) => l.refined) &&
    lines.map((l) => l.text).join("\n") === text
  )
    text = lines.map((l) => l.refined || l.text).join("\n");
  if (mode === "corrected") return edited ? text : repairStructuredText(text);
  const source = normalizeBreaks(
    mode === "smart" && !edited ? repairStructuredText(text) : text,
  );
  if (mode === "single") return readable(source);
  if (mode === "plain")
    return source
      .split("\n")
      .map((line) => line.trim().replace(/[^\S\n]+/gu, " "))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  return paragraphLayout(source, lines, true)
    .text.split("\n")
    .map(readable)
    .join("\n");
}

export type ItemType =
  | "url"
  | "email"
  | "path"
  | "ip"
  | "number"
  | "error"
  | "datetime"
  | "color";
export interface ExtractedItem {
  type: ItemType;
  text: string;
}

// 优先吞掉完整实体，不把 IP、日期或十六进制错误码再拆成一串数字。
const token = [
  /(?<url>(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"'，。；、！？」』）]+)/,
  /(?<email>[\w.%+-]+@[\w.-]+\.[a-z]{2,})/,
  /(?<path>(?:[a-z]:\\|\\\\|~?\/|[.]{1,2}\/)(?:[^"'<>\r\n|?*，。；、！？」』）]+?(?=\.[\w]{1,12}(?:[\s"',;，。：；、！？」』）]|$))\.[\w]{1,12}|[^\s"'<>\r\n|?*，。；、！？」』）]+))/,
  /(?<datetime>(?:(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?|\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?))/,
  /(?<ip>(?:\d{1,3}\.){3}\d{1,3}(?!\d)|(?=[a-f\d:]*:[a-f\d:]*:)[a-f\d:]{2,39})/,
  /(?<error>0x[\da-f]+|(?:err(?:or)?|e|hr)[-_]?\d{2,}|(?:err(?:or)?|http|winerror)(?:_[a-z\d]+)+|E(?:ACCES|NOENT|TIMEDOUT|CONNREFUSED|CONNRESET|INVAL|PERM|PIPE|ADDRINUSE))/,
  /(?<color>#[a-f\d]{3,4}(?:[a-f\d]{2}){0,2}(?![a-f\d])|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*\d*\.?\d+)?\s*\))/,
  /(?<number>[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[-+]?\d+)?%?)/,
];
// 只提供候选文本，绝不打开链接或尝试读取提取到的路径。
const tokens = new RegExp(
  "(?<![a-z0-9_])(?:" + token.map((t) => t.source).join("|") + ")",
  "giu",
);
export function itemOccurrences(text: string) {
  const items: (ExtractedItem & { start: number; end: number })[] = [];
  for (const m of text.matchAll(tokens)) {
    const groups = m.groups!;
    const type = Object.keys(groups).find(
      (k) => groups[k] !== undefined,
    ) as ItemType;
    let value = m[0];
    if (type === "url" || type === "path") {
      value = value.replace(/[.,;:!?]+$/u, "");
      if (value.endsWith(")") && !value.includes("("))
        value = value.slice(0, -1);
    }
    if (type === "ip" && !isIP(value)) continue;
    if (
      type === "color" &&
      value.startsWith("#") &&
      ![4, 5, 7, 9].includes(value.length)
    )
      continue;
    if (!value) continue;
    const start = m.index!;
    items.push({ type, text: value, start, end: start + value.length });
  }
  return items;
}

export function extractItems(text: string): ExtractedItem[] {
  const seen = new Set<string>();
  return itemOccurrences(text).flatMap(({ type, text }) => {
    if (seen.has(text)) return [];
    seen.add(text);
    return [{ type, text }];
  });
}

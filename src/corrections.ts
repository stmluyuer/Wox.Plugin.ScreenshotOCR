import type { Context, FormResultAction } from "@wox-launcher/wox-plugin";
import type { Words } from "./host";
import { paragraphLayout } from "./processing/layout";
import { formatText } from "./processing/text";
import type { Box, OcrLine, PageResult, TextMode } from "./types";

export interface CorrectionTarget {
  kind: "page" | "paragraph" | "line" | "field";
  lineIndex: number;
  text: string;
  boxes: Box[];
  apply(value: string): PageResult;
}

const breaks = /\r\n|[\r\n\f\u2028\u2029]/;

function rowsOf(text: string) {
  const pieces = text.split(/(\r\n|[\r\n\f\u2028\u2029])/);
  const rows: { start: number; text: string; sep: string }[] = [];
  let start = 0;
  for (let i = 0; i < pieces.length; i += 2) {
    const sep = pieces[i + 1] || "";
    rows.push({ start, text: pieces[i], sep });
    start += pieces[i].length + sep.length;
  }
  return rows;
}

// Tesseract 等会省略空行，外部桥接还可能缺行。先对齐可见行；对不齐时
// 只复用两边都唯一的同文行，不能让后面的坐标整体错位。
function sourceLines(rows: ReturnType<typeof rowsOf>, lines: OcrLine[]) {
  const visible = lines.filter((l) => l.text.trim());
  const source = rows.filter((r) => r.text.trim());
  const ordered =
    visible.length === source.length &&
    visible.every((l, i) => l.text === source[i].text);
  const unique = new Map<string, OcrLine | undefined>();
  if (!ordered) {
    for (const l of visible)
      unique.set(l.text, unique.has(l.text) ? undefined : l);
    const seen = new Set<string>();
    for (const r of source) {
      if (seen.has(r.text)) unique.delete(r.text);
      seen.add(r.text);
    }
  }
  let index = 0;
  return rows.map(({ text }): OcrLine => {
    if (!text.trim()) return { text };
    return (ordered ? visible[index++] : unique.get(text)) ?? { text };
  });
}

function formatted(page: PageResult, mode: TextMode): PageResult {
  return { ...page, formatted: formatText(page.text, mode, page.lines) };
}

export function restoreOriginal(page: PageResult, mode: TextMode): PageResult {
  if (!page.original) return page;
  const { original, ...rest } = page;
  return formatted({ ...rest, ...original }, mode);
}

export function correctionDraft(page: PageResult, mode: TextMode) {
  // 智能合段、单行等排版不可逆。校对始终展示排版前的物理行；结构校对
  // 下用户看到的是修正后的字段，下标也必须基于这一份文本。
  const checked = mode === "smart" || mode === "corrected";
  const lookup = checked
    ? formatText(page.text, "corrected", page.lines)
    : page.text;
  const rows = rowsOf(lookup);
  const raw = lookup === page.text ? rows : rowsOf(page.text);
  const aligned = raw.length === rows.length;
  const source = sourceLines(aligned ? raw : rows, page.lines);
  const lines = rows.map(({ text }, i) => ({ ...source[i], text }));
  const { paragraphs } = paragraphLayout(lookup, lines, mode === "smart");
  let cursor = 0;
  const ranges = paragraphs.map(({ source }) => {
    while (!rows[cursor].text.trim()) cursor++;
    const first = cursor;
    cursor += source.split("\n").length;
    return { first, last: cursor - 1 };
  });

  function lineAt(offset: number) {
    let lo = 0,
      hi = rows.length;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (rows[mid].start <= offset) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  function target(
    kind: CorrectionTarget["kind"],
    first: number,
    last: number,
    start = rows[first].start,
    end = rows[last].start + rows[last].text.length,
  ): CorrectionTarget {
    const text = lookup.slice(start, end);
    return {
      kind,
      lineIndex: first,
      text,
      boxes: lines
        .slice(first, last + 1)
        .flatMap((l) => (l.box ? [l.box] : [])),
      apply(value) {
        if (value === text || page.error) return page;
        const replacement = rowsOf(
          lookup.slice(rows[first].start, start) +
            value +
            lookup.slice(end, rows[last].start + rows[last].text.length),
        );
        const count = last - first + 1;
        let left = 0,
          right = 0;
        const limit = Math.min(count, replacement.length);
        while (
          left < limit &&
          rows[first + left].text === replacement[left].text
        )
          left++;
        while (
          right < limit - left &&
          rows[last - right].text ===
            replacement[replacement.length - 1 - right].text
        )
          right++;
        if (left === count && count === replacement.length) return page;

        // 只写回实际改动的行。未触碰的行保留原始字形、候选及换行符；
        // 增删行时两端锚点仍然可靠，中间无法一一定位的行不借用相邻框。
        const revised: OcrLine[] = [];
        const chunks: string[] = [];
        const append = (line: OcrLine, sep: string) => {
          revised.push(line);
          chunks.push(line.text, sep);
        };
        for (let i = 0; i < first; i++) append(source[i], rows[i].sep);
        for (const [i, row] of replacement.entries()) {
          const remaining = replacement.length - 1 - i;
          const old =
            count === replacement.length || i < left
              ? first + i
              : remaining < right
                ? last - remaining
                : undefined;
          const previous = old === undefined ? undefined : source[old];
          let line: OcrLine;
          if (old !== undefined && rows[old].text === row.text)
            line = source[old];
          else {
            line = { ...previous, text: row.text, edited: true };
            delete line.refined;
          }
          const sep =
            remaining === 0
              ? rows[last].sep
              : old !== undefined && rows[old].sep
                ? rows[old].sep
                : row.sep;
          append(line, sep);
        }
        for (let i = last + 1; i < rows.length; i++)
          append(source[i], rows[i].sep);
        const updated = chunks.join("");
        if (!updated.trim()) return page;
        return formatted(
          {
            ...page,
            original: page.original ?? { text: page.text, lines: page.lines },
            text: updated,
            lines: revised,
          },
          mode,
        );
      },
    };
  }

  return {
    lookup,
    lines,
    paragraphs,
    page: target("page", 0, rows.length - 1),
    paragraph(index: number) {
      const { first, last } = ranges[index];
      return target("paragraph", first, last);
    },
    line: (index: number) => target("line", index, index),
    field: (start: number, end: number) =>
      target("field", lineAt(start), lineAt(end - 1), start, end),
  };
}

export function correctionForm(
  say: Words,
  target: CorrectionTarget,
  submit: (
    ctx: Context,
    resultId: string,
    page: PageResult,
  ) => Promise<unknown>,
  name?: string,
): FormResultAction {
  const labels = {
    page: say("校对本页文字", "Edit page text"),
    paragraph: say("校对本段", "Edit paragraph"),
    line: say("校对本行", "Edit line"),
    field: say("校对此处字段", "Edit this occurrence"),
  };
  const title = name ?? labels[target.kind];
  return {
    Type: "form",
    Name: title,
    IsDefault: false,
    PreventHideAfterAction: true,
    Form: [
      {
        Type: "textbox",
        Value: {
          Key: "correction",
          Label: title,
          DefaultValue: target.text,
          MaxLines:
            target.kind === "field" && !breaks.test(target.text) ? 1 : 8,
          Tooltip: say(
            "只改当前结果，不会重新识别或发送。保留换行可保留行框定位。",
            "Only changes this result. No OCR or sending. Keep line breaks to retain positions.",
          ),
          Suffix: "",
          Validators: [],
          Style: { Width: 520 },
        },
        DisabledInPlatforms: [],
        IsPlatformSpecific: false,
      },
    ],
    async OnSubmit(ctx, { ResultId, Values }) {
      const value = Values.correction;
      if (typeof value === "string")
        await submit(ctx, ResultId, target.apply(value));
    },
  };
}

// 长行优先展示第一处不同，而不是两个完全一样的行首。按码点截取，
// 空行与缩进也可辨认。这里只生成 Wox 纯文本预览，不用 OCR 内容拼标记。
function excerpt(line: string, offset: number) {
  const from = Math.max(0, offset - 26);
  const chars = Array.from(line.slice(from, from + 180));
  const sample = chars.slice(0, 88).join("");
  return (
    (from ? "…" : "") +
    JSON.stringify(sample) +
    (from + sample.length < line.length ? "…" : "")
  );
}

export function differencePreview(
  before: string,
  after: string,
  say: Words,
): string {
  const a = before ? before.split(breaks) : [];
  const b = after ? after.split(breaks) : [];
  let i = 0,
    j = 0;
  let endA = a.length,
    endB = b.length;
  while (endA && endB && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (!endA && !endB)
    return say(
      "识别文字相同（忽略换行符类型）",
      "Same text (line endings ignored)",
    );

  const parts = [
    say(
      `− 当前 ${a.length} 行   + 重识别 ${b.length} 行`,
      `− Current: ${a.length} lines   + New OCR: ${b.length} lines`,
    ),
  ];
  // 只在小窗口内找重新对齐的位置，避免插入一行后余下整页都显示为改动。
  // 不构建全页编辑距离矩阵，也不把这份摘要当作替换依据。
  while (i < endA || j < endB) {
    if (i < endA && j < endB && a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (parts.length >= 5) {
      parts.push(say("… 还有其他差异", "… More differences"));
      break;
    }
    let minus = i < endA,
      plus = j < endB;
    if (minus && plus) {
      for (let step = 1; step <= 4; step++) {
        const removed = i + step < endA && a[i + step] === b[j];
        const inserted = j + step < endB && a[i] === b[j + step];
        if (removed || inserted) {
          minus = removed;
          plus = inserted;
          break;
        }
      }
    }
    let offset = 0;
    if (minus && plus) {
      while (offset < a[i].length && a[i][offset] === b[j][offset]) offset++;
      if (offset > 26 && /[\uDC00-\uDFFF]/.test(a[i][offset - 26])) offset--;
    }
    const pair: string[] = [];
    if (minus) pair.push(`− ${i + 1}  ${excerpt(a[i++], offset)}`);
    if (plus) pair.push(`+ ${j + 1}  ${excerpt(b[j++], offset)}`);
    parts.push(pair.join("\n"));
  }
  return parts.join("\n\n");
}

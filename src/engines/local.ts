import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import {
  I18nError,
  type OcrLine,
  type OcrRequest,
  type OcrResult,
} from "../types";

// 桥接只接收单独一个图片路径参数，不拼接 shell 命令。Tesseract 改走标准输入，
// 避免 Windows 下非 ASCII 路径和文件名被识别为命令参数。
function execute(
  command: string,
  args: string[],
  signal: AbortSignal,
  imagePath?: string,
): Promise<string> {
  const tesseract = imagePath !== undefined;
  const failure = tesseract ? "engine_offline_failed" : "engine_bridge_failed";
  return new Promise((resolveOutput, reject) => {
    const child = execFile(
      command,
      args,
      {
        signal,
        windowsHide: true,
        encoding: "utf8",
        killSignal: "SIGKILL",
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (signal.aborted) reject(new I18nError("engine_cancelled"));
        else if (tesseract && error?.code === "ENOENT")
          reject(new I18nError("engine_offline_config"));
        // 部分语言不存在时 Tesseract 会返回成功状态并忽略该语言，不能把它标为混排识别成功。
        else if (
          tesseract &&
          /Failed loading language|Error opening data file|couldn.t load any languages/i.test(
            stderr,
          )
        )
          reject(new I18nError("engine_offline_language"));
        else if (error) reject(new I18nError(failure));
        else resolveOutput(stdout);
      },
    );
    if (!child.stdin) {
      child.kill();
      reject(new I18nError(failure));
      return;
    }
    // 子进程在启动失败或参数错误时会提前关管道，由上面的回调统一处理退出原因。
    child.stdin.on("error", () => {});
    if (imagePath) {
      const file = createReadStream(imagePath);
      file.once("error", () => {
        reject(new I18nError("engine_image"));
        child.kill();
      });
      child.once("close", () => file.destroy());
      file.pipe(child.stdin);
    } else child.stdin.end();
  });
}

type TsvLine = {
  paragraph: string;
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
};
type Parsed = { text: string; lines?: OcrLine[] };

export function parseTsv(stdout: string): Parsed {
  const rows = stdout.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (!rows[0]?.startsWith("level\tpage_num\tblock_num\tpar_num\tline_num\t"))
    throw new I18nError("engine_offline_failed");
  const grouped = new Map<string, TsvLine>();
  for (const row of rows.slice(1)) {
    const columns = row.split("\t");
    if (columns[0] !== "5") continue;
    const word = columns.slice(11).join("\t");
    if (!word.trim()) continue;
    const paragraph = columns.slice(1, 4).join(":");
    const key = paragraph + ":" + columns[4];
    const [x, y, w, h] = columns.slice(6, 10).map(Number);
    if (
      ![x, y, w, h].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0
    )
      throw new I18nError("engine_offline_failed");
    const line = grouped.get(key);
    if (!line) {
      grouped.set(key, {
        paragraph,
        text: word,
        left: x,
        top: y,
        right: x + w,
        bottom: y + h,
      });
      continue;
    }
    // TSV 的字级切分不代表汉字之间存在空格。较大的水平间距仍视为分隔。
    const joinCjk =
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}、，。！？「」]$/u.test(
        line.text,
      ) &&
      /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}、，。！？「」]/u.test(
        word,
      ) &&
      x - line.right < h * 0.55;
    line.text += (joinCjk ? "" : " ") + word;
    line.left = Math.min(x, line.left);
    line.top = Math.min(y, line.top);
    line.right = Math.max(x + w, line.right);
    line.bottom = Math.max(y + h, line.bottom);
  }
  const data = [...grouped.values()];
  return {
    text: data
      .map(
        (line, i) =>
          (i && line.paragraph !== data[i - 1].paragraph ? "\n" : "") +
          line.text,
      )
      .join("\n"),
    lines: data.map(({ text, left, top, right, bottom }) => ({
      text,
      box: { x: left, y: top, width: right - left, height: bottom - top },
    })),
  };
}

export async function recognizeOffline(
  request: OcrRequest,
  signal: AbortSignal,
): Promise<OcrResult> {
  const language =
    request.settings.offlineLanguages?.trim() || "chi_sim+jpn+eng";
  if (!/^[\w-]+(?:\+[\w-]+)*$/.test(language))
    throw new I18nError("engine_offline_language");
  const command = request.settings.offlineCommand?.trim() || "tesseract";
  const output = await execute(
    command,
    ["stdin", "stdout", "-l", language, "tsv"],
    signal,
    request.imagePath,
  );
  return { providerName: "Tesseract", language, ...parseTsv(output) };
}

function readBridgeLine(value: unknown): OcrLine {
  if (typeof value === "string") return { text: value };
  if (
    typeof value !== "object" ||
    value === null ||
    !("text" in value) ||
    typeof value.text !== "string"
  )
    throw new I18nError("engine_bridge_failed");
  const { text, box } = value as OcrLine;
  if (
    box &&
    [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
    box.x >= 0 &&
    box.y >= 0 &&
    box.width > 0 &&
    box.height > 0
  ) {
    return {
      text,
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
    };
  }
  return { text };
}

export function parseBridge(stdout: string): Parsed {
  const raw = stdout.replace(/^\uFEFF/, "").replace(/\r?\n$/, "");
  let data: {
    text?: unknown;
    lines?: unknown;
    texts?: unknown;
    result?: unknown;
    status?: unknown;
    error?: unknown;
  };
  try {
    data = JSON.parse(raw);
  } catch {
    return { text: raw };
  }
  // 纯文本可能本身就是 JSON。仅对桥接输出约定的字段执行解析。
  if (!data || typeof data !== "object") return { text: raw };
  if (data.error || (data.status && data.status !== "ok"))
    throw new I18nError("engine_bridge_failed");
  const source = Array.isArray(data.lines) ? data.lines : data.texts;
  const lines = Array.isArray(source) ? source.map(readBridgeLine) : undefined;
  const text =
    typeof data.text === "string"
      ? data.text
      : typeof data.result === "string"
        ? data.result
        : lines?.map((l) => l.text).join("\n");
  if (text === undefined && data.status === "ok")
    throw new I18nError("engine_bridge_failed");
  return { text: text ?? raw, lines };
}

export async function recognizeBridge(
  request: OcrRequest,
  signal: AbortSignal,
  name: string,
): Promise<OcrResult> {
  const command = request.providerRow?.command?.trim();
  if (!command) throw new I18nError("engine_bridge_config");
  const output = await execute(command, [resolve(request.imagePath)], signal);
  return { providerName: name, ...parseBridge(output) };
}

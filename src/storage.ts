import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import type { PageResult, PluginSettings, RecognitionRecord } from "./types";

type Retention = Pick<
  PluginSettings,
  "historyMode" | "historyLimit" | "historyDays"
>;
const uuid = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const validId = new RegExp("^" + uuid + "$");
// 图片路径、用户文件名、引擎配置均不入库。磁盘路径只从专属目录的实际文件名重建。
const filePattern = new RegExp(
  "^(\\d{1,16})-(" +
    uuid +
    ")\\.(?:json|(" +
    uuid +
    ")\\.tmp|(\\d+)\\.[a-z0-9]{1,8})$",
);
const day = 86400000;

type Entry = {
  id: string;
  at: number;
  json?: string;
  images: Map<number, string>;
  files: string[];
};

function pageData(page: PageResult): PageResult {
  const {
    text,
    formatted,
    provider,
    language,
    fallback,
    captureFallback,
    filterApplied,
    skipped,
    error,
    engine,
    imageMode,
    format,
  } = page;
  const lines = page.lines.map(
    ({ text, refined, breakBefore, box, language }) => {
      if (typeof text !== "string") throw new Error("Invalid history line");
      const origin = {
        ...(breakBefore === true ? { breakBefore: true } : {}),
        ...(language && /^[\w,-]{1,64}$/.test(language) ? { language } : {}),
        ...(typeof refined === "string" && refined && !/[\r\n]/.test(refined)
          ? { refined }
          : {}),
      };
      if (!box) return { text, ...origin };
      const { x, y, width, height } = box;
      return [x, y, width, height].every(Number.isFinite) &&
        width > 0 &&
        height > 0
        ? { text, ...origin, box: { x, y, width, height } }
        : { text, ...origin };
    },
  );
  return {
    text,
    formatted,
    lines,
    provider,
    language,
    fallback,
    captureFallback,
    ...(filterApplied === true ? { filterApplied: true } : {}),
    skipped,
    error,
    engine,
    imageMode,
    format,
  };
}

function recordData(record: RecognitionRecord): RecognitionRecord {
  const { id, at, mode, action, delivery } = record;
  return { id, at, mode, action, delivery, pages: record.pages.map(pageData) };
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

async function erase(paths: string[]) {
  for (const path of paths) {
    try {
      await unlink(path);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }
}

export class HistoryStore {
  private readonly dir: string;
  private tail: Promise<void> = Promise.resolve();

  constructor(root: string) {
    // 旧代可能设置为永久保留。新策略只掌管 v3，连扫描、定时维护和清空也不能跨代。
    this.dir = resolve(root, "ocr-history-v3");
  }

  // 保存、清空和裁剪按调用顺序执行，避免用户清空后又有半写入的记录出现。
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async scan(): Promise<Entry[]> {
    const entries = new Map<string, Entry>();
    try {
      if (!(await lstat(this.dir)).isDirectory())
        throw new Error("Invalid history directory");
      for (const file of await readdir(this.dir, { withFileTypes: true })) {
        if (!file.isFile()) continue;
        const match = filePattern.exec(file.name);
        if (!match) continue;
        const [, stamp, id, temp, index] = match;
        const key = stamp + "-" + id;
        let entry = entries.get(key);
        if (!entry) {
          entry = { id, at: Number(stamp), files: [], images: new Map() };
          entries.set(key, entry);
        }
        const path = join(this.dir, file.name);
        entry.files.push(path);
        if (index !== undefined) entry.images.set(Number(index), path);
        else if (!temp) entry.json = path;
      }
    } catch (error) {
      if (!missing(error)) throw error;
    }
    return [...entries.values()].sort((a, b) => b.at - a.at);
  }

  // 裁剪依据文件名中的创建时间，不因查看、重写交付状态而延长寿命。
  private async prune(settings: Retention): Promise<Entry[]> {
    if (settings.historyMode === "off") return [];
    const now = Date.now();
    const items: Entry[] = [];
    for (const entry of await this.scan()) {
      const expired =
        settings.historyDays > 0 &&
        now - entry.at >= settings.historyDays * day;
      const full = items.length >= settings.historyLimit;
      if (!entry.json) {
        // 正在写入的图片可能来自尚未退出的宿主实例。
        if (now - entry.at >= day) await erase(entry.files);
      } else if (expired || full) {
        await erase(entry.files);
      } else {
        items.push(entry);
      }
    }
    return items;
  }

  save(record: RecognitionRecord, settings: Retention): Promise<void> {
    if (
      settings.historyMode === "off" ||
      !record.pages.some((p) => !p.error && p.text.trim())
    ) {
      return Promise.resolve();
    }
    const data = recordData(record);
    const sources = record.pages.map((p) =>
      settings.historyMode === "images" ? p.imagePath : undefined,
    );
    return this.enqueue(async () => {
      if (
        !validId.test(data.id) ||
        !Number.isSafeInteger(data.at) ||
        data.at < 0
      ) {
        throw new Error("Invalid history key");
      }
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      if (!(await lstat(this.dir)).isDirectory())
        throw new Error("Invalid history directory");
      const stem = join(this.dir, data.at + "-" + data.id);
      const temp = stem + "." + randomUUID() + ".tmp";
      const created: string[] = [];
      try {
        for (const [i, source] of sources.entries()) {
          if (!source) continue;
          const ext = extname(source).toLowerCase();
          const target =
            stem + "." + i + (/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ".img");
          try {
            // 同一任务第二次保存交付状态时，不重复复制图片，也不覆盖同名文件。
            await copyFile(source, target, constants.COPYFILE_EXCL);
            created.push(target);
          } catch (error) {
            if (
              (error as NodeJS.ErrnoException).code !== "EEXIST" &&
              !missing(error)
            )
              throw error;
          }
        }
        await writeFile(temp, JSON.stringify(data), {
          flag: "wx",
          mode: 0o600,
        });
        await rename(temp, stem + ".json");
      } catch (error) {
        await erase([temp, ...created]);
        throw error;
      }
      await this.prune(settings);
    });
  }

  list(settings: Retention): Promise<RecognitionRecord[]> {
    return this.enqueue(async () => {
      const entries = await this.prune(settings);
      const result: RecognitionRecord[] = [];
      for (const entry of entries) {
        if (!entry.json) continue;
        try {
          const record = JSON.parse(
            await readFile(entry.json, "utf8"),
          ) as RecognitionRecord;
          if (
            record.id !== entry.id ||
            record.at !== entry.at ||
            !record.pages.length
          )
            continue;
          if (
            record.pages.some(
              (p) =>
                typeof p.text !== "string" ||
                typeof p.formatted !== "string" ||
                typeof p.provider !== "string" ||
                !Array.isArray(p.lines),
            )
          )
            continue;
          const item = recordData(record);
          item.pages.forEach((page, i) => {
            const path = entry.images.get(i);
            if (path) page.imagePath = path;
          });
          result.push(item);
        } catch {
          // 单条损坏不阻断其他记录，且不将可能包含原文的解析异常写入日志。
        }
      }
      return result;
    });
  }

  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      for (const entry of await this.scan())
        if (entry.id === id) await erase(entry.files);
    });
  }

  clear(): Promise<void> {
    return this.enqueue(async () => {
      for (const entry of await this.scan()) await erase(entry.files);
    });
  }

  maintain(settings: Retention): Promise<void> {
    return this.enqueue(async () => {
      await this.prune(settings);
    });
  }
}

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  stat,
  rm,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { createOcrProvider, providerDisplayName } from "./ocr";
import { prepareImage, formatText, paragraphLayout } from "./processing";
import { findProviderRow } from "./settings";
import {
  I18nError,
  type CapturedImage,
  type CaptureTiming,
  type FinishAction,
  type PageResult,
  type PluginSettings,
  type Preset,
  type RecognitionRecord,
  type TextMode,
} from "./types";

export function combined(record: RecognitionRecord, raw = false): string {
  return record.pages
    .filter((p) => !p.error)
    .map((p) => (raw ? p.original?.text ?? p.text : p.formatted))
    .join("\n\n");
}

// 只为翻译派生段落，不覆盖原文、复制内容或单行/字段的选择。
export function mergeForTarget(
  settings: PluginSettings,
  mode: TextMode,
  page: PageResult,
) {
  return (
    mode === "corrected" &&
    page.format === "text" &&
    page.imageMode !== "code" &&
    (settings.translationLayout === "paragraphs" ||
      (settings.translationLayout !== "keep" &&
        /^tr(?:\s|$)/i.test(settings.translateQueryPrefix.trim())))
  );
}
export function textForTarget(
  record: RecognitionRecord,
  settings: PluginSettings,
  onePage?: PageResult,
) {
  return (onePage ? [onePage] : record.pages)
    .filter((p) => !p.error)
    .map((page) =>
      mergeForTarget(settings, record.mode, page)
        ? paragraphLayout(page.formatted, page.lines).text
        : page.formatted,
    )
    .join("\n\n");
}

function formattedPage(page: PageResult, mode: TextMode): PageResult {
  return { ...page, formatted: formatText(page.text, mode, page.lines) };
}

export function reformat(
  record: RecognitionRecord,
  mode: TextMode,
): RecognitionRecord {
  return {
    ...record,
    mode,
    pages: record.pages.map((page) => formattedPage(page, mode)),
  };
}

export function options(
  settings: PluginSettings,
  preset?: Preset,
): PluginSettings {
  return {
    ...settings,
    ...deliveryOptions(settings, preset),
    defaultOcrProvider: preset?.engine ?? settings.defaultOcrProvider,
    allowSystemFallback: !preset?.engine && settings.allowSystemFallback,
    skipConfirmAfterSelection:
      preset?.skipConfirm ?? settings.skipConfirmAfterSelection,
    imageMode: preset?.imageMode ?? settings.imageMode,
    textMode: preset?.textMode ?? settings.textMode,
    format: preset?.format ?? settings.format,
  };
}

export function deliveryOptions(
  settings: PluginSettings,
  target?: RecognitionRecord["target"],
) {
  return {
    translateQueryPrefix:
      target?.translateQueryPrefix || settings.translateQueryPrefix,
    translationLayout: target?.translationLayout ?? settings.translationLayout,
  };
}

type Revision = { index: number; page: PageResult };
const recentLimit = 5;
const tempRoot = join(tmpdir(), "wox-ocr-sessions-v3");
const ownedFolder = /^([1-9]\d*)-[0-9a-f-]{36}$/;
async function discard(dir: string) {
  if (
    dirname(dir) !== tempRoot ||
    !ownedFolder.test(dir.slice(tempRoot.length + 1))
  )
    return;
  try {
    if ((await lstat(dir)).isDirectory())
      await rm(dir, { recursive: true, force: true, maxRetries: 2 });
  } catch {
    /* 文件预览仍锁定时，交给下次会话回收。 */
  }
}

// 窗口和回调不持有文件所有权。只回收本插件分配的目录，不按图片来源路径做删除。
export class Session {
  // 最近记录只存引用，不复制照片；历史打开项、仍在使用的粘贴行和请求各自持有快照。
  readonly recent: RecognitionRecord[] = [];
  private pins = new Map<string, RecognitionRecord>();
  private selectionKey?: string;
  private changes = new WeakMap<RecognitionRecord, Revision[]>();
  readonly candidates = new WeakMap<RecognitionRecord, Revision>();
  private reference?: { token: string; expires: number; owner?: string };
  private seen = new Set<string>();
  get last() {
    return this.recent[0] as RecognitionRecord | undefined;
  }
  failed?: RecognitionRecord;
  opened?: RecognitionRecord;
  private directories = new Map<string, string>();
  private leases = new Map<string, number>();

  async init() {
    await mkdir(tempRoot, { recursive: true, mode: 0o700 });
    if (!(await lstat(tempRoot)).isDirectory())
      throw new Error("Invalid session directory");
    for (const item of await readdir(tempRoot, { withFileTypes: true })) {
      if (!item.isDirectory()) continue;
      const owner = ownedFolder.exec(item.name);
      if (!owner) continue;
      try {
        process.kill(Number(owner[1]), 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH")
          await discard(join(tempRoot, item.name));
      }
    }
  }
  async allocate() {
    const id = randomUUID();
    const dir = join(tempRoot, process.pid + "-" + id);
    await mkdir(dir, { mode: 0o700 });
    this.directories.set(id, dir);
    this.hold(id);
    return { id, dir };
  }
  directory(id: string) {
    return this.directories.get(id);
  }
  hold(id: string) {
    this.leases.set(id, (this.leases.get(id) || 0) + 1);
  }
  async release(id: string) {
    const remaining = (this.leases.get(id) ?? 0) - 1;
    if (remaining > 0) this.leases.set(id, remaining);
    else this.leases.delete(id);
    await this.sweep();
  }
  async sweep() {
    for (const [id, dir] of this.directories) {
      if (this.leases.has(id) || this.kept(id)) continue;
      this.directories.delete(id);
      await discard(dir);
    }
  }
  private kept(id: string) {
    return (
      this.failed?.id === id ||
      this.opened?.id === id ||
      this.recent.some((r) => r.id === id) ||
      [...this.pins.values()].some((r) => r.id === id)
    );
  }

  owns(record: RecognitionRecord) {
    return this.directories.has(record.id) && this.kept(record.id);
  }

  selection(key?: string) {
    if (this.selectionKey === key) return;
    this.selectionKey = key;
    if (!this.pins.size) return;
    this.pins.clear();
    void this.sweep();
  }

  pin(key: string, resultId: string, record: RecognitionRecord) {
    if (key === this.selectionKey) this.pins.set(resultId, record);
  }

  open(record: RecognitionRecord) {
    if (!this.owns(record)) return false;
    this.opened = record;
    void this.sweep();
    return true;
  }

  remember(record: RecognitionRecord) {
    if (record.pages.some((p) => !p.error)) {
      if (!this.recent.includes(record)) this.recent.unshift(record);
      if (this.recent.length > recentLimit) this.recent.pop();
      // 期间的普通截图不能夺走仍有效的补框重试入口。
      if (
        this.failed === record ||
        (this.failed && !this.referenceFor(this.failed))
      )
        this.failed = undefined;
    } else this.failed = record;
  }

  // 票据只跟随发起补框的任务，不依附于“上一次”。旧查询重放不能触发另一轮截图。
  beginReference(token: string) {
    if (this.seen.has(token)) return false;
    this.seen.add(token);
    if (this.seen.size > 64) this.seen.delete(this.seen.values().next().value!);
    this.reference = { token, expires: Date.now() + 90000 };
    return true;
  }
  bindReference(token: string, record: RecognitionRecord) {
    record.reference = true;
    if (this.reference?.token === token) this.reference.owner = record.id;
  }
  referenceFor(record: RecognitionRecord) {
    const ref = this.reference;
    return ref?.owner === record.id &&
      this.owns(record) &&
      Date.now() < ref.expires
      ? ref.token
      : undefined;
  }
  finishReference(record: RecognitionRecord) {
    if (this.reference?.owner === record.id) this.reference = undefined;
  }

  // 一次校对或采纳只替换目标页，撤销也不回滚这段时间已修好的其它页。
  revise(record: RecognitionRecord, before: PageResult, page: PageResult) {
    const index = record.pages.indexOf(before);
    if (index < 0 || !this.owns(record) || before === page) return false;
    const undo = this.changes.get(record) ?? [];
    undo.push({ index, page: before });
    if (undo.length > 8) undo.shift();
    this.changes.set(record, undo);
    this.candidates.delete(record);
    record.pages[index] = page;
    return true;
  }
  canUndo(record: RecognitionRecord) {
    return !!this.changes.get(record)?.length;
  }
  undo(record: RecognitionRecord) {
    if (!this.owns(record)) return false;
    const step = this.changes.get(record)?.pop();
    if (!step) return false;
    record.pages[step.index] = formattedPage(step.page, record.mode);
    this.candidates.delete(record);
    return true;
  }
  format(record: RecognitionRecord, mode: TextMode) {
    if (!this.owns(record)) return false;
    Object.assign(record, reformat(record, mode));
    const trial = this.candidates.get(record);
    if (trial) trial.page = formattedPage(trial.page, mode);
    return true;
  }

  // 重识别复用原任务的图和页号。即使连续失败也不生成一个脱离批次的单页记录。
  repair(record: RecognitionRecord, index: number, result: PageResult) {
    const previous = record.pages[index];
    if (!previous || !this.owns(record)) return false;
    const page = {
      ...result,
      imagePath: previous.imagePath,
      captureFallback: previous.captureFallback,
    };
    this.candidates.delete(record);
    if (!previous.error) {
      if (!page.error) this.candidates.set(record, { index, page });
    } else {
      const wasFailed = record.pages.every((p) => !!p.error);
      record.pages[index] = page;
      if (!page.error && wasFailed) this.remember(record);
    }
    return true;
  }

  async openHistory(source: RecognitionRecord) {
    const { id, dir } = await this.allocate();
    try {
      const pages: PageResult[] = [];
      for (const [i, p] of source.pages.entries()) {
        const imagePath = p.imagePath
          ? await snapshot(p.imagePath, dir, i).catch(() => undefined)
          : undefined;
        pages.push({ ...p, imagePath });
      }
      this.opened = { ...source, id, pages };
      return this.opened;
    } finally {
      await this.release(id);
    }
  }
  async dispose() {
    this.failed = this.opened = this.reference = undefined;
    this.recent.length = 0;
    this.pins.clear();
    this.seen.clear();
    await this.sweep();
  }
}

async function snapshot(
  path: string,
  dir: string,
  index: number,
  prefix = "source",
  checked = false,
) {
  const suffix = extname(path).toLowerCase();
  const original = join(
    dir,
    prefix + "-" + index + (/^\.[a-z0-9]{1,8}$/.test(suffix) ? suffix : ".img"),
  );
  // Wox 截图返回前已校验普通文件及非空大小；用户文件和历史路径仍需在这里检查。
  if (!checked && !(await stat(path)).isFile())
    throw new I18nError("engine_image");
  await copyFile(path, original, constants.COPYFILE_EXCL);
  return original;
}

export function errorKey(error: unknown) {
  return error instanceof I18nError ? error.key : "engine_failed";
}

interface Request {
  id: string;
  dir: string;
  pluginDirectory: string;
  settings: PluginSettings;
  images: CapturedImage[];
  action: FinishAction;
  signal: AbortSignal;
  onProgress?: (index: number, total: number) => Promise<void>;
  timing?: CaptureTiming;
}

export function modeFor(settings: PluginSettings) {
  return settings.textMode === "corrected" &&
    (settings.format !== "text" || settings.imageMode === "code")
    ? "raw"
    : settings.textMode;
}

// 同一批只保留一个引擎调用在途，避免模型常驻内存和图片解码峰值随文件数增加。
export async function recognize(request: Request): Promise<RecognitionRecord> {
  const { id, dir, pluginDirectory, settings, images, action, signal, timing } =
    request;
  const engine = settings.defaultOcrProvider;
  const providerRow = findProviderRow(settings, engine);
  const provider = createOcrProvider(engine);
  const mode = modeFor(settings);
  // 内置引擎在解码时处理自适应缩放，避免 Node 再解码和写回整张 PNG。外部服务保持原始输入。
  const filter =
    settings.imageMode !== "adaptive"
      ? settings.imageMode
      : engine === "offline"
        ? "general"
        : "none";
  const pages: PageResult[] = [];
  for (const [i, image] of images.entries()) {
    signal.throwIfAborted();
    await request.onProgress?.(i + 1, images.length);
    const page: PageResult = {
      text: "",
      formatted: "",
      lines: [],
      engine,
      provider: providerDisplayName(engine),
      imageMode: settings.imageMode,
      format: settings.format,
      captureFallback: image.fallback,
    };
    pages.push(page);
    const scratch = join(dir, "prepared-" + i + ".png");
    try {
      // 用户文件、Wox 截图和拖入的缓存随时可能消失；任务只读自己的快照。
      page.imagePath =
        image.owned && dirname(image.path) === dir
          ? image.path
          : await snapshot(
              image.path,
              dir,
              i,
              "source",
              image.source === "capture",
            ).catch(() => {
              throw new I18nError("engine_image");
            });
      if (timing) timing.snapshot = performance.now();
      signal.throwIfAborted();
      const prepared = await prepareImage(
        page.imagePath,
        filter,
        scratch,
        signal,
      );
      if (timing) timing.prepared = performance.now();
      page.skipped = prepared.skipped;
      page.filterApplied = prepared.path !== page.imagePath;
      signal.throwIfAborted();
      const result = await provider.recognize({
        imagePath: prepared.path,
        settings,
        providerRow,
        pluginDirectory,
        format: settings.format,
        signal,
        timing,
      });
      if (timing) timing.recognized = performance.now();
      signal.throwIfAborted();
      page.engine = result.providerKey ?? page.engine;
      page.provider = result.providerName;
      page.filterApplied ||= result.filterApplied === true;
      page.language = result.language;
      page.fallback = result.fallback ?? page.fallback;
      if (!result.text.trim()) throw new I18nError("empty");
      page.text = result.text;
      page.lines = result.lines?.length
        ? prepared.mapLines(result.lines)
        : page.text
            .split(/\r\n?|\n/)
            .filter((t) => t.trim())
            .map((text) => ({ text }));
      page.formatted = formatText(page.text, mode, page.lines);
    } catch (error) {
      signal.throwIfAborted();
      page.error = errorKey(error);
    } finally {
      // 自适应内置引擎直接读快照，没有临时图；不用为不存在的文件排队做一次 I/O。
      if (filter !== "none") await unlink(scratch).catch(() => undefined);
    }
  }
  return {
    id,
    at: Date.now(),
    pages,
    mode,
    action,
    delivery: "pending",
  };
}

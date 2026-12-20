import { pageActions, textPreview } from "./preview";
import { beginClipboardGuard, type ClipboardGuard } from "./clipboard-guard";
import type { Context } from "@wox-launcher/wox-plugin";
import { prepareWindows } from "./engines/windows";
import { closeEngines } from "./ocr";
import {
  WoxScreenshotProvider,
  WindowsClipboardImageProvider,
} from "./platform";
import {
  Session,
  combined,
  textForTarget,
  errorKey,
  recognize,
  options,
  restoreBatch,
} from "./recognition";
import { HistoryStore } from "./storage";
import { Host, sessionID, icon, action } from "./host";
import {
  I18nError,
  type FinishAction,
  type CapturedImage,
  type CaptureTiming,
  type ImageSource,
  type PluginSettings,
  type Preset,
  type RecognitionRecord,
} from "./types";

export interface Run {
  source: ImageSource;
  action: FinishAction;
  luxRef?: string;
  files?: string[];
  preset?: Preset;
  repair?: { record: RecognitionRecord; index: number };
  selection?: boolean;
  owner?: string;
  key: string;
  resultId: string;
}

interface Flight {
  current: boolean;
  controller: AbortController;
  key: string;
  session: string;
  silent: boolean;
  hidden: boolean;
  navigating: boolean;
}

// 一个宿主进程一次只交付一个新任务。其他查询可以拿走焦点，但不会销毁已完成的文字。
export class Workflow {
  readonly session = new Session();
  private active?: Flight;
  private selecting = false;
  private closed = false;
  private historyGeneration = 0;
  private jobs = new Set<Promise<void>>();
  constructor(
    readonly host: Host,
    readonly history: HistoryStore,
  ) {}
  get busy() {
    return this.active !== undefined;
  }
  invalidateHistory() {
    this.historyGeneration++;
  }
  onQuery(key: string) {
    const job = this.active;
    if (job && job.key !== key && !job.navigating) job.current = false;
  }
  leave(ctx: Context) {
    const job = this.active;
    if (
      job &&
      !job.silent &&
      !job.navigating &&
      (!sessionID(ctx) || job.session === sessionID(ctx))
    )
      job.current = false;
  }
  cancel() {
    if (this.active) {
      this.active.current = false;
      this.active.controller.abort();
    }
  }
  async shutdown() {
    this.closed = true;
    this.cancel();
    closeEngines();
    await this.session.dispose();
  }
  // 静默热键在 core-* 临时会话中执行，既没有可更新的行，也不能借其 ResultId 拒绝交付。
  start(ctx: Context, run: Run, settings: PluginSettings): Promise<void> {
    if (
      this.closed ||
      (this.selecting && run.source === "capture") ||
      (this.active?.current &&
        this.active.key === run.key &&
        !this.active.controller.signal.aborted)
    )
      return Promise.resolve();
    this.cancel();
    const session = run.owner || sessionID(ctx);
    const job: Flight = {
      current: true,
      controller: new AbortController(),
      key: run.key,
      session,
      silent: session.startsWith("core-"),
      hidden: false,
      navigating: false,
    };
    this.active = job;
    if (run.source === "capture") this.selecting = true;
    const work = this.perform(ctx, run, options(settings, run.preset), job)
      .catch(async (error: unknown) => {
        if (!job.controller.signal.aborted && job.current)
          await this.host.notify(ctx, this.host.message(errorKey(error)));
      })
      .finally(() => {
        if (this.active === job) this.active = undefined;
        this.jobs.delete(work);
      });
    this.jobs.add(work);
    return work;
  }
  async settled() {
    await Promise.all([...this.jobs]);
  }

  private async acquire(
    ctx: Context,
    run: Run,
    settings: PluginSettings,
    dir: string,
    job: Flight,
    guard?: ClipboardGuard,
  ): Promise<CapturedImage[]> {
    const { api, directory: pluginDirectory } = this.host;
    const signal = job.controller.signal;
    const config = { api, pluginDirectory, cacheDirectory: dir };
    const visible = await api.IsVisible(ctx);
    signal.throwIfAborted();
    if (!job.current || (!visible && !job.silent)) return [];
    job.hidden = !visible;
    if (visible && !job.silent) {
      const willHide =
        run.source === "capture" || (run.action === "copy" && !run.selection);
      const ok = await this.host.update(
        ctx,
        run.resultId,
        willHide
          ? {}
          : { SubTitle: this.host.say("正在识别…", "Recognizing…") },
      );
      if (!ok || !job.current) return [];
    }
    // 在隐藏窗口和框选期间并行预热，回调只管空闲助手，绝不取消其它任务在途的识别。
    const release =
      run.source === "file"
        ? undefined
        : prepareWindows(settings, pluginDirectory);
    if (release) signal.addEventListener("abort", release, { once: true });
    try {
      if (
        visible &&
        (run.source === "capture" || (run.action === "copy" && !run.selection))
      ) {
        job.hidden = true;
        await api.HideApp(ctx);
      }
      if (guard) await guard.ready;
      signal.throwIfAborted();
      if (run.source === "capture") {
        const image = await new WoxScreenshotProvider(config).captureRegion(
          ctx,
          settings.screenshotCaptureMethod,
          settings.skipConfirmAfterSelection,
          signal,
        );
        return image ? [image] : [];
      }
      if (run.source === "clipboard") {
        const image = await new WindowsClipboardImageProvider(config).readImage(
          signal,
        );
        if (!image) throw new I18nError("noClipboard");
        return [image];
      }
      if (!run.files?.length) throw new I18nError("engine_image");
      return run.files.map((path) => ({ path, source: "file" }));
    } finally {
      if (release) {
        signal.removeEventListener("abort", release);
        release();
      }
    }
  }

  // 只记录慢截图或交付失败的耗时。助手数据也逐项筛选，不输出正文、路径、查询或错误内容。
  private async reportCapture(
    ctx: Context,
    t: CaptureTiming,
    ready: number,
    failed: boolean,
  ) {
    const done = performance.now();
    if (!failed && done - t.start < 850) return;
    // 某阶段中断时，将失败所费时间记给该阶段，而不是记给后续的排版或交付。
    const snap = t.snapshot ?? ready;
    const prepared = t.prepared ?? ready;
    const read = t.recognized ?? ready;
    const fields = [
      "totalMs=" + Math.round(done - t.start),
      "snapshotMs=" + Math.round(snap - t.start),
      "prepareMs=" + Math.round(prepared - snap),
      "engineMs=" + Math.round(read - prepared),
      "formatMs=" + Math.round(ready - read),
      "deliverMs=" + Math.round(done - ready),
      "failed=" + Number(failed),
    ];
    if (t.session !== undefined) fields.push("session=" + t.session);
    if (t.native) {
      const route = t.native.route;
      if (
        route === "rows" ||
        route === "detect" ||
        route === "retry" ||
        route === "blank"
      )
        fields.push("route=" + route);
      for (const key of [
        "loadMs",
        "decodeMs",
        "scanMs",
        "detectMs",
        "readMs",
        "refineMs",
        "rows",
      ]) {
        const value = t.native[key];
        if (typeof value === "number" && Number.isFinite(value) && value >= 0)
          fields.push(key + "=" + Math.round(value));
      }
    }
    await this.host.api.Log?.(
      ctx,
      "Warning",
      "Screenshot OCR timing " + fields.join(" "),
    );
  }

  private async perform(
    ctx: Context,
    run: Run,
    settings: PluginSettings,
    job: Flight,
  ) {
    const { host, session } = this;
    const signal = job.controller.signal;
    const epoch = this.historyGeneration;
    // 保护在取图前开始，与选区窗口/引擎启动并行；普通查看和翻译不启动剪贴板进程。
    const guard =
      run.action === "copy"
        ? beginClipboardGuard(host.directory, signal)
        : undefined;
    let id = "";
    try {
      let images: CapturedImage[];
      let dir: string;
      try {
        ({ id, dir } = await session.allocate());
        images = await this.acquire(ctx, run, settings, dir, job, guard);
      } finally {
        if (run.source === "capture") this.selecting = false;
      }
      if (!images.length) return;
      const timing =
        run.source === "capture" ? { start: performance.now() } : undefined;
      const record = await recognize({
        id,
        timing,
        dir,
        pluginDirectory: host.directory,
        settings,
        images,
        action: run.action,
        signal,
        onProgress: async (index, total) => {
          if (total > 1 && job.current && !job.hidden) {
            const ok = await host.update(ctx, run.resultId, {
              SubTitle:
                host.say("正在识别", "Recognizing") + " " + index + "/" + total,
            });
            if (!ok) job.current = false;
          }
        },
      });
      if (run.repair)
        await restoreBatch(
          record,
          run.repair.record,
          run.repair.index,
          dir,
          signal,
        );
      signal.throwIfAborted();
      const ready = performance.now();
      // 先发布到会话，再进入任何可能抛错、切换窗口或释放回调的宿主 API。
      session.remember(record);
      const live = () => !signal.aborted && job.current && this.active === job;
      const canDeliver = async () => {
        if (!live()) return false;
        const visible = await host.api.IsVisible(ctx);
        if (!live() || visible === job.hidden) return false;
        if (!job.hidden && !job.silent) {
          const ok = await host.update(ctx, run.resultId, {
            SubTitle: host.say("识别完成", "Recognition complete"),
          });
          if (!ok) return false;
        }
        return live();
      };
      const open = async () => {
        if (!(await canDeliver())) return false;
        job.navigating = true;
        // ShowApp 在 fresh 下清空查询。只在我们仍拥有隐藏窗口时唤起，再建立全新查询。
        if (job.hidden) {
          await host.api.ShowApp(ctx);
          job.hidden = false;
        }
        return live();
      };
      const none = !record.pages.some((p) => !p.error);
      const partial = !none && record.pages.some((p) => p.error);
      const route = none ? "retry" : "last";
      const show = async () => {
        if (run.selection) {
          if (!(await canDeliver())) return false;
          const text = combined(record);
          const first = record.pages.find((p) => p.error);
          const title = text
            ? compact(text)
            : host.message(first?.error || "empty");
          const label = host.say("展开结果", "Open results");
          const detail =
            record.pages.length > 1
              ? summary(host, record)
              : first
                ? host.say("重试或换引擎", "Retry or change engine")
                : record.pages[0].provider;
          const actions = [
            ...(text
              ? [
                  action(
                    host,
                    host.say("复制全文", "Copy all"),
                    (c) => host.copy(c, text),
                    true,
                    false,
                  ),
                ]
              : []),
            action(host, label, (c) => host.go(c, route), !text),
          ];
          if (text)
            actions.push(
              action(
                host,
                host.say("发送给目标插件", "Send to target"),
                async (c, a) => {
                  await this.send(
                    c,
                    settings.translateQueryPrefix,
                    textForTarget(record, settings),
                    a.ResultId,
                  );
                },
              ),
            );
          actions.push(...pageActions(text, host));
          // 不重开 Wox：ShowApp 会主动销毁 selection 查询。
          return host.update(ctx, run.resultId, {
            Title: title,
            SubTitle: detail,
            Icon: icon,
            Preview: textPreview(text || title, host),
            Actions: actions,
          });
        }
        if (!(await open())) return false;
        await host.go(ctx, route);
        return true;
      };
      try {
        if (none || partial || run.action === "view") {
          if (none && run.action === "copy" && !run.selection) {
            record.delivery = "failed";
            if (await canDeliver())
              await host.notify(
                ctx,
                host.message(record.pages[0].error!) + " · ocr retry",
              );
          } else {
            const presented = await show();
            record.delivery = none
              ? "failed"
              : presented
                ? "shown"
                : "superseded";
          }
        } else if (run.action === "copy") {
          if (!(await canDeliver())) {
            record.delivery = "superseded";
            return;
          }
          const text = combined(record);
          const copied = await guard!.copy(text, live, () =>
            host.copy(ctx, text),
          );
          if (!copied) {
            record.delivery = "superseded";
            if (live()) {
              if (run.selection) await show().catch(() => false);
              await host.notify(
                ctx,
                host.say(
                  "剪贴板已变化，未覆盖。用 ocr last 取字。",
                  "Clipboard changed. Kept the newer contents. See ocr last.",
                ),
              );
            }
            return;
          }
          record.delivery = "copied";
          if (run.selection) await show().catch(() => false);
          if (settings.copyNotice && live())
            await host.notify(
              ctx,
              host.say("已请求复制识别文字", "Sent text to the clipboard"),
            );
        } else {
          const sent = await host.handoff(
            ctx,
            settings.translateQueryPrefix,
            textForTarget(record, settings),
            open,
            // 仅本次即时交接可用；不写入历史，也不在重发时复用旧选区。
            { luxRef: run.luxRef, desktopRect: images[0].desktopRect },
          );
          record.delivery = sent ? "requested" : "superseded";
        }
      } catch (error) {
        record.delivery = "failed";
        if (!live()) return;
        const reason =
          error instanceof I18nError
            ? error.key
            : run.action === "view"
              ? "showFailed"
              : "sendFailed";
        if (run.action === "handoff" && !none) {
          // 仅交接异常时还原可复制的结果，绝不把识别文字当成全局搜索发出去。
          try {
            if (job.navigating) await host.go(ctx, route);
            else await show();
          } catch {
            /* ocr last 始终不依赖窗口回执。 */
          }
        }
        await host.notify(ctx, host.message(reason));
      } finally {
        if (timing && !signal.aborted)
          void this.reportCapture(
            ctx,
            timing,
            ready,
            none || record.delivery === "failed",
          ).catch(() => undefined);
        if (
          !none &&
          epoch === this.historyGeneration &&
          settings.historyMode !== "off"
        ) {
          await this.history
            .save(record, settings)
            .catch(() => host.notify(ctx, host.message("historyFailed")));
        }
      }
    } finally {
      guard?.close();
      if (id) await session.release(id);
    }
  }

  async send(ctx: Context, prefix: string, text: string, resultId: string) {
    try {
      await this.host.handoff(ctx, prefix, text, () =>
        this.host.stillVisible(ctx, resultId),
      );
    } catch (error) {
      throw error instanceof I18nError ? error : new I18nError("sendFailed");
    }
  }
}

export function compact(text: string) {
  const one = text.replace(/\s+/gu, " ").trim();
  return one.length > 108 ? one.slice(0, 106) + "…" : one;
}
export function summary(host: Host, record: RecognitionRecord) {
  const ok = record.pages.filter((p) => !p.error).length;
  return ok + "/" + record.pages.length + host.say(" 张成功", " recognized");
}

import type { Context, Result, ResultAction } from "@wox-launcher/wox-plugin";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import { action, Host, icon, type Words } from "./host";
import { Workflow, compact, summary, partialLabel } from "./workflow";
import {
  combined,
  deliveryOptions,
  textForTarget,
  mergeForTarget,
} from "./recognition";
import { highlightImage } from "./processing";
import { itemOccurrences } from "./processing/text";
import {
  correctionDraft,
  correctionForm,
  restoreOriginal,
  differencePreview,
  type CorrectionTarget,
} from "./corrections";
import { hasModels, modelKeys } from "./engines/models";
import { providerDisplayName } from "./ocr";
import { findProviderRow } from "./settings";
import {
  I18nError,
  bridgeProviders,
  type Box,
  type RecognitionRecord,
  type PluginSettings,
  type TextMode,
  type PageResult,
  type OcrProviderName,
} from "./types";

import { pageActions, textPreview } from "./preview";
export const imagePreview = (path: string) => ({
  PreviewType: "image" as const,
  PreviewData: "absolute:" + path,
  PreviewProperties: {},
});
export function info(Title: string, SubTitle = "", score = 100): Result {
  return { Title, SubTitle, Icon: icon, Score: score };
}

type Slot = "last" | "failed" | "opened";
const routes = { last: "last", failed: "retry", opened: "result" };
const names: Record<TextMode, [string, string]> = {
  corrected: ["结构校对", "Checked fields"],
  raw: ["原文", "Original"],
  smart: ["智能排版", "Smart"],
  plain: ["纯文本", "Plain"],
  single: ["单行", "Single line"],
  code: ["代码", "Code"],
};
const itemNames: Record<string, [string, string]> = {
  url: ["网址", "URL"],
  email: ["邮箱", "Email"],
  path: ["路径", "Path"],
  ip: ["IP", "IP"],
  number: ["数字", "Number"],
  error: ["错误码", "Error code"],
  datetime: ["日期时间", "Date / time"],
  color: ["颜色", "Color"],
};
function metadata(host: Host, p: PageResult) {
  const fallback = [
    p.captureFallback,
    p.fallback,
    p.engine !== "llm" && p.format !== "text" ? "fallback_format_plain" : "",
  ];
  return [
    p.provider,
    p.language,
    ...[...new Set(fallback)].map((k) => (k ? host.message(k) : "")),
    p.skipped
      ? host.say(
          "原图识别：格式或尺寸不适用滤镜",
          "Original used: filter unavailable for this format or size",
        )
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function contains(haystack: string, needle: string) {
  return !needle || haystack.toLowerCase().includes(needle.toLowerCase());
}
export class Results {
  private readonly host: Host;
  private readonly say: Words;
  private readonly highlights = new Map<string, string>();
  constructor(private readonly workflow: Workflow) {
    this.host = workflow.host;
    this.say = this.host.say;
  }
  // 校对会替换整个页对象。按对象复用行、段落和字段位置，翻页与关键词筛选不必重新解析长文。
  private readonly drafts = new WeakMap<
    PageResult,
    { mode: TextMode; draft: ReturnType<typeof correctionDraft> }
  >();
  private draftFor(page: PageResult, mode: TextMode) {
    const cached = this.drafts.get(page);
    if (cached?.mode === mode) return cached.draft;
    const draft = correctionDraft(page, mode);
    this.drafts.set(page, { mode, draft });
    return draft;
  }

  private copyAndSend(
    body: string,
    settings: PluginSettings,
    outgoing = body,
    batch?: RecognitionRecord,
  ): ResultAction[] {
    const { host, say } = this;
    const partial = batch?.pages.some((p) => p.error) ? batch : undefined;
    const prefix = batch?.reference
      ? say("另作新请求 · ", "New request · ")
      : "";
    return [
      action(
        host,
        partial ? partialLabel(host, partial, false) : say("复制", "Copy"),
        (ctx) => host.copy(ctx, body),
        true,
        false,
      ),
      action(
        host,
        prefix +
          (partial
            ? partialLabel(host, partial, true)
            : outgoing === body
              ? say("发送到 ", "Send to ")
              : say("合并段内折行后发送到 ", "Send paragraphs to ")) +
          settings.translateQueryPrefix,
        (ctx, a) =>
          this.workflow.send(
            ctx,
            settings.translateQueryPrefix,
            outgoing,
            a.ResultId,
          ),
      ),
      ...(outgoing !== body
        ? [
            action(
              host,
              prefix +
                (partial
                  ? say("按当前换行 · ", "As displayed · ") +
                    partialLabel(host, partial, true)
                  : say("按当前换行发送到 ", "Send as displayed to ")) +
                settings.translateQueryPrefix,
              (ctx, a) =>
                this.workflow.send(
                  ctx,
                  settings.translateQueryPrefix,
                  body,
                  a.ResultId,
                ),
            ),
          ]
        : []),
      ...pageActions(body, host),
    ];
  }

  private async navigate(
    ctx: Context,
    record: RecognitionRecord,
    resultId: string,
    route?: string,
  ) {
    const session = this.workflow.session;
    if (!(await this.host.stillVisible(ctx, resultId))) return;
    if (!session.open(record)) throw new I18nError("engine_image");
    await this.host.go(
      ctx,
      route ??
        (record === session.last
          ? "last"
          : record === session.failed
            ? "retry"
            : "result"),
    );
  }

  private correction(
    record: RecognitionRecord,
    page: PageResult,
    target: CorrectionTarget,
    name?: string,
  ) {
    const { host, say } = this;
    return correctionForm(
      say,
      target,
      async (ctx, id, changed) => {
        try {
          if (page === changed) return;
          if (!this.workflow.session.revise(record, page, changed)) {
            await host.notify(
              ctx,
              say(
                "结果已改变，请重新打开后校对。",
                "The result changed. Reopen it before editing.",
              ),
            );
            return;
          }
          await this.navigate(ctx, record, id);
        } catch {
          await host.notify(ctx, host.message("showFailed"));
        }
      },
      name,
    );
  }

  private pageEdits(
    record: RecognitionRecord,
    page: PageResult,
  ): ResultAction[] {
    const { host, say } = this;
    const draft = this.draftFor(page, record.mode);
    const actions: ResultAction[] = [
      this.correction(
        record,
        page,
        draft.page,
        record.pages.length === 1
          ? say("校对全文", "Edit full text")
          : undefined,
      ),
    ];
    if (page.original)
      actions.push(
        action(
          host,
          say("恢复引擎原文", "Restore original OCR"),
          async (ctx, a) => {
            if (
              this.workflow.session.revise(
                record,
                page,
                restoreOriginal(page, record.mode),
              )
            )
              await this.navigate(ctx, record, a.ResultId);
          },
        ),
      );
    return actions;
  }

  // 跨页编辑不按空行猜页界：保留页号，分别修改原来的页。
  editPages(): Result[] {
    const { host, say } = this;
    const record = this.workflow.session.opened;
    if (!record) return [info(host.message("engine_image"))];
    const rows = record.pages.flatMap((page, i) => {
      if (page.error) return [];
      const actions = this.pageEdits(record, page);
      actions[0].IsDefault = true;
      return [
        {
          ...info(
            say("校对图片 ", "Edit image ") +
              (i + 1) +
              " · " +
              compact(page.formatted),
            metadata(host, page),
            10000 - i,
          ),
          Preview: textPreview(page.formatted, host),
          Actions: actions,
        },
      ];
    });
    return [
      ...rows,
      {
        ...info(say("返回全文", "Back to full text"), "", 0),
        Actions: [
          action(
            host,
            say("返回全文", "Back to full text"),
            (ctx, a) => this.navigate(ctx, record, a.ResultId),
            true,
          ),
        ],
      },
    ];
  }

  recent(settings: PluginSettings): Result[] {
    const { host, say } = this;
    const rows = this.workflow.session.recent.map((record, i) => {
      const text = combined(record);

      const conf = { ...settings, ...deliveryOptions(settings, record.target) };
      return {
        ...info(
          compact(text),
          [
            new Date(record.at).toLocaleTimeString(host.zh ? "zh-CN" : "en-US"),
            record.reference ? say("补框", "Reference") : "",
            record.pages.length > 1
              ? summary(host, record)
              : record.pages[0].provider,
            i === 0 ? say("最新", "Latest") : "",
          ]
            .filter(Boolean)
            .join(" · "),
          1000 - i,
        ),
        Preview: textPreview(text, host),
        Actions: [
          action(
            host,
            say("打开识别结果", "Open result"),
            (ctx, a) => this.navigate(ctx, record, a.ResultId),
            true,
          ),
          ...this.copyAndSend(
            text,
            conf,
            textForTarget(record, conf),
            record,
          ).map((a) => ({ ...a, IsDefault: false })),
        ],
      };
    });
    return rows.length
      ? rows
      : [info(say("本次会话还没有识别结果", "No results in this session"))];
  }

  compare(): Result[] {
    const { host, say } = this;
    const session = this.workflow.session;
    const record = session.opened;
    const trial = record && session.candidates.get(record);
    if (!record || !trial)
      return [
        info(
          say("这次对照已结束", "This comparison is no longer active"),
          "ocr last",
        ),
      ];
    const before = record.pages[trial.index];
    const after = trial.page;
    const diff = differencePreview(before.formatted, after.formatted, say);
    const adopt = action(
      host,
      say("采用候选 · 可撤销", "Use candidate · Undo available"),
      async (ctx, a) => {
        if (
          session.candidates.get(record) !== trial ||
          !session.revise(record, before, after)
        )
          return;
        await this.navigate(ctx, record, a.ResultId);
      },
      true,
    );
    const keep = action(
      host,
      say("保留当前结果", "Keep current result"),
      async (ctx, a) => {
        if (session.candidates.get(record) !== trial) return;
        session.candidates.delete(record);
        await this.navigate(ctx, record, a.ResultId);
      },
    );
    const item = (page: PageResult, label: string, score: number) => ({
      ...info(
        label + " · " + compact(page.formatted),
        metadata(host, page),
        score,
      ),
      Preview: textPreview(page.formatted, host),
      Actions: [
        adopt,
        keep,
        action(
          host,
          say("复制", "Copy"),
          (ctx) => host.copy(ctx, page.formatted),
          false,
          false,
        ),
        ...pageActions(page.formatted, host),
      ],
    });
    return [
      {
        ...info(
          (record.pages.length > 1 ? "#" + (trial.index + 1) + " · " : "") +
            (before.formatted === after.formatted
              ? say("文字相同", "Identical text")
              : say(
                  "识别差异 · − 当前 / + 候选",
                  "Differences · − Current / + Candidate",
                )),
          before.provider +
            " → " +
            after.provider +
            " · " +
            say("未替换 · 回车采用", "Not applied · Enter to adopt"),
          1000,
        ),
        Preview: textPreview(diff, host),
        Actions: [adopt, keep, ...pageActions(diff, host)],
      },
      item(after, say("候选", "Candidate"), 900),
      item(before, say("当前", "Current"), 800),
    ];
  }

  private reviewActions(record: RecognitionRecord): ResultAction[] {
    const { host, say } = this;
    const session = this.workflow.session;
    const actions: ResultAction[] = [];
    if (session.candidates.has(record))
      actions.push(
        action(
          host,
          say("查看重识别差异", "Compare recognition results"),
          (c, a) => this.navigate(c, record, a.ResultId, "result compare"),
        ),
      );
    if (session.canUndo(record))
      actions.push(
        action(
          host,
          say("撤销上次修改", "Undo last change"),
          async (ctx, a) => {
            if (session.undo(record))
              await this.navigate(ctx, record, a.ResultId);
          },
        ),
      );
    if (record.pages.length === 1)
      actions.push(...this.pageEdits(record, record.pages[0]));
    else
      actions.push(
        action(host, say("校对全文 · 逐页", "Edit full text by page"), (c, a) =>
          this.navigate(c, record, a.ResultId, "result edit"),
        ),
      );
    const i = session.recent.indexOf(record);
    if (i >= 0) {
      const older = session.recent[i + 1],
        newer = session.recent[i - 1];
      if (older)
        actions.push(
          action(host, say("上一条识别", "Previous result"), (c, a) =>
            this.navigate(c, older, a.ResultId),
          ),
        );
      if (newer)
        actions.push(
          action(host, say("下一条识别", "Next result"), (c, a) =>
            this.navigate(c, newer, a.ResultId),
          ),
        );
      if (session.recent.length > 1)
        actions.push(
          action(host, say("回看本次会话", "Recent in this session"), (c) =>
            host.go(c, "result recent"),
          ),
        );
    }
    return actions;
  }

  private imageActions(
    record: RecognitionRecord,
    page: PageResult,
    body: string,
    boxes: Box[],
  ): ResultAction[] {
    const { host, say } = this;
    const image = page.imagePath;
    if (!image) return [];
    const actions: ResultAction[] = [];
    if (boxes.length) {
      actions.push(
        action(host, say("定位到原图", "Locate in image"), async (ctx, a) => {
          const session = this.workflow.session;
          const dir = session.directory(record.id);
          if (!dir) return;
          session.hold(record.id);
          const path = join(dir, "focus-" + randomUUID() + ".png");
          try {
            await highlightImage(image, boxes, path);
            const visible = await host.update(ctx, a.ResultId, {
              Preview: imagePreview(path),
            });
            if (!visible) {
              await unlink(path).catch(() => undefined);
              return;
            }
            // 同一会话只缓存最近一份高亮副本，避免大图按行累积。
            const previous = this.highlights.get(record.id);
            this.highlights.clear();
            this.highlights.set(record.id, path);
            if (previous) await unlink(previous).catch(() => undefined);
          } catch {
            await host.update(ctx, a.ResultId, {
              Preview: imagePreview(image),
            });
            await host.notify(ctx, host.message("previewFailed"));
          } finally {
            await session.release(record.id);
          }
        }),
      );
    }
    actions.push(
      action(host, say("查看原图", "Show image"), async (ctx, a) => {
        await host.update(ctx, a.ResultId, { Preview: imagePreview(image) });
      }),
    );
    if (body)
      actions.push(
        action(host, say("切回文字预览", "Show text"), async (ctx, a) => {
          await host.update(ctx, a.ResultId, {
            Preview: textPreview(body, host),
          });
        }),
      );
    return actions;
  }

  private retries(
    record: RecognitionRecord,
    page: PageResult,
    settings: PluginSettings,
  ): ResultAction[] {
    const { host, say } = this;
    const path = page.imagePath;
    if (!path) return [];
    const choices = new Set<OcrProviderName>([
      page.engine,
      settings.defaultOcrProvider,
    ]);
    if (process.platform === "win32") {
      for (const key of modelKeys)
        if (hasModels(settings.modelsRoot, key)) choices.add(key);
      choices.add("windows_app_sdk");
    }
    choices.add("offline");
    for (const key of [...bridgeProviders, "llm"] as const) {
      if (findProviderRow(settings, key)) choices.add(key);
    }
    const retry = (engine: OcrProviderName, noFilter = false) => {
      const provider = providerDisplayName(
        engine,
        findProviderRow(settings, engine),
      );
      const same = engine === page.engine;
      const effect =
        engine === "llm"
          ? same
            ? say("再次发送图片给视觉模型", "Resend image to vision model")
            : say("发送图片给视觉模型", "Send image to vision model")
          : engine.startsWith("bridge")
            ? say("将图片交给 ", "Pass image to ") + provider
            : provider;
      const title =
        (noFilter
          ? say("关闭滤镜重新识别 · ", "Retry without filters · ")
          : same
            ? say("相同条件重试 · ", "Retry with same settings · ")
            : say("重新识别 · ", "Recognize again · ")) + effect;
      return action(
        host,
        title,
        async (ctx, a) => {
          const session = this.workflow.session;
          const index = record.pages.indexOf(page);
          if (index < 0 || !session.owns(record))
            throw new I18nError("engine_image");
          session.hold(record.id);
          try {
            // 换引擎只查看新结果，不重放原先的复制/联动副作用。
            await this.workflow.start(
              ctx,
              {
                key: "retry:" + a.ResultId,
                source: "file",
                files: [path],
                action: "view",
                repair: { record, index },
                resultId: a.ResultId,
              },
              {
                ...settings,
                defaultOcrProvider: engine,
                allowSystemFallback: false,
                textMode: record.mode,
                format: page.format,
                imageMode: noFilter ? "none" : page.imageMode,
              },
            );
          } finally {
            await session.release(record.id);
          }
        },
        !!page.error && !noFilter && engine === page.engine,
      );
    };
    const result = [...choices].map((e) => retry(e));
    if (page.filterApplied && page.imageMode !== "none")
      result.push(retry(page.engine, true));
    return result;
  }

  private full(
    record: RecognitionRecord,
    slot: Slot,
    settings: PluginSettings,
    text: string,
    outgoing: string,
  ): Result {
    const { host, say } = this;
    const single = record.pages.length === 1 ? record.pages[0] : undefined;
    const detail = single ? metadata(host, single) : summary(host, record);
    const actions = this.copyAndSend(text, settings, outgoing, record);
    const canReturn =
      record.reference && this.workflow.session.referenceFor(record);
    if (canReturn)
      actions.splice(
        1,
        0,
        action(
          host,
          say("作为参考返回 LuxTranslate", "Return reference to LuxTranslate"),
          (ctx, a) =>
            this.workflow.returnReference(
              ctx,
              record,
              textForTarget(record, {
                ...settings,
                translateQueryPrefix: "tr",
              }),
              a.ResultId,
            ),
        ),
      );
    actions.push(...this.reviewActions(record));
    if (single) actions.push(...this.imageActions(record, single, text, []));
    for (const mode of Object.keys(names) as TextMode[]) {
      if (mode === record.mode) continue;
      actions.push(
        action(
          host,
          say("排版 · ", "Format · ") + say(...names[mode]),
          async (ctx) => {
            if (this.workflow.session[slot]?.id !== record.id) return;
            this.workflow.session.format(record, mode);
            await host.go(ctx, routes[slot]);
          },
        ),
      );
    }
    if (single) actions.push(...this.retries(record, single, settings));
    const state = canReturn
      ? say("参考待返回 · ", "Reference pending · ")
      : record.delivery === "failed"
        ? say("交付未完成 · ", "Delivery failed · ")
        : record.delivery === "superseded"
          ? say("未自动交付 · ", "Not delivered · ")
          : "";
    return {
      ...info(
        (record.pages.some((p) => p.error)
          ? say("部分文字", "Partial text")
          : say("全文", "Full text")) +
          " · " +
          say(...names[record.mode]) +
          "   " +
          compact(text),
        state +
          detail +
          " · " +
          (record.pages.some((p) => p.error)
            ? say("回车只复制成功页", "Enter copies successful pages only")
            : text.length > 2000
              ? say(
                  "操作菜单可翻页 · 回车复制全文",
                  "Page in Actions · Enter copies everything",
                )
              : say(
                  "回车复制 · 追加关键词筛选",
                  "Enter to copy · Type to filter",
                )),
        10000,
      ),
      Preview: textPreview(text, host),
      Actions: actions,
    };
  }

  view(
    slot: Slot,
    settings: PluginSettings,
    filter = "",
    offset = 0,
  ): Result[] {
    const { host, say } = this;
    const record = this.workflow.session[slot];
    if (!record)
      return [
        info(
          say("当前会话没有对应的识别结果", "No result in this session"),
          "ocr capture",
        ),
      ];
    settings = { ...settings, ...deliveryOptions(settings, record.target) };
    const partial = record.pages.some((p) => p.error);
    const found: Result[] = [];
    const pageSize = 36;
    let matches = 0;
    function add(
      title: string,
      sub: string,
      body: string,
      make: () => Pick<Result, "Actions" | "Preview">,
    ) {
      if (!contains(title + " " + sub + " " + body, filter)) return;
      matches++;
      if (matches <= offset || matches > offset + pageSize) return;
      found.push({ ...info(title, sub, 9000 - found.length), ...make() });
    }
    const text = combined(record),
      raw = combined(record, true);
    const outgoing = textForTarget(record, settings);
    if (!offset && !filter && text)
      found.push(this.full(record, slot, settings, text, outgoing));
    if (!offset && raw && raw !== text) {
      add(
        (partial ? say("部分 · ", "Partial · ") : "") +
          (record.pages.some((p) => p.original)
            ? say("引擎原文", "Original OCR")
            : say("未经整理的原文", "Original text")),
        compact(raw),
        raw,
        () => ({
          Preview: textPreview(raw, host),
          Actions: this.copyAndSend(raw, settings, raw, record),
        }),
      );
    }
    if (outgoing && outgoing !== text) {
      add(
        (partial ? say("部分 · ", "Partial · ") : "") +
          say("译前排版 · 自然段", "Translation input · Paragraphs"),
        compact(outgoing),
        outgoing,
        () => ({
          Preview: textPreview(outgoing, host),
          Actions: this.copyAndSend(outgoing, settings, outgoing, record),
        }),
      );
    }
    const multi = record.pages.length > 1;
    for (const [i, page] of record.pages.entries()) {
      const label = multi ? say("图片 ", "Image ") + (i + 1) + " · " : "";
      const image = page.imagePath;
      if (page.error) {
        add(label + host.message(page.error), metadata(host, page), "", () => ({
          ...(image ? { Preview: imagePreview(image) } : {}),
          Actions: [
            ...this.retries(record, page, settings),
            ...this.imageActions(record, page, "", []),
          ],
        }));
      } else if (multi) {
        add(
          label + compact(page.formatted),
          metadata(host, page),
          page.formatted,
          () => ({
            Preview: textPreview(page.formatted, host),
            Actions: [
              ...this.copyAndSend(
                page.formatted,
                settings,
                textForTarget(record, settings, page),
              ),
              ...this.pageEdits(record, page),
              ...this.imageActions(record, page, page.formatted, []),
              ...this.retries(record, page, settings),
            ],
          }),
        );
      }
    }
    // 长图按页构建可执行动作，筛选针对完整文本；截短的只有单行标题。
    for (const [i, page] of record.pages.entries()) {
      if (page.error) continue;
      const label = multi ? "#" + (i + 1) + " · " : "";
      const draft = this.draftFor(page, record.mode);
      const part = (
        name: string,
        text: string,
        target: () => CorrectionTarget,
        send = text,
      ) =>
        add(compact(text), label + name, text, () => {
          const edit = target();
          return {
            Preview: textPreview(text, host),
            Actions: [
              ...this.copyAndSend(
                text,
                settings,
                send,
                record.reference ? record : undefined,
              ),
              this.correction(record, page, edit),
              ...this.imageActions(record, page, text, edit.boxes),
            ],
          };
        });
      for (const item of itemOccurrences(draft.lookup)) {
        const edit = draft.field(item.start, item.end);
        part(
          say(...itemNames[item.type]) +
            " · " +
            say("行 ", "Line ") +
            (edit.lineIndex + 1),
          item.text,
          () => edit,
        );
      }
      for (const [j, group] of draft.paragraphs.entries()) {
        if (draft.paragraphs.length > 1 || group.source.includes("\n")) {
          const body = record.mode === "smart" ? group.text : group.source;
          part(
            say("段落 ", "Paragraph ") + (j + 1),
            body,
            () => draft.paragraph(j),
            mergeForTarget(settings, record.mode, page) ? group.text : body,
          );
        }
      }
      for (const [j, line] of draft.lines.entries()) {
        if (line.text.trim())
          part(
            say("行 ", "Line ") +
              (j + 1) +
              (line.language ? " · " + line.language : ""),
            line.text,
            () => draft.line(j),
          );
      }
    }
    if (!found.length)
      found.push(info(say("没有匹配的文字", "No matching text"), filter));
    const move = (title: string, to: number) => ({
      ...info(title, "", 10),
      Actions: [
        action(
          host,
          title,
          (c, a) =>
            this.navigate(
              c,
              record,
              a.ResultId,
              "result page opened " + to + " " + filter,
            ),
          true,
        ),
      ],
    });
    if (matches > offset + pageSize)
      found.push(move(say("下一页", "Next page"), offset + pageSize));
    if (offset > 0)
      found.push(
        move(say("上一页", "Previous page"), Math.max(0, offset - pageSize)),
      );
    if (!offset && !filter && this.workflow.session.recent.length > 1) {
      const title = say("回看本次会话", "Recent in this session");
      found.push({
        ...info(
          title,
          say(
            "最近 5 次 · 不开启长期历史",
            "Last 5 results · No saved history required",
          ),
          1,
        ),
        Actions: [
          action(host, title, (c) => host.go(c, "result recent"), true),
        ],
      });
    }
    return found;
  }

  async history(settings: PluginSettings, filter: string): Promise<Result[]> {
    const { host, say } = this;
    const history = this.workflow.history;
    const entries = await history.list(settings).catch(() => {
      throw new I18nError("historyFailed");
    });
    const results = entries
      .filter((r) => contains(combined(r, true) + " " + combined(r), filter))
      .map((record, index) => {
        const text = combined(record);
        const remove = action(
          host,
          say("从历史中删除", "Delete from history"),
          async (ctx, a) => {
            await history.remove(record.id);
            if (await host.stillVisible(ctx, a.ResultId))
              await host.go(ctx, "history");
          },
        );
        return {
          ...info(
            compact(text),
            new Date(record.at).toLocaleString(host.zh ? "zh-CN" : "en-US") +
              " · " +
              summary(host, record),
            10000 - index,
          ),
          Preview: textPreview(text, host),
          Actions: [
            action(
              host,
              say("打开识别结果", "Open result"),
              async (ctx, a) => {
                await this.workflow.session.openHistory(record);
                if (await host.stillVisible(ctx, a.ResultId))
                  await host.go(ctx, "result");
              },
              true,
            ),
            ...this.copyAndSend(
              text,
              settings,
              textForTarget(record, settings),
              record.pages.some((p) => p.error) ? record : undefined,
            ).map((a) => ({
              ...a,
              IsDefault: false,
            })),
            remove,
          ],
        } as Result;
      });
    if (!results.length)
      results.push(
        info(
          settings.historyMode === "off"
            ? say("长期历史已关闭", "Saved history is off")
            : say("未找到记录", "No matching history"),
          say("本次会话请用 ocr last", "Use ocr last for the current session"),
        ),
      );
    const label = say("清空插件保存的历史…", "Clear saved OCR history…");
    results.push({
      ...info(
        label,
        say("不影响 Wox 自己的记录", "Does not change Wox history"),
        1,
      ),
      Actions: [action(host, label, (c) => host.go(c, "result clear"), true)],
    });
    return results;
  }
  confirm(): Result[] {
    const { host, say } = this;
    const back = say("取消并返回历史", "Cancel and return to history");
    const erase = say(
      "永久删除全部 OCR 历史和存图",
      "Permanently erase all saved OCR history and images",
    );
    return [
      {
        ...info(back),
        Actions: [action(host, back, (ctx) => host.go(ctx, "history"), true)],
      },
      {
        ...info(erase, "", 50),
        Actions: [
          action(
            host,
            erase,
            async (ctx, a) => {
              this.workflow.invalidateHistory();
              await this.workflow.history.clear();
              if (await host.stillVisible(ctx, a.ResultId))
                await host.go(ctx, "history");
            },
            true,
          ),
        ],
      },
    ];
  }
}

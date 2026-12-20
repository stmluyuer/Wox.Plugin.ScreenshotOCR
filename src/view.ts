import type { Result, ResultAction } from "@wox-launcher/wox-plugin";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import { action, Host, icon, type Words } from "./host";
import { Workflow, compact, summary } from "./workflow";
import {
  combined,
  reformat,
  textForTarget,
  mergeForTarget,
} from "./recognition";
import {
  extractItems,
  highlightImage,
  paragraphLayout,
  formatText,
} from "./processing";
import { repairStructuredText } from "./processing/repair";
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
  private copyAndSend(
    body: string,
    settings: PluginSettings,
    outgoing = body,
  ): ResultAction[] {
    const { host, say } = this;
    return [
      action(
        host,
        say("复制", "Copy"),
        (ctx) => host.copy(ctx, body),
        true,
        false,
      ),
      action(
        host,
        (outgoing === body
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
              say("按当前换行发送到 ", "Send as displayed to ") +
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
      const title = noFilter
        ? say("关闭滤镜重新识别", "Retry without filters")
        : engine === "llm"
          ? say(
              "将图片发送给视觉模型重识别",
              "Send image to vision model for OCR",
            )
          : say("重新识别 · ", "Recognize again · ") +
            providerDisplayName(engine, findProviderRow(settings, engine));
      return action(
        host,
        title,
        async (ctx, a) => {
          const session = this.workflow.session;
          if (!session.directory(record.id))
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
                repair: { record, index: record.pages.indexOf(page) },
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
    if (page.imageMode !== "none") result.push(retry(page.engine, true));
    return result;
  }

  private full(
    record: RecognitionRecord,
    slot: Slot,
    settings: PluginSettings,
  ): Result {
    const { host, say } = this;
    const text = combined(record);
    const single = record.pages.length === 1 ? record.pages[0] : undefined;
    const detail = single ? metadata(host, single) : summary(host, record);
    const actions = this.copyAndSend(
      text,
      settings,
      textForTarget(record, settings),
    );
    if (single) actions.push(...this.imageActions(record, single, text, []));
    for (const mode of Object.keys(names) as TextMode[]) {
      if (mode === record.mode) continue;
      actions.push(
        action(
          host,
          say("排版 · ", "Format · ") + say(...names[mode]),
          async (ctx) => {
            if (this.workflow.session[slot]?.id !== record.id) return;
            this.workflow.session[slot] = reformat(record, mode);
            await host.go(ctx, routes[slot]);
          },
        ),
      );
    }
    if (single) actions.push(...this.retries(record, single, settings));
    const state =
      record.delivery === "failed"
        ? say("交付未完成 · ", "Delivery failed · ")
        : "";
    return {
      ...info(
        say("全文", "Full text") +
          " · " +
          say(...names[record.mode]) +
          "   " +
          compact(text),
        state +
          detail +
          " · " +
          (text.length > 2000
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
    if (!offset && !filter && combined(record))
      found.push(this.full(record, slot, settings));
    if (
      !offset &&
      record.mode !== "raw" &&
      combined(record, true) &&
      combined(record, true) !== combined(record)
    ) {
      const raw = combined(record, true);
      add(say("未经整理的原文", "Original text"), compact(raw), raw, () => ({
        Preview: textPreview(raw, host),
        Actions: this.copyAndSend(raw, settings),
      }));
    }
    const outgoing = textForTarget(record, settings);
    if (outgoing && outgoing !== combined(record)) {
      add(
        say("译前排版 · 自然段", "Translation input · Paragraphs"),
        compact(outgoing),
        outgoing,
        () => ({
          Preview: textPreview(outgoing, host),
          Actions: this.copyAndSend(outgoing, settings),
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
      const part = (
        name: string,
        text: string,
        boxes: () => Box[],
        send = text,
      ) =>
        add(compact(text), label + name, text, () => ({
          Preview: textPreview(text, host),
          Actions: [
            ...this.copyAndSend(text, settings, send),
            ...this.imageActions(record, page, text, boxes()),
          ],
        }));
      // 校对只改变派生文本；定位仍用原始行的坐标。代码及原文模式不静默改写。
      const corrected = record.mode === "corrected" || record.mode === "smart";
      const lookup = corrected
        ? formatText(page.text, "corrected", page.lines)
        : page.text;
      const lines =
        corrected && lookup !== page.text
          ? page.lines.map((line) => ({
              ...line,
              text: repairStructuredText(line.refined || line.text),
            }))
          : page.lines;
      for (const item of extractItems(lookup)) {
        part(say(...itemNames[item.type]), item.text, () =>
          lines
            .filter((l) => l.text.includes(item.text) && l.box)
            .map((l) => l.box!),
        );
      }
      const { paragraphs } = paragraphLayout(
        lookup,
        lines,
        record.mode === "smart",
      );
      for (const [j, group] of paragraphs.entries()) {
        if (paragraphs.length > 1 || group.source.includes("\n")) {
          const body = record.mode === "smart" ? group.text : group.source;
          part(
            say("段落 ", "Paragraph ") + (j + 1),
            body,
            () => group.boxes,
            mergeForTarget(settings, record.mode, page) ? group.text : body,
          );
        }
      }
      for (const [j, line] of lines.entries()) {
        if (line.text.trim())
          part(
            say("行 ", "Line ") +
              (j + 1) +
              (line.language ? " · " + line.language : ""),
            line.text,
            () => (line.box ? [line.box] : []),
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
          (c) => host.go(c, "result page " + slot + " " + to + " " + filter),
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

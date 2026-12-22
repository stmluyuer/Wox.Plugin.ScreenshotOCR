import type {
  Context,
  Plugin,
  PluginInitParams,
  Query,
  Result,
  ResultAction,
} from "@wox-launcher/wox-plugin";
import { basename, extname } from "node:path";
import { existsSync } from "node:fs";
import { canAutoExecute, parseCommand, type OcrCommand } from "./commands";
import {
  getSetting,
  readSettingValues,
  parseSettings,
  loadSettings,
  isLocalOcrProvider,
} from "./settings";
import { SettingsPage, modelActionKey } from "./settings-page";
import {
  LocalModels,
  packs,
  hasModels,
  modelKeys,
  type ModelKey,
} from "./engines/models";
import { Host, action, sessionID } from "./host";
import { Workflow } from "./workflow";
import { HistoryStore } from "./storage";
import { Results, info, imagePreview } from "./view";
import { errorKey, options } from "./recognition";
import { providerDisplayName } from "./ocr";
import type { FinishAction, PluginSettings } from "./types";

const supported = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".bmp",
  ".gif",
  ".webp",
  ".tiff",
  ".tif",
  ".jfif",
  ".heic",
  ".heif",
  ".avif",
]);
type Command = Extract<OcrCommand, { kind: "image" }>;

export class ScreenshotOCR {
  host!: Host;
  workflow!: Workflow;
  private results!: Results;
  private models!: LocalModels;
  private cache?: Promise<PluginSettings>;
  private revision = 0;
  private lastAuto = "";
  private cleanup?: NodeJS.Timeout;

  async init(ctx: Context, params: PluginInitParams) {
    const host = (this.host = new Host(params));
    const data = await host.init(ctx);
    this.models = new LocalModels(data, host.directory);
    const history = new HistoryStore(data);
    const workflow = (this.workflow = new Workflow(host, history));
    await workflow.session.init();
    this.results = new Results(workflow);
    const api = host.api;
    const maintenance = async () => {
      try {
        await history.maintain(await this.settings(ctx));
      } catch {
        /* 历史打开或写入时再显示存储错误。 */
      }
    };
    const page = new SettingsPage(this.models.root);
    await api.OnSettingChanged(ctx, (c, key, value) => {
      if (!key.startsWith("ocr3_")) return;
      if (key === modelActionKey) {
        if (process.platform === "win32" && value)
          this.modelSettingAction(c, value);
        return;
      }
      page.update(key, value);
      if (key === "ocr3_settings_section") return;
      this.cache = undefined;
      workflow.invalidateHistory();
      if (key.startsWith("ocr3_history_")) void maintenance();
    });
    // Node 宿主同步请求动态定义；先复用启动时的设置读取，之后由变更回调更新。
    const [values, section] = await Promise.all([
      readSettingValues(api, ctx),
      getSetting(api, ctx, "ocr3_settings_section", "closed"),
    ]);
    page.initialize(values, section);
    this.cache = Promise.resolve(parseSettings(values, this.models.root));
    await api.OnGetDynamicSetting(ctx, (_ctx, key) => page.definition(key));
    await api.OnLeavePluginQuery(ctx, (c) => workflow.leave(c));
    await api.OnUnload(ctx, () => this.dispose());
    await maintenance();
    this.cleanup = setInterval(() => void maintenance(), 3600_000);
    this.cleanup.unref();
  }
  async dispose() {
    this.revision++;
    clearInterval(this.cleanup);
    this.models.close();
    await this.workflow.shutdown();
  }
  private settings(ctx: Context) {
    return (this.cache ??= loadSettings(this.host.api, ctx, this.models.root));
  }

  private installedModels() {
    return modelKeys
      .filter((key) => hasModels(this.models.root, key))
      .map((key) => packs[key].name)
      .join(" / ");
  }

  private modelSettingAction(ctx: Context, value: string) {
    const { host } = this;
    const key = modelKeys.find((k) => k === value);
    if (!key && value !== "status") return;
    // Wox 只在值变化时通知。立即复位，允许连续操作同一模型；启动时不重放保存值。
    void host.api.SaveSetting(ctx, modelActionKey, "", false).catch(() =>
      host.notify(
        ctx,
        host.say(
          "模型菜单未能复位。要重复操作，请先选择其他选项。",
          "Could not reset the model menu. Choose another option before repeating the action.",
        ),
      ),
    );
    if (key) {
      void this.installModel(ctx, key);
      return;
    }
    const names = this.installedModels();
    void host.notify(
      ctx,
      names
        ? host.say("已安装：", "Installed: ") + names
        : host.say("尚未安装本地增强模型。", "No local OCR models installed."),
    );
  }

  private async installModel(
    ctx: Context,
    key: ModelKey,
    row?: { id: string; subtitle: string },
  ) {
    const { models, host } = this;
    const { say } = host;
    if (models.busy) {
      await host.notify(
        ctx,
        say(
          "已有模型正在校验或下载，请完成后重试。",
          "A model is being checked or downloaded. Try again when it finishes.",
        ),
      );
      return;
    }
    const name = packs[key].name;
    const started = row
      ? undefined
      : host.notify(
          ctx,
          say("正在校验或下载 ", "Checking or downloading ") + name,
        );
    let title: string;
    try {
      await models.install(key);
      this.cache = undefined;
      title = say("本地模型已安装 · ", "Installed · ") + name;
    } catch {
      title =
        name +
        say(
          " 校验或下载失败，请检查网络后重试。",
          " could not be verified or downloaded. Check your network and try again.",
        );
    }
    if (row)
      await host.update(ctx, row.id, { Title: title, SubTitle: row.subtitle });
    await started;
    await host.notify(ctx, title);
  }

  private modelMenu(): Result[] {
    const { models, host } = this;
    const { say } = host;
    if (process.platform !== "win32")
      return [
        info(
          say(
            "内置 PP-OCR 需要 Windows x64",
            "The bundled PP-OCR engine requires Windows x64",
          ),
          say("其他平台可选择 Tesseract", "Use Tesseract on other platforms"),
        ),
      ];
    const running = say(
      "正在校验或下载模型…",
      "Checking or downloading models…",
    );
    const notice = say(
      "仅下载所选模型，在本机校验，不发送截图。",
      "Downloads only the selected models. Checks them locally, never sends screenshots.",
    );
    if (models.busy) return [info(running, notice)];
    const rows = modelKeys.map((key, index): Result => {
      const pack = packs[key];
      const installed = hasModels(models.root, key);
      const size = ((pack.det + pack.rec) / 1048576).toFixed(1) + " MiB";
      const label = installed
        ? say("校验并修复模型", "Verify and repair models")
        : say("下载本地模型", "Download local models");
      const ready = say("本地模型已安装 · ", "Installed · ") + pack.name;
      const hint =
        key === "paddle_v6"
          ? say(
              "本地默认首选 · 失败或空结果时回退 Windows OCR",
              "Local default · Windows OCR if unavailable or empty",
            )
          : say(
              "可在设置、预设或结果操作中单独选用",
              "Choose in settings, presets or result actions",
            );
      return {
        ...info(
          installed ? ready : say("安装 ", "Install ") + pack.name,
          size + " · " + hint,
          110 - index,
        ),
        Actions: [
          action(
            host,
            label,
            async (ctx, a) => {
              if (models.busy || !(await host.stillVisible(ctx, a.ResultId)))
                return;
              if (
                !(await host.update(ctx, a.ResultId, {
                  Title: running,
                  SubTitle: pack.name + " · " + notice,
                }))
              )
                return;
              void this.installModel(ctx, key, {
                id: a.ResultId,
                subtitle: size + " · " + hint,
              });
            },
            true,
          ),
        ],
      };
    });
    rows.push(info("RapidAI / RapidOCR · ModelScope", notice, 50));
    return rows;
  }

  private runRow(
    query: Query,
    settings: PluginSettings,
    cmd: Command,
    key: string,
    score = 100,
    shortcut?: string,
  ): Result {
    const host = this.host;
    const say = host.say;
    const selected = options(settings, cmd.preset);
    const target = cmd.luxRef ? "LuxTranslate" : selected.translateQueryPrefix;
    const label =
      cmd.source === "capture"
        ? cmd.action === "copy"
          ? say("截图并复制文字", "Capture and copy text")
          : cmd.action === "handoff"
            ? say("截图并发送到 ", "Capture and send to ") + target
            : say("截图并查看文字", "Capture and view text")
        : cmd.source === "clipboard"
          ? say("识别剪贴板图片", "Recognize clipboard image")
          : cmd.filePath
            ? basename(cmd.filePath)
            : say("选择图片文件", "Choose an image");
    const first = cmd.preset?.name || label;
    const verbs: Record<FinishAction, string> = {
      view: say("识别并查看", "Recognize and view"),
      copy: say("识别并复制", "Recognize and copy"),
      handoff: say("识别并发送到 ", "Recognize and send to ") + target,
    };
    const actions: ResultAction[] = [
      cmd.action,
      ...(["view", "copy", "handoff"] as const).filter((a) => a !== cmd.action),
    ].map((verb, i) =>
      action(
        host,
        verbs[verb],
        (ctx, a) =>
          this.workflow.start(
            ctx,
            {
              key,
              owner: sessionID(ctx, query),
              source: cmd.source,
              files: cmd.filePath ? [cmd.filePath] : undefined,
              preset: cmd.preset,
              action: verb,
              luxRef: verb === "handoff" ? cmd.luxRef : undefined,
              resultId: a.ResultId,
            },
            settings,
          ),
        i === 0,
      ),
    );
    const sub = [
      shortcut,
      providerDisplayName(selected.defaultOcrProvider),
      verbs[cmd.action],
    ]
      .filter(Boolean)
      .join("  ·  ");
    return {
      ...info(first, sub, score),
      Actions: actions,
      ...(cmd.filePath && existsSync(cmd.filePath)
        ? { Preview: imagePreview(cmd.filePath) }
        : {}),
    };
  }

  private menu(query: Query, s: PluginSettings, key: string): Result[] {
    const { host, workflow } = this;
    const { say } = host;
    const order = {
      capture: "capture",
      clipboard: "cb",
      handoff: "tr",
      copy: "copy",
    };
    const rows: Result[] = [];
    const link = (label: string, route: string, help = "") => {
      rows.push({
        ...info(
          label,
          host.trigger + " " + route + (help ? " · " + help : ""),
          1000 - rows.length,
        ),
        Actions: [action(host, label, (c) => host.go(c, route), true)],
      });
    };
    const commands = new Set([
      order[s.defaultCommand],
      "capture",
      "copy",
      "cb",
      "tr",
      ...s.presets.map((p) => p.command),
    ]);
    for (const name of commands) {
      const preset = s.presets.find((p) => p.command === name);
      if (preset?.source === "file") {
        link(
          preset.name,
          name + " ",
          say("追加图片路径", "Append an image path"),
        );
        continue;
      }
      const cmd = parseCommand(name, s);
      if (cmd.kind === "image")
        rows.push(
          this.runRow(
            query,
            s,
            cmd,
            key,
            1000 - rows.length,
            host.trigger + " " + name,
          ),
        );
    }
    link(say("上一次识别结果", "Last result"), "last");
    if (workflow.session.failed)
      link(say("重试失败的识别", "Retry unsuccessful recognition"), "retry");
    link(say("识别历史", "Recognition history"), "history");
    link(
      say("识别图片文件", "Recognize an image file"),
      "file ",
      say(
        "追加路径，也可以直接粘贴或拖入",
        "Enter a path, paste or drop a file",
      ),
    );
    if (process.platform === "win32")
      link(
        say("本地增强模型", "Local OCR models"),
        "models",
        this.installedModels() || say("按需安装", "Optional download"),
      );
    if (s.presetErrors.length)
      rows.push(
        info(
          say("以下预设行无效或重名：", "Invalid or conflicting presets: ") +
            s.presetErrors.join(", "),
          say("请检查预设表", "Check the presets table"),
        ),
      );
    return rows;
  }
  private async automatic(
    ctx: Context,
    query: Query,
    row: Result,
    key: string,
    rev: number,
  ): Promise<Result[]> {
    const api = this.host.api;
    const id = "ocr:" + query.Id;
    const initial = { ...row, Id: id };
    // 静默快捷键由 Wox 执行唯一结果的默认动作；不能同时自启动，也不应返回 0 行。
    if (sessionID(ctx, query).startsWith("core-")) return [initial];
    const first = initial.Actions?.[0];
    if (
      !first ||
      first.Type === "form" ||
      this.lastAuto === id ||
      rev !== this.revision
    )
      return [initial];
    this.lastAuto = id;
    const execute = () => {
      if (rev === this.revision)
        void first.Action(ctx, {
          ResultId: id,
          ResultActionId: "ocr-auto",
          ContextData: {},
        });
    };
    // 先注册真实行，再运行。失败时保留手动入口，不向已经切走的查询推送。
    if (!(await api.PushResults(ctx, query, [initial]).catch(() => false)))
      return [initial];
    execute();
    return [];
  }
  private async selected(
    ctx: Context,
    query: Query,
    files: string[],
    s: PluginSettings,
    key: string,
    rev: number,
  ) {
    const { host } = this;
    const say = host.say;
    const build = (paths: string[], score: number): Result => {
      const batch = paths.length > 1;
      const title = batch
        ? say("识别全部图片", "Recognize all images")
        : basename(paths[0]);
      const execute = (verb: FinishAction, label: string) =>
        action(
          host,
          label,
          (c, a) =>
            this.workflow.start(
              c,
              {
                key: key + ":" + a.ResultId,
                source: "file",
                files: paths,
                action: verb,
                selection: key,
                owner: sessionID(c, query),
                resultId: a.ResultId,
              },
              s,
            ),
          verb === "view",
        );
      return {
        ...info(
          title,
          (batch ? paths.length + " · " : "") +
            providerDisplayName(s.defaultOcrProvider),
          score,
        ),
        ...(batch ? {} : { Preview: imagePreview(paths[0]) }),
        Actions: [
          execute("view", say("识别并查看", "Recognize and view")),
          execute(
            "handoff",
            say("识别并发送到 ", "Recognize and send to ") +
              s.translateQueryPrefix,
          ),
          execute("copy", say("识别并复制", "Recognize and copy")),
          ...this.workflow.presetActions(s, key, paths, sessionID(ctx, query)),
        ],
      };
    };
    const rows = files.map((path, i) => build([path], Math.max(1, 100 - i)));
    if (files.length > 1) rows.unshift(build(files, 110));
    else if (
      query.Selection.FilePaths.length === 1 &&
      s.autoRecognizeSelection &&
      isLocalOcrProvider(s)
    ) {
      return this.automatic(ctx, query, rows[0], key, rev);
    }
    return rows;
  }
  async query(ctx: Context, query: Query): Promise<Result[]> {
    const { host, workflow } = this;
    const { say } = host;
    const selection = query.Type === "selection";
    const files =
      selection && query.Selection?.Type === "file"
        ? query.Selection.FilePaths.filter((p) =>
            supported.has(extname(p).toLowerCase()),
          )
        : [];
    if (selection && !files.length) {
      this.revision++;
      workflow.onQuery("unrelated:" + query.Id);
      return [];
    }
    if (!selection && query.TriggerKeyword) host.trigger = query.TriggerKeyword;
    const search = [query.Command, query.Search]
      .filter(Boolean)
      .join(" ")
      .trim();
    const key = selection
      ? "selection:" + query.Id
      : "input:" + query.Id + ":" + search;
    const rev = ++this.revision;
    workflow.onQuery(key);
    try {
      const [s] = await Promise.all([this.settings(ctx), host.language(ctx)]);
      if (rev !== this.revision) return [];
      if (selection) return this.selected(ctx, query, files, s, key, rev);
      if (search.toLowerCase() === "models") return this.modelMenu();
      if (search === "result clear") return this.results.confirm();
      if (search === "result recent") return this.results.recent(s);
      if (search === "result compare") return this.results.compare();
      if (search === "result edit") return this.results.editPages();
      const page = /^result page (last|failed|opened) (\d+)\s*([\s\S]*)$/.exec(
        search,
      );
      if (page)
        return this.results.view(
          page[1] as "last" | "failed" | "opened",
          s,
          page[3],
          Number(page[2]),
        );
      const route = /^(result|retry)(?:\s+([\s\S]*))?$/i.exec(search);
      if (route)
        return this.results.view(
          route[1].toLowerCase() === "retry" ? "failed" : "opened",
          s,
          route[2],
        );
      const cmd = parseCommand(search, s);
      if (cmd.kind === "last") return this.results.view("last", s, cmd.filter);
      if (cmd.kind === "history")
        return await this.results.history(s, cmd.filter);
      if (cmd.kind === "image") {
        const row = this.runRow(query, s, cmd, key);
        // 补框不是对外部识别的单独授权。外部服务或自定义程序须明确确认。
        if (cmd.luxRef && !isLocalOcrProvider(s)) {
          row.Title =
            say(
              "补充参考 · 确认后将图片交给 ",
              "Capture reference · Confirm picture input for ",
            ) + providerDisplayName(s.defaultOcrProvider);
          return [row];
        }
        if (
          cmd.autoRun ||
          (canAutoExecute(search, cmd, s) &&
            (!cmd.filePath || existsSync(cmd.filePath)))
        ) {
          return await this.automatic(ctx, query, row, key, rev);
        }
        return [row];
      }
      if (cmd.kind === "unknown") {
        // 废弃指令只能提示，静默快捷键也不能借菜单前缀匹配执行其它动作。
        if (
          sessionID(ctx, query).startsWith("core-") ||
          /^(?:cap|f|translate)(?:\s|$)/i.test(search) ||
          /(?:^|\s)--go$/i.test(search)
        )
          return [
            info(
              say("未识别指令，未执行。", "Unknown command. Nothing was run."),
              "ocr capture · ocr copy · ocr tr · ocr last",
            ),
          ];
        if (cmd.reason === "path")
          return [
            info(
              say(
                "请输入完整图片路径，或直接粘贴、拖入图片",
                "Enter a complete image path, paste or drop the image",
              ),
              'ocr file "C:\\images\\sample.png"',
            ),
          ];
        const matches = this.menu(query, s, key).filter((row) =>
          row.SubTitle?.toLowerCase().startsWith(
            (host.trigger + " " + search).toLowerCase(),
          ),
        );
        return matches.length
          ? matches
          : [
              info(
                say(
                  "未找到命令，输入 ocr 查看操作",
                  "Unknown command. Enter ocr to list actions.",
                ),
                "ocr capture · ocr copy · ocr tr · ocr last",
              ),
            ];
      }
      return this.menu(query, s, key);
    } catch (error) {
      return [info(host.message(errorKey(error)), "ocr last")];
    }
  }
}

const instance = new ScreenshotOCR();
export const plugin: Plugin = {
  init: (ctx, params) => instance.init(ctx, params),
  query: (ctx, query) => instance.query(ctx, query),
};

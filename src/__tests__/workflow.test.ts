import type {
  Context,
  Query,
  Result,
  PluginInitParams,
  UpdatableResult,
  ChangeQueryParam,
} from "@wox-launcher/wox-plugin";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { ScreenshotOCR } from "../index";
import { I18nError, type OcrResult, type OcrRequest } from "../types";
import * as engines from "../ocr";
import { WindowsClipboardImageProvider } from "../platform";

// 用可控的剪贴板所有权变化模拟异步复制，不在用户桌面读写系统剪贴板。
let mockNewClipboard = false;
jest.mock("../clipboard-guard", () => ({
  beginClipboardGuard: () => ({
    ready: Promise.resolve(),
    close() {},
    async copy(
      _text: string,
      live: () => boolean,
      copyViaHost: () => Promise<void>,
    ) {
      if (!live() || mockNewClipboard) return false;
      await copyViaHost();
      return true;
    },
  }),
}));

const sample = join(__dirname, "../../screenshots/v2/poster-en.png");
const body = '   Error: 0x80070002\n\n日本語 · 中文 & $foo  a\\b "#"\n  last  ';
const result = (text = body): OcrResult => ({
  providerName: "Windows OCR",
  text,
});
const ctx = (session = "primary") =>
  ({ Values: { SessionId: session } }) as unknown as Context;

class Launcher {
  app = new ScreenshotOCR();
  visible = true;
  input = "";
  clipboard = "unchanged";
  calls: string[] = [];
  output: UpdatableResult[] = [];
  target = true;
  luxVersion?: string;
  stale = false;
  rejectPush = false;
  cancel = false;
  failSend = false;
  beforeShow?: () => void;
  id = 0;
  root = "";
  settings: Record<string, string> = {};
  private onChanged?: (ctx: Context, key: string, value: string) => void;
  private lastSettings: Record<string, string> = {};
  recognize = jest.fn<Promise<OcrResult>, [OcrRequest]>(async () => result());
  constructor(public mode = "fresh") {}
  async init() {
    this.root = await mkdtemp(join(tmpdir(), "ocr-flow-"));
    jest
      .spyOn(engines, "createOcrProvider")
      .mockImplementation((name) => ({ name, recognize: this.recognize }));
    const api = {
      GetSetting: async (_: Context, key: string) => this.settings[key] ?? "",
      GetTranslation: async () => "zh",
      GetTriggerKeywords: async () => ({ TriggerKeywords: ["ocr"] }),
      ShowToastMsg: async () => ({ Success: false }),
      OnSettingChanged: async (_: Context, cb: typeof this.onChanged) => {
        this.onChanged = cb;
      },
      OnGetDynamicSetting: async () => {},
      OnLeavePluginQuery: async () => {},
      OnUnload: async () => {},
      GetDataFolder: async () => ({ Success: true, Path: this.root }),
      GetPluginInfo: async () => ({
        Version: this.luxVersion,
        Installed: this.target,
        Enabled: this.target,
        Ready: this.target,
        TriggerKeywords: ["tr"],
      }),
      IsVisible: async () => this.visible,
      HideApp: async () => {
        this.visible = false;
        this.calls.push("hide");
      },
      Screenshot: async (_: Context, options: { AutoConfirm: boolean }) => {
        expect(this.visible).toBe(false);
        this.calls.push("capture:" + options.AutoConfirm);
        return {
          Success: !this.cancel,
          ErrMsg: this.cancel ? "cancelled" : "",
          ScreenshotPath: sample,
        };
      },
      ShowApp: async () => {
        this.beforeShow?.();
        this.calls.push("show");
        this.visible = true;
        if (this.mode === "fresh") this.input = "";
      },
      ChangeQuery: async (_: Context, { QueryText }: ChangeQueryParam) => {
        if (this.failSend && QueryText?.startsWith("tr "))
          throw Error("do not log");
        this.calls.push("change");
        this.input = QueryText!;
      },
      PushResults: async () => !this.rejectPush,
      UpdateResult: async (c: Context, row: UpdatableResult) => {
        if (c.Values.SessionId.startsWith("core-"))
          throw Error("no visible row");
        if (this.stale) return false;
        this.output.push(row);
        return true;
      },
      Copy: async (_: Context, req: { text: string }) => {
        this.calls.push("copy");
        this.clipboard = req.text;
      },
      Notify: async () => {
        this.calls.push("notice");
      },
    };
    await this.app.init(ctx(), {
      API: api,
      PluginDirectory: this.root,
    } as unknown as PluginInitParams);
  }
  async query(search: string, silent = false, files?: string[]) {
    for (const key of new Set([
      ...Object.keys(this.lastSettings),
      ...Object.keys(this.settings),
    ])) {
      if (this.lastSettings[key] !== this.settings[key])
        this.onChanged?.(ctx(), key, this.settings[key] ?? "");
    }
    this.lastSettings = { ...this.settings };
    this.id++;
    if (!silent) {
      this.visible = true;
      this.input = "ocr " + search;
    }
    return this.app.query(ctx(silent ? "core-" + this.id : "primary"), {
      Type: files ? "selection" : "input",
      TriggerKeyword: files ? "" : "ocr",
      Id: "query-" + this.id,
      Search: search,
      Selection: { Type: "file", FilePaths: files },
    } as Query);
  }
  async action(row: Pick<Result, "Actions" | "Id">, index = 0, silent = false) {
    const a = row.Actions?.[index];
    if (!a || a.Type === "form") throw Error("missing action");
    await a.Action(ctx(silent ? "core-" + this.id : "primary"), {
      ContextData: {},
      ResultId: row.Id || "active",
      ResultActionId: "enter",
    });
  }
  async hotkey(search: string) {
    this.visible = false;
    const rows = await this.query(search, true);
    expect(rows).toHaveLength(1);
    expect(rows[0].Actions?.[0].IsDefault).toBe(true);
    await this.action(rows[0], 0, true);
  }
  async dispose() {
    await this.app.dispose();
    await rm(this.root, { force: true, recursive: true });
    jest.restoreAllMocks();
  }
}
let w: Launcher;
beforeEach(async () => {
  mockNewClipboard = false;
  w = new Launcher();
  await w.init();
});
afterEach(async () => {
  await w.dispose();
});

describe.each(["fresh", "continue"])("%s", (mode) => {
  test("silent shortcut presents a new result query independent of the old result id", async () => {
    w.mode = mode;
    w.beforeShow = () =>
      expect(w.app.workflow.session.last?.pages[0].text).toBe(body);
    await w.hotkey("capture");
    expect(w.input).toBe("ocr last");
    const rows = await w.query("last");
    expect(rows[0].Preview?.PreviewData).toBe(body);
    await w.action(rows[0]);
    expect(w.clipboard).toBe(body);
    const part = await w.query("last 0x8007");
    expect(part[0].Title).toBe("0x80070002");
    expect(w.recognize).toHaveBeenCalledTimes(1);
    expect(w.calls).toEqual(["capture:true", "show", "change", "copy"]);
  });
  test("manual capture and silent handoff do not reuse the old query; full body works without ContextData", async () => {
    w.mode = mode;
    w.settings.ocr3_auto_handoff = "true";
    const [row] = await w.query("capture");
    await w.action(row);
    expect(w.input).toBe("ocr last");
    const long = "a".repeat(1999) + "📷\r\n" + body + "字".repeat(18000);
    w.recognize.mockResolvedValueOnce(result(long));
    await w.hotkey("tr");
    expect(w.input).toBe("tr " + long);
    expect(w.calls.slice(-3)).toEqual(["capture:true", "show", "change"]);
    expect(w.clipboard).toBe("unchanged");
    expect(w.app.workflow.session.last?.delivery).toBe("requested");
    const [full] = await w.query("last");
    let output = full.Preview!.PreviewData;
    expect(output).toHaveLength(1999);
    const next = full.Actions!.findIndex((a) => a.Name.includes("下一屏"));
    while (output.length < long.length) {
      await w.action(full, next);
      const page = w.output[w.output.length - 1].Preview!.PreviewData;
      expect(page.length).toBeGreaterThan(0);
      expect(page.length).toBeLessThanOrEqual(2000);
      output += page;
    }
    expect(output).toBe(long);
    await w.action(full);
    expect(w.clipboard).toBe(long);
    expect(w.recognize).toHaveBeenCalledTimes(2);
  });
});

test("quiet copy, cancellation, empty result and retry do not lose the previous success", async () => {
  w.settings = { ocr3_copy_notice: "false", ocr3_auto_handoff: "true" };
  await w.hotkey("copy");
  expect(w.clipboard).toBe(body);
  expect(w.calls).toEqual(["capture:true", "copy"]);
  w.cancel = true;
  await w.hotkey("copy");
  w.cancel = false;
  w.recognize.mockResolvedValueOnce(result("   "));
  await w.hotkey("copy");
  expect(w.calls.filter((c) => c === "copy")).toHaveLength(1);
  expect(w.calls).not.toContain("show");
  const previous = w.app.workflow.session.last;
  expect(previous?.pages[0].text).toBe(body);
  expect(w.app.workflow.session.failed?.pages[0].error).toBe("empty");
  const [retry] = await w.query("retry");
  await w.action(retry);
  expect(w.calls.filter((c) => c.startsWith("capture"))).toHaveLength(3);
  expect(w.input).toBe("ocr last");
  expect(w.app.workflow.session.last?.id).not.toBe(previous?.id);
  expect(existsSync(sample)).toBe(true);
});
test.each(["missing", "failed"])(
  "handoff %s opens a recoverable original",
  async (type) => {
    w.target = type !== "missing";
    w.failSend = type === "failed";
    await w.hotkey("tr");
    expect(w.input).toBe("ocr last");
    expect(w.app.workflow.session.last?.delivery).toBe("failed");
    w.target = true;
    w.failSend = false;
    const [row] = await w.query("last");
    await w.action(row, 1);
    expect(w.input).toBe("tr " + body);
    expect(w.recognize).toHaveBeenCalledTimes(1);
  },
);
test("other prefixes receive literal text; OCR self-loop is rejected", async () => {
  w.target = false;
  w.settings.ocr3_handoff_prefix = "find a";
  await w.hotkey("tr");
  expect(w.input).toBe("find a " + body);
  w.settings.ocr3_handoff_prefix = "ocr tr";
  await w.hotkey("tr");
  expect(w.input).toBe("ocr last");
});
test("paste is updated in place and partial batches remain ordered, with individual errors", async () => {
  w.recognize
    .mockResolvedValueOnce(result("first"))
    .mockRejectedValueOnce(new I18nError("engine_timeout"))
    .mockResolvedValueOnce(result("last"));
  const [all] = await w.query("", false, [sample, sample, sample]);
  await w.action(all, 1);
  expect(w.output[w.output.length - 1]?.Preview?.PreviewData).toBe(
    "first\n\nlast",
  );
  expect(w.calls).not.toContain("show");
  expect(w.calls).not.toContain("change");
  expect(
    w.app.workflow.session.last?.pages.map((p) => p.error || p.text),
  ).toEqual(["first", "engine_timeout", "last"]);
  const rows = await w.query("last");
  expect(rows.some((row) => row.Title.includes("超时"))).toBe(true);
  expect(rows[0].Preview?.PreviewData).toBe("first\n\nlast");
  w.recognize.mockResolvedValueOnce(result("repaired"));
  const failed = rows.find((row) => row.Title.includes("超时"))!;
  await w.action(failed);
  expect(w.recognize).toHaveBeenCalledTimes(4);
  expect((await w.query("last"))[0].Preview?.PreviewData).toBe(
    "first\n\nrepaired\n\nlast",
  );
  expect(
    w.app.workflow.session.last?.pages.every(
      (p) => !!p.imagePath && existsSync(p.imagePath),
    ),
  ).toBe(true);
});
test("auto paste stays local; external selection and implicit clipboard writes are not triggered", async () => {
  w.settings = {
    ocr3_engine: "llm",
    ocr3_recognize_pasted_image: "true",
    ocr3_auto_handoff: "true",
  };
  expect(await w.query("", false, [sample])).toHaveLength(1);
  expect(w.recognize).not.toHaveBeenCalled();
  if (process.platform === "win32") {
    w.settings.ocr3_engine = "windows_app_sdk";
    expect(await w.query("", false, [sample])).toEqual([]);
    await w.app.workflow.settled();
    expect(w.output[w.output.length - 1]?.Preview?.PreviewData).toBe(body);
    expect(w.calls).toEqual([]);
  }
});
test("explicit action wins over a preset; duplicate action and auto trigger share one capture", async () => {
  w.settings = {
    ocr3_presets: JSON.stringify([
      {
        name: "Game",
        source: "capture",
        command: "game",
        action: "handoff",
        textMode: "smart",
        imageMode: "game",
      },
    ]),
  };
  const [row] = await w.query("game copy");
  await Promise.all([w.action(row), w.action(row)]);
  expect(w.recognize).toHaveBeenCalledTimes(1);
  expect(w.calls.filter((c) => c === "copy")).toHaveLength(1);
  expect(w.calls).not.toContain("show");
  await w.hotkey("game --run");
  expect(w.recognize).toHaveBeenCalledTimes(2);
  expect(w.input.startsWith("tr ")).toBe(true);
});
test("clipboard combinations, reformatting, highlighting and history do not rerun OCR", async () => {
  w.settings.ocr3_history_mode = "images";
  jest
    .spyOn(WindowsClipboardImageProvider.prototype, "readImage")
    .mockResolvedValue({ path: sample, source: "clipboard" });
  w.recognize.mockResolvedValueOnce({
    ...result("一 二 三"),
    lines: [{ text: "一 二 三", box: { x: 50, y: 60, width: 70, height: 25 } }],
  });
  await w.hotkey("cb tr");
  const rows = await w.query("last");
  const line = rows.find((r) => r.SubTitle?.includes("行 1"))!;
  await w.action(
    line,
    line.Actions!.findIndex((a) => a.Name.includes("定位")),
  );
  expect(w.output[w.output.length - 1]?.Preview?.PreviewType).toBe("image");
  await w.action(
    rows[0],
    rows[0].Actions!.findIndex((a) => a.Name.includes("智能排版")),
  );
  const reformatted = await w.query("last");
  expect(reformatted[0].Preview?.PreviewData).toBe("一二三");
  expect(reformatted[1].Preview?.PreviewData).toBe("一 二 三");
  const list = await w.query("history");
  await w.action(list[0]);
  expect((await w.query("result"))[0].Preview?.PreviewData).toBe("一 二 三");
  expect(w.recognize).toHaveBeenCalledTimes(1);
});

function delayed() {
  let resume!: (v: OcrResult) => void;
  let started!: () => void;
  const ready = new Promise<void>((ok) => {
    started = ok;
  });
  w.recognize.mockImplementationOnce(
    async () =>
      new Promise((ok) => {
        resume = ok;
        started();
      }),
  );
  return { ready, release: () => resume(result("late")) };
}
test("superseded provider cannot overwrite a new copy or last result", async () => {
  const d = delayed();
  const old = w.hotkey("copy");
  await d.ready;
  await w.hotkey("capture");
  d.release();
  await old;
  expect(w.clipboard).toBe("unchanged");
  expect(w.app.workflow.session.last?.pages[0].text).toBe(body);
});
test("reopened Wox or stale paste prevents late focus and query changes", async () => {
  const d = delayed();
  const pending = w.hotkey("tr");
  await d.ready;
  w.input = "another plugin";
  w.visible = true;
  d.release();
  await pending;
  expect(w.input).toBe("another plugin");
  expect(w.app.workflow.session.last?.pages[0].text).toBe("late");
  const paste = await w.query("", false, [sample]);
  const wait = delayed();
  const p = w.action(paste[0], 1);
  await wait.ready;
  w.stale = true;
  wait.release();
  await p;
  expect(w.calls).not.toContain("show");
  expect(w.calls).not.toContain("change");
});

test("a rejected push or disposed view cannot resume an obsolete query", async () => {
  w.rejectPush = true;
  const rows = await w.query("capture --run");
  expect(rows).toHaveLength(1);
  await new Promise((resolve) => setImmediate(resolve));
  await w.app.workflow.settled();
  expect(w.calls).toEqual([]);
  await w.hotkey("capture");
  const [full] = await w.query("last");
  w.stale = true;
  await w.action(full, 1);
  expect(w.input).toBe("ocr last");
  expect(w.calls.filter((c) => c === "change")).toHaveLength(1);
});
test("a repeat hotkey after selection supersedes a still processing request of the same type", async () => {
  const d = delayed();
  const first = w.hotkey("copy");
  await d.ready;
  await w.hotkey("copy");
  d.release();
  await first;
  expect(w.clipboard).toBe(body);
  expect(w.calls.filter((c) => c === "copy")).toHaveLength(1);
});

test("ambiguous manual queries stay idle; an intervening clipboard write wins over silent copy", async () => {
  w.settings.ocr3_run_complete_commands = "true";
  w.settings.ocr3_auto_handoff = "true";
  w.settings.ocr3_presets = JSON.stringify([
    { name: "Game", command: "game", source: "capture", action: "handoff" },
  ]);
  for (const input of ["cb", "game", "capture", "tr", "copy"])
    expect(await w.query(input)).toHaveLength(1);
  expect(w.calls).toEqual([]);
  const d = delayed();
  const active = w.hotkey("copy");
  await d.ready;
  mockNewClipboard = true;
  w.clipboard = "new contents";
  d.release();
  await active;
  expect(w.clipboard).toBe("new contents");
  expect(w.app.workflow.session.last?.delivery).toBe("superseded");
  expect(w.calls).not.toContain("copy");
  expect(w.calls).toContain("notice");
});

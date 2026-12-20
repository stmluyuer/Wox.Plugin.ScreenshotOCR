import {
  buildTranslateQuery,
  buildTranslateHandoff,
  canAutoExecute,
  parseCommand,
} from "../commands";
import { DEFAULT_SETTINGS, parsePresets } from "../settings";

const linked = { ...DEFAULT_SETTINGS, autoTranslateAfterOcr: true };
const game = {
  name: "Game",
  command: "game",
  source: "capture",
  engine: "windows_app_sdk",
  imageMode: "game",
  format: "text",
  textMode: "smart",
  action: "handoff",
  skipConfirm: true,
};
const code = {
  name: "Code",
  command: "code",
  source: "capture",
  imageMode: "code",
  textMode: "code",
  action: "copy",
  skipConfirm: false,
};
const doc = {
  name: "Document",
  command: "文档",
  source: "clipboard",
  engine: "llm",
  format: "markdown",
  action: "view",
};
const file = { name: "Page", command: "page", source: "file", action: "view" };
const shortcuts = {
  ...linked,
  ...parsePresets(JSON.stringify([game, code, doc, file])),
};

describe("command routing", () => {
  test.each(["", "help"])("%s shows actions", (search) => {
    expect(parseCommand(search)).toEqual({ kind: "help" });
  });

  test.each(["capture"])("%s always opens OCR results", (search) => {
    expect(parseCommand(search, linked)).toEqual({
      kind: "image",
      source: "capture",
      action: "view",
      autoRun: false,
    });
  });

  test.each(["tr", "TR", "capture tr"])("%s captures for handoff", (search) => {
    expect(parseCommand(search)).toMatchObject({
      source: "capture",
      action: "handoff",
    });
  });

  test.each(["cb", "clipboard"])(
    "%s accepts either order, and explicit intent wins",
    (word) => {
      expect(parseCommand(word)).toMatchObject({
        source: "clipboard",
        action: "view",
      });
      expect(parseCommand(word, linked)).toMatchObject({
        source: "clipboard",
        action: "handoff",
      });
      for (const query of [word + " tr", "tr " + word]) {
        expect(parseCommand(query)).toMatchObject({
          source: "clipboard",
          action: "handoff",
        });
      }
      expect(parseCommand(word + " copy", linked)).toMatchObject({
        source: "clipboard",
        action: "copy",
      });
      expect(parseCommand("view " + word, linked)).toMatchObject({
        source: "clipboard",
        action: "view",
      });
    },
  );

  test.each(["copy", "copy --run", "copy !"])(
    "%s never inherits handoff",
    (search) => {
      expect(parseCommand(search, linked)).toEqual({
        kind: "image",
        source: "capture",
        action: "copy",
        autoRun: search !== "copy",
      });
    },
  );

  test.each(["file"])(
    "%s preserves spaces, quotes, case and flags inside paths",
    (prefix) => {
      const path = "C:\\Temp\\图  片\\Shot ! --go.png";
      expect(parseCommand(prefix + ' "' + path + '" tr --run')).toEqual({
        kind: "image",
        source: "file",
        action: "handoff",
        autoRun: true,
        filePath: path,
      });
      expect(parseCommand(prefix + " " + path)).toMatchObject({
        filePath: path,
        action: "view",
        autoRun: false,
      });
      expect(
        parseCommand(prefix + " '/tmp/hello !' view", linked),
      ).toMatchObject({
        filePath: "/tmp/hello !",
        action: "view",
        autoRun: false,
      });
      expect(parseCommand(prefix + " /tmp/image.png", linked)).toMatchObject({
        filePath: "/tmp/image.png",
        action: "handoff",
      });
      expect(parseCommand(prefix + ' "incomplete')).toEqual({
        kind: "unknown",
        reason: "path",
      });
      expect(parseCommand(prefix + ' ""')).toEqual({
        kind: "unknown",
        reason: "path",
      });
    },
  );

  test("configured presets resolve across inputs without overriding explicit commands", () => {
    expect(parseCommand("GAME --run", shortcuts)).toEqual({
      kind: "image",
      source: "capture",
      action: "handoff",
      preset: game,
      autoRun: true,
    });
    expect(parseCommand("game copy", shortcuts)).toMatchObject({
      action: "copy",
      preset: game,
    });
    expect(parseCommand("game view", shortcuts)).toMatchObject({
      action: "view",
      preset: game,
    });
    expect(parseCommand("code", shortcuts)).toMatchObject({
      action: "copy",
      preset: code,
    });
    expect(parseCommand("文档", shortcuts)).toMatchObject({
      action: "view",
      source: "clipboard",
      preset: doc,
    });
    expect(parseCommand("page", shortcuts)).toEqual({
      kind: "unknown",
      reason: "path",
    });
    expect(
      parseCommand("page 'D:\\my images\\A.png' tr !", shortcuts),
    ).toMatchObject({
      action: "handoff",
      source: "file",
      filePath: "D:\\my images\\A.png",
      autoRun: true,
      preset: file,
    });
    expect(parseCommand("code missing", shortcuts)).toEqual({
      kind: "unknown",
      reason: "preset",
    });
    expect(parseCommand("not-bound --run", shortcuts)).toEqual({
      kind: "unknown",
      reason: "unknown",
    });
  });

  test("filters are not commands", () => {
    expect(parseCommand("last 错误 !")).toEqual({
      kind: "last",
      filter: "错误 !",
    });
    expect(parseCommand("history --run")).toEqual({
      kind: "history",
      filter: "--run",
    });
    expect(parseCommand("history")).toEqual({ kind: "history", filter: "" });
  });

  test("full text is present even if the receiving host drops ContextData", () => {
    const text = '  a\r\n\t"B" \\ $& ! --run 📸\n' + "多行".repeat(8000) + "\n";
    const handoff = buildTranslateHandoff("  tr -ja  ", text);
    expect(handoff.QueryText).toBe("tr -ja " + text);
    expect(handoff).not.toHaveProperty("ContextData");
    expect(buildTranslateQuery("", "hello")).toBe("tr hello");
  });
});

describe("automatic execution while typing", () => {
  const settings = { ...shortcuts, autoExecuteCommands: true };
  function automatic(search: string, config = settings) {
    const cmd = parseCommand(search, config);
    if (cmd.kind !== "image") throw Error("expected a valid image command");
    return canAutoExecute(search, cmd, config);
  }

  test.each([
    ["cb", "cb copy"],
    ["tr", "tr cb"],
    ["copy", "copy capture"],
    ["capture", "capture tr"],
    ["game", "game copy"],
    ["code", "code view"],
    ["文档", "文档 view"],
    ['file "C:\\a b.png"', 'file "C:\\a b.png" tr'],
    ["page 'image.png'", "page 'image.png' copy"],
  ])("waits at %s and runs %s", (partial, complete) => {
    expect(automatic(partial)).toBe(false);
    expect(automatic(complete)).toBe(true);
    expect(automatic(complete, shortcuts)).toBe(false);
  });

  test("a valid but extendable path cannot start recognition", () => {
    expect(automatic("file /tmp/example.png copy")).toBe(false);
    expect(automatic("tr file /tmp/example.png")).toBe(false);
    expect(automatic("view file '/tmp/example.png'")).toBe(true);
    expect(automatic('file "some name tr"')).toBe(false);
    expect(automatic('file "some name tr" view')).toBe(true);
  });

  test("an external engine and an inherited handoff wait for explicit intent", () => {
    const config = {
      ...settings,
      ...parsePresets(
        JSON.stringify([{ ...doc, action: "default", command: "scan" }]),
      ),
    };
    expect(parseCommand("scan", config)).toMatchObject({
      action: "handoff",
      preset: { engine: "llm" },
    });
    expect(automatic("scan ", config)).toBe(false);
    expect(automatic("SCAN  COPY", config)).toBe(true);
  });
});

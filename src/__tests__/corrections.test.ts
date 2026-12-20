import type { Context } from "@wox-launcher/wox-plugin";
import {
  correctionDraft,
  correctionForm,
  differencePreview,
  restoreOriginal,
} from "../corrections";
import { formatText, itemOccurrences } from "../processing/text";
import type { PageResult } from "../types";

const en = (_cn: string, english: string) => english;
const zh = (chinese: string) => chinese;
function page(text: string): PageResult {
  return {
    text,
    formatted: text,
    lines: text
      .split(/\r?\n/)
      .filter(Boolean)
      .map((value, i) => ({
        text: value,
        box: { x: 2, y: i * 30, width: 140, height: 20 },
      })),
    provider: "OCR",
    engine: "paddle_v6",
    format: "text",
    imageMode: "none",
    imagePath: "snapshot.png",
  };
}

describe("editing the current OCR result", () => {
  test("a repeated checked field targets one occurrence and retires only that line's candidate", () => {
    const initial = page("mail l\nmail 2");
    const address = "demo@example.org";
    initial.lines[0].refined = address;
    initial.lines[1].refined = `📌 ${address} | ${address}`;
    const draft = correctionDraft(initial, "corrected");
    const fields = itemOccurrences(draft.lookup).filter(
      (f) => f.type === "email",
    );
    expect(fields).toHaveLength(3);
    const { start, end } = fields[2];
    const target = draft.field(start, end);
    expect(target.text).toBe(address);
    expect(target.boxes).toEqual([initial.lines[1].box]);
    const changed = target.apply("user@example.net");
    expect(changed.text).toBe(`mail l\n📌 ${address} | user@example.net`);
    expect(changed.formatted).toBe(
      `${address}\n📌 ${address} | user@example.net`,
    );
    expect(changed.lines[1].refined).toBeUndefined();
    expect(changed.lines[1].box).toEqual(initial.lines[1].box);
    expect(initial.text).toBe("mail l\nmail 2");
    expect(initial.lines[1].refined).toBe(`📌 ${address} | ${address}`);
    const next = correctionDraft(changed, "raw").line(0).apply("done");
    expect(restoreOriginal(next, "raw")).toEqual(initial);
    expect(restoreOriginal(next, "corrected").formatted).toBe(draft.lookup);
  });

  test("an intentional spelling survives reformatting without disabling checks on other lines", () => {
    const initial = page("12 ： 34\r\n\r\nnew");
    const edited = correctionDraft(initial, "corrected")
      .line(2)
      .apply("14 : 56");
    expect(edited.text).toBe("12 ： 34\r\n\r\n14 : 56");
    expect(edited.formatted).toBe("12:34\r\n\r\n14 : 56");
    expect(formatText(edited.text, "smart", edited.lines)).toContain("14 : 56");
    expect(correctionDraft(edited, "corrected").line(2).text).toBe("14 : 56");
  });

  test("smart paragraph edits use physical lines, not a search for the first matching merged text", () => {
    const repeated = "Close the\nwindow.";
    const initial = page(repeated + "\n\n" + repeated);
    initial.lines = [];
    const draft = correctionDraft(initial, "smart");
    expect(draft.paragraphs.map((p) => p.text)).toEqual([
      "Close the window.",
      "Close the window.",
    ]);
    const second = draft.paragraph(1);
    expect(second.text).toBe(repeated);
    const updated = second.apply("Open the\nwindow.");
    expect(updated.text).toBe(repeated + "\n\nOpen the\nwindow.");
    expect(updated.formatted).toBe("Close the window.\n\nOpen the window.");
  });

  test("page edits preserve matching anchors, do not invent boxes or erase the only result", () => {
    const initial = page("before\nafter");
    const target = correctionDraft(initial, "code").page;
    expect(target.apply("  \n ")).toBe(initial);
    expect(target.apply("before\r\nafter")).toBe(initial);
    const result = target.apply("before\n\t插入 $&  \nafter");
    expect(result.formatted).toBe("before\n\t插入 $&  \nafter");
    expect(result.lines.map((l) => l.box)).toEqual([
      initial.lines[0].box,
      undefined,
      initial.lines[1].box,
    ]);
    expect(result.imagePath).toBe(initial.imagePath);
    expect(restoreOriginal(result, "code")).toEqual(initial);
  });

  test("a partial bridge line table cannot silently shift a repeated region", () => {
    const initial = page("x\nx\nend");
    initial.lines.shift();
    const draft = correctionDraft(initial, "raw");
    expect(draft.line(0).boxes).toEqual([]);
    expect(draft.line(1).boxes).toEqual([]);
    expect(draft.line(2).boxes).toEqual([initial.lines[1].box]);
    expect(draft.line(1).apply("y").text).toBe("x\ny\nend");
  });

  test("the Wox action submits inline and carries just its row, not a long page", async () => {
    const initial = page("other\n".repeat(1000) + "edit me");
    const draft = correctionDraft(initial, "raw");
    const submit = jest.fn(
      async (_ctx: Context, _id: string, _page: PageResult) => {},
    );
    const action = correctionForm(en, draft.line(1000), submit);
    expect(action).toMatchObject({
      Type: "form",
      Name: "Edit line",
      PreventHideAfterAction: true,
      Form: [{ Type: "textbox", Value: { DefaultValue: "edit me" } }],
    });
    expect(JSON.stringify(action)).not.toContain("other");
    const ctx = {} as Context;
    await action.OnSubmit(ctx, {
      ResultId: "row",
      ResultActionId: "edit",
      ContextData: {},
      Values: { correction: "  replacement  " },
    });
    expect(submit).toHaveBeenCalledWith(
      ctx,
      "row",
      expect.objectContaining({
        text: "other\n".repeat(1000) + "  replacement  ",
      }),
    );
    expect(correctionForm(zh, draft.page, submit).Name).toContain("校对");
  });
});

test("OCR comparison shows inserted lines and late punctuation changes without dumping a long page", () => {
  const prefix = "长".repeat(6000);
  const preview = differencePreview(
    `same\nanchor\n${prefix}。\nend`,
    `same\ninserted\nanchor\n${prefix}！\nend`,
    zh,
  );
  expect(preview).toContain("+ 2");
  expect(preview).toContain("inserted");
  expect(preview).not.toContain("anchor");
  expect(preview).toContain("。");
  expect(preview).toContain("！");
  expect(preview.length).toBeLessThan(500);
  expect(differencePreview("a\nb", "a\r\nb", en)).toContain("Same text");
});

import {
  mkdtemp,
  readFile,
  readdir,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PNG } from "pngjs";
import { encode } from "jpeg-js";
import {
  extractItems,
  formatText,
  splitParagraphs,
  prepareImage,
  highlightImage,
} from "../processing";

describe("OCR text", () => {
  test("preserves source, indentation, paragraph boundaries and mixed-language spacing", () => {
    const code = "  if (ok) {\r\n\treturn  x;\r\n}\r\n";
    expect(formatText(code, "raw")).toBe(code);
    expect(formatText(code, "code")).toBe("  if (ok) {\n\treturn  x;\n}\n");
    expect(formatText("  中文\t Foo \r\n  Bar ", "plain")).toBe(
      "中文 Foo\nBar",
    );
    const text =
      "屏 幕 OCR 中\n文。\r\n\r\nClose the\nwindow.\n1. First\n2. Second";
    expect(formatText(text, "smart")).toBe(
      "屏幕 OCR 中文。\n\nClose the window.\n1. First\n2. Second",
    );
    expect(formatText(text, "single")).toBe(
      "屏幕 OCR 中文。 Close the window. 1. First 2. Second",
    );
    expect(splitParagraphs(text)).toEqual([
      "屏 幕 OCR 中\n文。",
      "Close the\nwindow.",
      "1. First",
      "2. Second",
    ]);
  });

  test("extracts whole tokens once without turning segments into unrelated numbers", () => {
    const source =
      "https://example.org/t?a=1。 demo@example.org\nC:\\Program Files\\Wox\\a.exe。 /var/log/wox.log\n192.168.1.10 2001:db8::1 999.999.999.999 -42.5 0x80070002 ERR_TIMEOUT\n2026-11-22 12:34:56 #17bbee rgb(21, 77, 12) #17bbee";
    expect(extractItems(source)).toEqual([
      { type: "url", text: "https://example.org/t?a=1" },
      { type: "email", text: "demo@example.org" },
      { type: "path", text: "C:\\Program Files\\Wox\\a.exe" },
      { type: "path", text: "/var/log/wox.log" },
      { type: "ip", text: "192.168.1.10" },
      { type: "ip", text: "2001:db8::1" },
      { type: "number", text: "-42.5" },
      { type: "error", text: "0x80070002" },
      { type: "error", text: "ERR_TIMEOUT" },
      { type: "datetime", text: "2026-11-22 12:34:56" },
      { type: "color", text: "#17bbee" },
      { type: "color", text: "rgb(21, 77, 12)" },
    ]);
  });
});

describe("OCR image preparation", () => {
  let dir: string, source: string;
  function fixture(width: number, height: number) {
    const png = new PNG({ width, height });
    png.data.fill(255);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        png.data[i] =
          png.data[i + 1] =
          png.data[i + 2] =
            x < width / 4 ? 210 : 24;
      }
    return png;
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ocr-img-spec-"));
    source = join(dir, "source.png");
    await writeFile(source, PNG.sync.write(fixture(40, 24)));
  });
  afterEach(async () => {
    for (const name of await readdir(dir)) await unlink(join(dir, name));
    await rmdir(dir);
  });
  test("prepares an independent small dark screenshot and maps line bounds back onto the unmodified original", async () => {
    const original = await readFile(source);
    const out = join(dir, "game.png");
    const prepared = await prepareImage(source, "game", out);
    expect(prepared.path).toBe(out);
    const img = PNG.sync.read(await readFile(out));
    expect([img.width, img.height]).toEqual([80, 48]);
    expect(img.data[0]).toBe(0);
    expect(img.data[(80 * 48 - 1) * 4]).toBe(255);
    const mapped = prepared.mapLines([
      { text: "ok", box: { x: 11, y: 9, width: 19, height: 16 } },
      { text: "no coordinates" },
    ]);
    expect(mapped).toEqual([
      { text: "ok", box: { x: 5, y: 4, width: 10, height: 9 } },
      { text: "no coordinates" },
    ]);
    const previewPath = join(dir, "preview.png");
    await highlightImage(source, [mapped[0].box!], previewPath);
    const marked = PNG.sync.read(await readFile(previewPath));
    expect(marked.width).toBe(40);
    expect(marked.data[4 * (40 * 4 + 6) + 2]).toBeGreaterThan(
      marked.data[4 * (40 * 4 + 6)],
    );
    expect(marked.data[0]).toBe(210);
    expect(await readFile(source)).toEqual(original);
  });
  test("decodes JPEG and outputs a binary document", async () => {
    const jpeg = join(dir, "input.jpg");
    await writeFile(jpeg, encode(fixture(50, 30)).data);
    const prepared = await prepareImage(
      jpeg,
      "document",
      join(dir, "document.png"),
    );
    const img = PNG.sync.read(await readFile(prepared.path));
    expect(new Set(img.data)).toEqual(new Set([0, 255]));
  });
  test("does not force filters, overwrite the source, or persist canceled work", async () => {
    const dest = join(dir, "dest.png");
    expect((await prepareImage(source, "none", dest)).path).toBe(source);
    await expect(prepareImage(source, "code", source)).rejects.toMatchObject({
      code: "EEXIST",
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      prepareImage(source, "manga", dest, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    const unknown = join(dir, "other.webp");
    await writeFile(unknown, "not a png");
    expect(await prepareImage(unknown, "game", dest)).toMatchObject({
      path: unknown,
      skipped: "unsupported",
    });
    const clear = fixture(800, 320);
    for (let i = 0; i < clear.data.length; i += 4) {
      clear.data[i] =
        clear.data[i + 1] =
        clear.data[i + 2] =
          255 - clear.data[i];
    }
    await writeFile(source, PNG.sync.write(clear));
    expect((await prepareImage(source, "general", dest)).path).toBe(source);
    expect(await readdir(dir)).not.toContain("dest.png");
  });
});

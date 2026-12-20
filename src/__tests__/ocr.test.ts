import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeEngines,
  createOcrProvider,
  imageDataUrl,
  providerDisplayName,
} from "../ocr";

import { DEFAULT_SETTINGS } from "../settings";
import { parseBridge, parseTsv } from "../engines/local";
import type { OcrRequest } from "../types";

describe("OCR provider factory", () => {
  test("creates configured providers", () => {
    expect(createOcrProvider("baidu").name).toBe("baidu");
    expect(createOcrProvider("youdao").name).toBe("youdao");
    expect(createOcrProvider("volcano").name).toBe("volcano");
    expect(createOcrProvider("bing").name).toBe("bing");
    expect(createOcrProvider("google_vision").name).toBe("google_vision");
    expect(createOcrProvider("llm").name).toBe("llm");
    expect(createOcrProvider("windows_app_sdk").name).toBe("windows_app_sdk");
    expect(createOcrProvider("snipping_tool").name).toBe("snipping_tool");
    expect(createOcrProvider("wechat_qq").name).toBe("wechat_qq");
    expect(createOcrProvider("offline").name).toBe("offline");
  });

  test("uses provider row display name when present", () => {
    expect(providerDisplayName("baidu", { name: "My Baidu" })).toBe("My Baidu");
    expect(providerDisplayName("snipping_tool")).toBe("Snipping Tool OCR");
    expect(providerDisplayName("wechat_qq")).toBe("WeChat/QQ OCR");
    expect(providerDisplayName("offline")).toBe("Tesseract");
  });

  test("preserves image media type in LLM data URLs", () => {
    const dir = mkdtempSync(join(tmpdir(), "wox-ocr-test-"));
    try {
      const jpegPath = join(dir, "photo.unknown");
      writeFileSync(jpegPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]));
      expect(imageDataUrl(jpegPath)).toMatch(/^data:image\/jpeg;base64,/);

      const webpPath = join(dir, "image.webp");
      writeFileSync(
        webpPath,
        Buffer.from("RIFF\x00\x00\x00\x00WEBPVP8 ", "binary"),
      );
      expect(imageDataUrl(webpPath)).toMatch(/^data:image\/webp;base64,/);

      const fallbackPath = join(dir, "scan.jpg");
      writeFileSync(fallbackPath, Buffer.from([0x01, 0x02, 0x03]));
      expect(() => imageDataUrl(fallbackPath)).toThrow("engine_image");

      const unknownPath = join(dir, "raw.bin");
      writeFileSync(unknownPath, Buffer.from([0x01, 0x02, 0x03]));
      expect(() => imageDataUrl(unknownPath)).toThrow("engine_image");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("offline OCR", () => {
  test("joins CJK glyphs, maps words to line boxes and keeps paragraph breaks", () => {
    const tsv = [
      "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
      "4\t1\t1\t1\t1\t0\t1\t1\t70\t40\t-1\t",
      "5\t1\t1\t1\t1\t1\t5\t6\t10\t11\t95\t中",
      "5\t1\t1\t1\t1\t2\t16\t5\t10\t10\t90\t日",
      "5\t1\t1\t1\t1\t3\t34\t6\t23\t11\t100\tOCR",
      "5\t1\t1\t1\t2\t1\t8\t22\t37\t10\t99\tかな",
      "5\t1\t1\t2\t1\t1\t6\t45\t18\t10\t94\tText",
    ];
    const result = parseTsv(tsv.join("\r\n"));
    expect(result.text).toBe("中日 OCR\nかな\n\nText");
    expect(result.lines?.[0].box).toEqual({
      x: 5,
      y: 5,
      width: 52,
      height: 12,
    });
    expect(() => parseTsv("unsupported output")).toThrow(
      "engine_offline_failed",
    );
  });
  test("bridge preserves whitespace and validates optional coordinates", () => {
    expect(parseBridge("    code()\n").text).toBe("    code()");
    expect(parseBridge(JSON.stringify({ texts: ["a", "b"] })).text).toBe(
      "a\nb",
    );
    expect(
      parseBridge(
        JSON.stringify({
          lines: [{ text: "a", box: { x: -3, y: 8, width: 1, height: 1 } }],
        }),
      ),
    ).toEqual({ text: "a", lines: [{ text: "a" }] });
    expect(() =>
      parseBridge(JSON.stringify({ status: "error", message: "not for logs" })),
    ).toThrow("engine_bridge_failed");
  });
  test("cancelled recognition never starts a service", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      createOcrProvider("llm").recognize({
        imagePath: "not-read",
        settings: DEFAULT_SETTINGS,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ key: "engine_cancelled" });
  });
});

describe("vision OCR privacy", () => {
  afterEach(() => jest.restoreAllMocks());

  test("local failures and unavailable legacy providers never contact another service", async () => {
    const fetchSpy = jest
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error());
    const request = {
      imagePath: "no file",
      settings: { ...DEFAULT_SETTINGS, offlineLanguages: "-invalid" },
    };
    for (const name of [
      "offline",
      "bridge",
      "baidu",
      "google_vision",
    ] as const) {
      await expect(
        createOcrProvider(name).recognize(request),
      ).rejects.toHaveProperty("key");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  test("only sends the chosen image, requests transcription and rejects incomplete or sensitive responses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wox-private-"));
    const request: OcrRequest = {
      imagePath: join(dir, "local-name-never-sent.png"),
      providerRow: {
        model: "sample-model",
        apiKey: "placeholder",
        baseUrl: "https://example.invalid/v1",
      },
      settings: DEFAULT_SETTINGS,
      format: "formula",
    };
    try {
      writeFileSync(
        request.imagePath,
        Buffer.from([0x89, 80, 78, 71, 13, 10, 26, 10]),
      );
      const fakeFetch = jest
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          Response.json({ choices: [{ message: { content: "   a\n  b" } }] }),
        )
        .mockResolvedValueOnce(
          Response.json({
            choices: [
              { finish_reason: "length", message: { content: "partial" } },
            ],
          }),
        )
        .mockResolvedValueOnce(new Response("not for logs", { status: 401 }))
        .mockRejectedValueOnce(new Error("not for logs"));
      const provider = createOcrProvider("llm");
      const invalid = join(dir, "not-a-picture.png");
      writeFileSync(invalid, "not an image");
      await expect(
        provider.recognize({ ...request, imagePath: invalid }),
      ).rejects.toMatchObject({ key: "engine_image" });
      expect(fakeFetch).not.toHaveBeenCalled();
      await expect(provider.recognize(request)).resolves.toMatchObject({
        text: "   a\n  b",
      });
      const [endpoint, init] = fakeFetch.mock.calls[0];
      expect(endpoint).toBe("https://example.invalid/v1/chat/completions");
      expect(init?.redirect).toBe("error");
      expect(init?.body).toContain("LaTeX");
      expect(init?.body).not.toContain("local-name-never-sent");
      for (const key of [
        "engine_incomplete",
        "engine_service_auth",
        "engine_service_error",
      ]) {
        await expect(provider.recognize(request)).rejects.toMatchObject({
          key,
          message: key,
          params: {},
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const fixture = process.env.WOX_OCR_ENGINE_FIXTURE;
if (fixture && process.platform === "win32") {
  test("Windows OCR server and executable bridge use the same image with spaces in both paths", async () => {
    const root = mkdtempSync(join(tmpdir(), "Wox OCR fixture "));
    const executableDir = join(root, "bin", "WindowsOcr");
    try {
      cpSync(join(fixture, "app"), executableDir, { recursive: true });
      const imagePath = join(root, "示例 OCR.png");
      copyFileSync(join(fixture, "screenshots", "ocr-input.png"), imagePath);
      const request = {
        imagePath,
        pluginDirectory: root,
        settings: DEFAULT_SETTINGS,
      };
      const bundled =
        await createOcrProvider("windows_app_sdk").recognize(request);
      expect(bundled.text.trim()).not.toBe("");
      expect(bundled.lines?.[0].box?.width).toBeGreaterThan(0);
      const fallback = await createOcrProvider("wechat_qq").recognize(request);
      expect(fallback).toMatchObject({
        text: bundled.text,
        providerKey: "windows_app_sdk",
        fallback: "fallback_windows_bridge",
      });
      const bridge = await createOcrProvider("bridge").recognize({
        ...request,
        providerRow: { command: join(executableDir, "WindowsOcr.exe") },
      });
      expect(bridge.text).toEqual(bundled.text);
    } finally {
      closeEngines();
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 45000);
}

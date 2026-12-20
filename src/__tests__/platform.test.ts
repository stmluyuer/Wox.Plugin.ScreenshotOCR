import {
  WoxScreenshotProvider,
  WindowsClipboardImageProvider,
} from "../platform";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";

jest.mock("node:child_process", () => ({ execFile: jest.fn() }));

const ctx = {} as never;
const screenshot = jest.fn();
const hide = jest.fn();
const api = { Screenshot: screenshot, HideApp: hide };
const success = { Success: true, ScreenshotPath: __filename, ErrMsg: "" };
const provider = new WoxScreenshotProvider({
  pluginDirectory: __dirname,
  api: api as never,
});

beforeEach(() => jest.resetAllMocks());

describe("WoxScreenshotProvider", () => {
  test("passes auto-confirm without hiding an already managed launcher", async () => {
    screenshot.mockResolvedValue(success);
    await expect(provider.captureRegion(ctx, "wox", true)).resolves.toEqual({
      path: __filename,
      source: "capture",
    });
    expect(screenshot).toHaveBeenCalledWith(ctx, {
      HideAnnotationToolbar: true,
      AutoConfirm: true,
    });
    expect(hide).not.toHaveBeenCalled();
    expect(execFile).not.toHaveBeenCalled();
  });

  test("cancellation is not a new screenshot request", async () => {
    screenshot.mockResolvedValue({ Success: false, ErrMsg: "cancelled" });
    await expect(provider.captureRegion(ctx, "wox")).resolves.toBeNull();
    expect(execFile).not.toHaveBeenCalled();
  });

  test("failure, bad path, or late callback never launches another capture", async () => {
    screenshot
      .mockRejectedValueOnce(new Error("private path"))
      .mockResolvedValueOnce({ ...success, ScreenshotPath: "" });
    for (let i = 0; i < 2; i++) {
      await expect(provider.captureRegion(ctx, "wox")).rejects.toMatchObject({
        message: "error_wox_screenshot_failed",
      });
    }
    const task = new AbortController();
    screenshot.mockImplementationOnce(async () => {
      task.abort();
      return success;
    });
    await expect(
      provider.captureRegion(ctx, "wox", false, task.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(execFile).not.toHaveBeenCalled();
  });

  test("already cancelled tasks have no clipboard or screenshot side effects", async () => {
    const task = new AbortController();
    task.abort();
    await expect(
      provider.captureRegion(ctx, "builtin", false, task.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      new WindowsClipboardImageProvider({
        pluginDirectory: __dirname,
      }).readImage(task.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(execFile).not.toHaveBeenCalled();
    expect(screenshot).not.toHaveBeenCalled();
  });

  (process.platform === "win32" ? test : test.skip)(
    "missing API uses isolated fallback, never trusts a different output path",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "截图 OCR-"));
      try {
        const options = {
          pluginDirectory: __dirname,
          cacheDirectory: dir,
          api: { HideApp: hide } as never,
        };
        const fallback = new WoxScreenshotProvider(options);
        const run = execFile as unknown as jest.Mock;
        run.mockImplementation((_exe, args: string[], options, callback) => {
          const output = args[args.indexOf("-OutputPath") + 1];
          expect(options.windowsHide).toBe(true);
          expect(options.encoding).toBe("utf8");
          writeFileSync(output, "sample");
          callback(null, {
            stdout: JSON.stringify({
              status: "ok",
              path: args.includes("-SkipConfirm") ? output : __filename,
            }),
          });
        });
        await expect(
          fallback.captureRegion(ctx, "wox", true),
        ).resolves.toMatchObject({
          fallback: "fallback_capture_builtin",
          owned: true,
        });
        await expect(
          new WindowsClipboardImageProvider(options).readImage(),
        ).rejects.toMatchObject({ key: "error_clipboard_read_failed" });
        expect(hide).not.toHaveBeenCalled();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

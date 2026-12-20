import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beginClipboardGuard } from "../clipboard-guard";

jest.mock("node:child_process", () => ({
  ...jest.requireActual("node:child_process"),
  spawn: jest.fn(),
}));

const platform = process.platform;
beforeEach(() => {
  Object.defineProperty(process, "platform", { value: "win32" });
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: platform });
  jest.useRealTimers();
  jest.resetAllMocks();
});

// 只模拟助手的管道；即使在 Windows 开发机上运行，也不接触真实剪贴板。
function start() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    kill: jest.fn(),
  });
  jest
    .mocked(spawn)
    .mockReturnValueOnce(child as unknown as ChildProcessWithoutNullStreams);
  const controller = new AbortController();
  const guard = beginClipboardGuard("plugin", controller.signal);
  return { child, controller, guard, fallback: jest.fn() };
}

test.each([
  ["changed", false],
  ["copied", true],
] as const)("native reply %s is final; never copy twice", async (reply, ok) => {
  const { child, guard, fallback } = start();
  const text = "原文\n🌙\r\n  line";
  child.stdout.write("ready\r\n");
  await guard.ready;
  expect(child.stdin.readableLength).toBe(0);
  child.stdin.once("finish", () => child.stdout.end(reply + "\r\n"));
  await expect(guard.copy(text, () => true, fallback)).resolves.toBe(ok);
  expect(child.stdin.read().toString("utf8")).toBe(text + "\0");
  expect(spawn).toHaveBeenCalledWith(
    expect.stringContaining("WindowsOcr.exe"),
    ["--guard-copy"],
    { windowsHide: true },
  );
  expect(fallback).not.toHaveBeenCalled();
  guard.close();
});

test("an unavailable helper preserves the OCR path but blocks an unguarded write", async () => {
  const { child, guard, fallback } = start();
  child.emit("error", new Error("unavailable"));
  await guard.ready;
  await expect(guard.copy("text", () => true, fallback)).rejects.toThrow(
    "copyFailed",
  );
  expect(fallback).not.toHaveBeenCalled();
  expect(child.stdin.readableLength).toBe(0);
});

test("superseding or cancelling before commit sends no text", async () => {
  const { child, controller, guard, fallback } = start();
  child.stdout.write("ready\n");
  await guard.ready;
  await expect(guard.copy("text", () => false, fallback)).resolves.toBe(false);
  controller.abort();
  guard.close();
  expect(child.kill).toHaveBeenCalledTimes(1);
  expect(child.stdin.readableLength).toBe(0);
  expect(fallback).not.toHaveBeenCalled();
});

test("manual selection is not subject to the helper response timeout", async () => {
  jest.useFakeTimers();
  const { child, guard, fallback } = start();
  child.stdout.write("ready\n");
  await guard.ready;
  jest.advanceTimersByTime(600_000);
  expect(child.kill).not.toHaveBeenCalled();
  const copy = guard.copy("text", () => true, fallback);
  await Promise.resolve();
  jest.advanceTimersByTime(3000);
  await expect(copy).rejects.toThrow("copyFailed");
  expect(fallback).not.toHaveBeenCalled();
});

test("non-Windows uses the existing Wox action only while live", async () => {
  Object.defineProperty(process, "platform", { value: "darwin" });
  const guard = beginClipboardGuard("plugin", new AbortController().signal);
  const fallback = jest.fn();
  await expect(guard.copy("text", () => false, fallback)).resolves.toBe(false);
  await expect(guard.copy("text", () => true, fallback)).resolves.toBe(true);
  expect(fallback).toHaveBeenCalledTimes(1);
  expect(spawn).not.toHaveBeenCalled();
});

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { helperPath } from "./engines/models";
import { I18nError } from "./types";

export interface ClipboardGuard {
  ready: Promise<void>;
  copy(
    text: string,
    live: () => boolean,
    copyViaHost: () => Promise<void>,
  ): Promise<boolean>;
  close(): void;
}

export function beginClipboardGuard(
  directory: string,
  signal: AbortSignal,
): ClipboardGuard {
  // Wox 的公共 API 只有无条件 Copy，没有序号或条件写入接口。
  if (process.platform !== "win32") {
    return {
      ready: Promise.resolve(),
      async copy(_, live, copyViaHost) {
        if (signal.aborted || !live()) return false;
        await copyViaHost();
        return true;
      },
      close() {},
    };
  }

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(helperPath(directory), ["--guard-copy"], {
      windowsHide: true,
    });
  } catch {
    // 即使保护不可用，也要让识别完成并保留结果。Windows 上不能回退到无条件写入。
    return {
      ready: Promise.resolve(),
      async copy() {
        throw new I18nError("copyFailed");
      },
      close() {},
    };
  }

  const lines = createInterface({ input: child.stdout });
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    lines.close();
    if (child.exitCode === null && !child.killed) child.kill();
  }
  child.stderr.resume();
  child.once("error", close);
  child.once("close", close);
  child.stdin.once("error", close);
  lines.once("error", close);
  lines.once("close", close);
  signal.addEventListener("abort", close, { once: true });

  // 只限制两次握手，不把手动框选或多张识别耗时算进超时。
  function reply(): Promise<string> {
    return new Promise((resolve) => {
      const timer = setTimeout(close, 3000);
      function finish(line = "") {
        clearTimeout(timer);
        lines.off("line", finish);
        lines.off("close", finish);
        resolve(line);
      }
      lines.once("line", finish);
      lines.once("close", finish);
    });
  }
  const ready = reply().then((status) => {
    if (status !== "ready") close();
  });
  if (signal.aborted) close();
  return {
    ready,
    async copy(text, live) {
      await ready;
      if (signal.aborted || !live()) return false;
      if (!text.trim()) throw new I18nError("empty");
      if (closed || text.includes("\0")) throw new I18nError("copyFailed");
      // 发送提交标记后不因新任务中断 EmptyClipboard / SetClipboardData 之间的临界区。
      signal.removeEventListener("abort", close);
      const result = reply();
      child.stdin.end(text + "\0", "utf8");
      const status = await result;
      if (status === "changed") return false;
      if (status !== "copied") throw new I18nError("copyFailed");
      return true;
    },
    close,
  };
}

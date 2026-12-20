import { readFile, stat, writeFile } from "node:fs/promises";
import { setImmediate as yieldThread } from "node:timers/promises";
import { decode } from "jpeg-js";
import { PNG } from "pngjs";
import type { Box, ImageMode, OcrLine } from "../types";

type Bitmap = { width: number; height: number; data: Buffer };
type Skip = "unsupported" | "oversize";
interface Prepared {
  path: string;
  skipped?: Skip;
  mapLines(lines: OcrLine[]): OcrLine[];
}

// Wox 的插件共享 Node 宿主；大图交还原生识别，避免同时持有多个超大 RGBA 缓冲。
const maxPixels = 12_000_000;
async function loadImage(
  path: string,
  signal?: AbortSignal,
): Promise<Bitmap | Skip> {
  signal?.throwIfAborted();
  if ((await stat(path)).size > 40 * 1024 * 1024) return "oversize";
  const data = await readFile(path, { signal });
  try {
    if (data.length >= 33 && data.readUInt32BE(0) === 0x89504e47) {
      const w = data.readUInt32BE(16);
      const h = data.readUInt32BE(20);
      if (!w || !h) return "unsupported";
      if (w * h > maxPixels) return "oversize";
      return await new Promise<PNG>((resolve, reject) => {
        new PNG().parse(data, (error, img) =>
          error ? reject(error) : resolve(img),
        );
      });
    }
    if (data[0] === 255 && data[1] === 216) {
      return decode(data, {
        maxMemoryUsageInMB: 192,
        maxResolutionInMP: maxPixels / 1e6,
      });
    }
  } catch {
    // 不支持的编码仍可能由系统助手或另一引擎读取。
    return "unsupported";
  }
  return "unsupported";
}

async function saveImage(
  image: Bitmap,
  path: string,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const png = new PNG({ deflateLevel: 2, filterType: 0 });
  png.width = image.width;
  png.height = image.height;
  png.data = image.data;
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    png.on("data", (block: Buffer) => chunks.push(block));
    png.on("error", reject);
    png.on("end", resolve);
    png.pack();
  });
  await writeFile(path, Buffer.concat(chunks), {
    flag: "wx",
    mode: 0o600,
    signal,
  });
}

function percentile(hist: Uint32Array, total: number, q: number): number {
  let count = 0;
  for (let v = 0; v < 256; v++) {
    count += hist[v];
    if (count >= total * q) return v;
  }
  return 255;
}

function threshold(hist: Uint32Array, total: number): number {
  // 大津法：分割前景和背景；仅文档/漫画模式主动丢弃灰阶。
  let sum = 0,
    lowCount = 0,
    lowSum = 0,
    best = 0,
    first = 127,
    last = 127;
  for (let v = 0; v < 256; v++) sum += hist[v] * v;
  for (let v = 0; v < 255; v++) {
    lowCount += hist[v];
    lowSum += hist[v] * v;
    if (!lowCount || lowCount === total) continue;
    const separation =
      (sum * lowCount - total * lowSum) ** 2 / (lowCount * (total - lowCount));
    if (separation > best) {
      best = separation;
      first = last = v;
    } else if (separation === best) last = v;
  }
  // 两个峰之间没有像素时取区间中点，避免插值后的细笔画被阈值 0 抹去。
  return Math.round((first + last) / 2);
}

function removeSpecks(gray: Uint8Array, width: number, height: number): void {
  // 只修正四邻域一致而中心突变的孤点，不平滑细笔画。
  for (let y = 1; y < height - 1; y++) {
    for (let p = y * width + 1; p < (y + 1) * width - 1; p++) {
      const l = gray[p - 1],
        r = gray[p + 1],
        a = gray[p - width],
        b = gray[p + width];
      if (
        Math.abs(gray[p] - l) > 100 &&
        Math.max(l, r, a, b) - Math.min(l, r, a, b) < 24
      ) {
        gray[p] = (l + r + a + b) >> 2;
      }
    }
  }
}

function clip(box: Box, w: number, h: number, scale = 1): Box | undefined {
  if (box.width <= 0 || box.height <= 0) return;
  const x = Math.max(0, Math.floor(box.x / scale));
  const y = Math.max(0, Math.floor(box.y / scale));
  const right = Math.min(w, Math.ceil((box.x + box.width) / scale));
  const bottom = Math.min(h, Math.ceil((box.y + box.height) / scale));
  if (right > x && bottom > y)
    return { x, y, width: right - x, height: bottom - y };
  return undefined;
}

async function resample(
  gray: Uint8Array,
  width: number,
  height: number,
  scale: number,
  cut: number | undefined,
  signal?: AbortSignal,
): Promise<Bitmap> {
  const w = width * scale,
    h = height * scale;
  const data = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++) {
    if (y % 128 === 0) {
      await yieldThread();
      signal?.throwIfAborted();
    }
    // 像素中心对齐的双线性插值。二值化放在缩放之后，避免黑白边缘重新变灰。
    const fy = Math.max(0, (y + 0.5) / scale - 0.5);
    const top = Math.floor(fy);
    const bottom = Math.min(top + 1, height - 1);
    const wy = fy - top;
    for (let x = 0; x < w; x++) {
      let v = gray[y * width + x];
      if (scale > 1) {
        const fx = Math.max(0, (x + 0.5) / scale - 0.5);
        const left = Math.floor(fx),
          right = Math.min(left + 1, width - 1);
        const wx = fx - left;
        const a =
          gray[top * width + left] * (1 - wx) + gray[top * width + right] * wx;
        const b =
          gray[bottom * width + left] * (1 - wx) +
          gray[bottom * width + right] * wx;
        v = Math.round(a * (1 - wy) + b * wy);
      }
      if (cut !== undefined) v = v <= cut ? 0 : 255;
      const offset = (y * w + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = v;
    }
  }
  return { data, width: w, height: h };
}

export async function prepareImage(
  path: string,
  mode: ImageMode,
  outputPath: string,
  signal?: AbortSignal,
): Promise<Prepared> {
  const original: Prepared = { path, mapLines: (lines) => lines };
  signal?.throwIfAborted();
  if (mode === "none") return original;
  const bitmap = await loadImage(path, signal);
  signal?.throwIfAborted();
  if (typeof bitmap === "string") return { ...original, skipped: bitmap };
  const { width, height, data } = bitmap;
  const pixels = width * height;
  const gray = new Uint8Array(pixels);
  const hist = new Uint32Array(256);
  for (let p = 0, i = 0; p < pixels; p++, i += 4) {
    const luma = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    const value = 255 - Math.round(((255 - luma) * data[i + 3]) / 255);
    gray[p] = value;
    hist[value]++;
  }
  const lo = percentile(hist, pixels, 0.005),
    hi = percentile(hist, pixels, 0.995);
  const median = percentile(hist, pixels, 0.5);
  const dark = median < 112;
  const tiny = height < 170 || width < 460;
  const enlarge =
    tiny || (mode !== "general" && Math.max(width, height) <= 1440);
  const scale =
    enlarge && Math.max(width, height) <= 2048 && pixels * 4 <= maxPixels
      ? 2
      : 1;
  if (mode === "general" && scale === 1 && !dark && hi - lo >= 155)
    return original;
  await yieldThread();
  signal?.throwIfAborted();

  if (mode === "document" || mode === "game" || mode === "manga")
    removeSpecks(gray, width, height);
  const map = new Uint8ClampedArray(256);
  const boost = mode === "game" ? 1.28 : mode === "manga" ? 1.1 : 1;
  // 低动态范围的纯色图禁止强行拉伸；深色界面则反转为白底黑字。
  for (let i = 0; i < 256; i++) {
    const stretched = hi - lo > 12 ? ((i - lo) * 255) / (hi - lo) : i;
    const base = dark ? 255 - stretched : stretched;
    map[i] = (base - 128) * boost + 128;
  }
  hist.fill(0);
  for (let p = 0; p < pixels; p++) {
    gray[p] = map[gray[p]];
    hist[gray[p]]++;
  }
  const cut =
    mode === "document" || mode === "manga"
      ? threshold(hist, pixels)
      : undefined;
  const image = await resample(gray, width, height, scale, cut, signal);
  await saveImage(image, outputPath, signal);
  return {
    path: outputPath,
    mapLines: (lines) =>
      lines.map((line) =>
        line.box
          ? { ...line, box: clip(line.box, width, height, scale) }
          : line,
      ),
  };
}

export async function highlightImage(
  path: string,
  boxes: Box[],
  outputPath: string,
  signal?: AbortSignal,
): Promise<void> {
  const bitmap = await loadImage(path, signal);
  signal?.throwIfAborted();
  if (typeof bitmap === "string") throw new Error("unsupported_preview");
  const { data, width, height } = bitmap;
  let marked = false;
  for (const original of boxes) {
    const rect = clip(original, width, height);
    if (!rect) continue;
    marked = true;
    const pad = Math.max(2, Math.min(8, Math.round(rect.height / 6)));
    const x1 = Math.max(0, rect.x - pad),
      x2 = Math.min(width, rect.x + rect.width + pad);
    const y1 = Math.max(0, rect.y - pad),
      y2 = Math.min(height, rect.y + rect.height + pad);
    for (let y = y1; y < y2; y++) {
      for (let x = x1; x < x2; x++) {
        const offset = (y * width + x) * 4;
        const edge = x < x1 + 2 || y < y1 + 2 || x >= x2 - 2 || y >= y2 - 2;
        const alpha = edge ? 1 : 0.17;
        data[offset] = data[offset] * (1 - alpha);
        data[offset + 1] = data[offset + 1] * (1 - alpha) + 180 * alpha;
        data[offset + 2] = data[offset + 2] * (1 - alpha) + 255 * alpha;
        if (edge) data[offset + 3] = 255;
      }
    }
  }
  if (!marked) throw new Error("no_preview_box");
  await saveImage(bitmap, outputPath, signal);
}

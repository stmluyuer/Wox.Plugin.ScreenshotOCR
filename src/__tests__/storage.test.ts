import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HistoryStore } from "../storage";
import type { RecognitionRecord } from "../types";

const images = {
  historyMode: "images",
  historyDays: 30,
  historyLimit: 50,
} as const;
const off = { ...images, historyMode: "off" } as const;
const text = { ...images, historyMode: "text" } as const;
let root: string;
let folder: string;
let store: HistoryStore;
let source: string;

function sample(at = Date.now()): RecognitionRecord {
  return {
    id: randomUUID(),
    at,
    mode: "raw",
    action: "copy",
    delivery: "pending",
    pages: [
      {
        imagePath: source,
        text: "Hello\n世界",
        formatted: "Hello 世界",
        lines: [
          { text: "Hello", box: { x: 4, y: 3, width: 32, height: 11 } },
          { text: "世界" },
        ],
        provider: "Tesseract",
        language: "chi_sim+eng",
        engine: "offline",
        imageMode: "none",
        format: "text",
      },
    ],
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "screenshotocr-history-tests-"));
  folder = join(root, "ocr-history-v1");
  store = new HistoryStore(root);
  source = join(root, "private-source.png");
  await writeFile(source, "fixture");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("disabled and failed requests do not create a history database", async () => {
  const record = sample();
  await store.save(record, off);
  record.pages[0].error = "recognition_failed";
  await store.save(record, images);
  expect(await store.list(images)).toEqual([]);
  expect(await readdir(root)).toEqual(["private-source.png"]);
});

test("text-only storage persists neither sources nor arbitrary request fields", async () => {
  const record = sample();
  Object.assign(record.pages[0], { apiKey: "example-credential" });
  await store.save(record, text);
  const files = await readdir(folder);
  expect(files).toHaveLength(1);
  const data = await readFile(join(folder, files[0]), "utf8");
  expect(data).not.toMatch(/imagePath|private-source|example-credential/);
  const restored = await new HistoryStore(root).list(text);
  expect(restored[0].pages[0].text).toBe("Hello\n世界");
  expect(restored[0].pages[0].imagePath).toBeUndefined();
  expect(record.pages[0].imagePath).toBe(source);
});

test("restores only its own images; deletion cannot follow files from metadata", async () => {
  const record = sample();
  record.pages.push({
    ...record.pages[0],
    text: "",
    formatted: "",
    lines: [],
    error: "recognition_failed",
  });
  await store.save(record, images);
  record.delivery = "copied";
  await store.save(record, images);
  const [saved] = await store.list(images);
  expect(saved.delivery).toBe("copied");
  expect(saved.pages).toHaveLength(2);
  expect(saved.pages[0].imagePath).not.toBe(source);
  expect(await readFile(saved.pages[0].imagePath!, "utf8")).toBe("fixture");
  const metadata = join(
    folder,
    (await readdir(folder)).find((f) => f.endsWith(".json"))!,
  );
  await writeFile(metadata, JSON.stringify(record));
  await rm(saved.pages[0].imagePath!);
  expect((await store.list(images))[0].pages[0].imagePath).toBeUndefined();
  await store.remove("../private-source.png");
  expect(await store.list(images)).toHaveLength(1);
  await store.remove(record.id);
  expect(await readdir(folder)).toEqual([]);
  expect(await readFile(source, "utf8")).toBe("fixture");
});

test("newest first, with limit, expiry, no-expiry and removal of owned images", async () => {
  const now = Date.now(),
    day = 86400000;
  const records = [sample(now - 3 * day), sample(now - 2 * day), sample(now)];
  for (const record of records) await store.save(record, images);
  await store.maintain({ ...images, historyLimit: 2 });
  expect(
    (await store.list({ ...images, historyDays: 0 })).map((e) => e.id),
  ).toEqual([records[2].id, records[1].id]);
  expect(await readdir(folder)).toHaveLength(4);
  await store.maintain({ ...images, historyDays: 1 });
  expect((await store.list(images)).map((e) => e.id)).toEqual([records[2].id]);
  expect(await readdir(folder)).toHaveLength(2);
  await store.remove(records[1].id);
  expect(await store.list(images)).toHaveLength(1);
});

test("corruption is local, clear works while disabled and respects unrelated files", async () => {
  const record = sample();
  await store.save(record, images);
  const metadata = join(
    folder,
    (await readdir(folder)).find((f) => f.endsWith(".json"))!,
  );
  await writeFile(metadata, "invalid history");
  await writeFile(join(folder, "notes.json"), "do not touch");
  const newer = sample();
  await store.save(newer, images);
  expect((await store.list(images)).map((e) => e.id)).toEqual([newer.id]);
  expect(await store.list(off)).toEqual([]);
  await Promise.all([store.save(sample(), images), store.clear()]);
  expect(await readdir(folder)).toEqual(["notes.json"]);
  expect(await readFile(source, "utf8")).toBe("fixture");
});

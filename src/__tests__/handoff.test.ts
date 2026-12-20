import type { Context, PluginInitParams } from "@wox-launcher/wox-plugin";
import { Host } from "../host";
import type { CapturedImage } from "../types";

const ctx = {} as Context;
const text = "/help\n  /read /copy  \n/ocr:1,2,3,4";
const desktopRect: CapturedImage["desktopRect"] = [-640, 120, 480, 160];
const allowed = async () => true;

function receiver(version = "2.2.0") {
  const api = {
    ChangeQuery: jest.fn(),
    GetPluginInfo: jest.fn(async () => ({
      Installed: true,
      Enabled: true,
      Ready: true,
      TriggerKeywords: ["tr"],
      Version: version,
    })),
  };
  const host = new Host({ API: api } as unknown as PluginInitParams);
  function sent(prefix: string) {
    expect(api.ChangeQuery).toHaveBeenCalledTimes(1);
    expect(api.ChangeQuery).toHaveBeenCalledWith(ctx, {
      QueryType: "input",
      QueryText: prefix + " " + text,
    });
  }
  return { api, host, sent };
}

test.each([
  "tr /once",
  "tr /read /ja:zh",
  "tr /book /bar /via:CaseSensitive /auto:ja",
  "tr /write /35 /copy /:zh",
  "tr /panel /microsoft /en",
])(
  "delimits literal text and live desktop coordinates after %s",
  async (route) => {
    const { host, sent } = receiver();
    await host.handoff(ctx, route, text, allowed, { desktopRect });
    sent(route + " /ocr:-640,120,480,160");
  },
);

test.each(["/ocr", "/ocr:1,2,3,4", "/text", "--"])(
  "replaces a configured %s separator; never reuses its coordinates",
  async (separator) => {
    const { host, sent } = receiver();
    await host.handoff(ctx, "TR  /once  " + separator, text, allowed);
    sent("tr /once /ocr");
  },
);

test("out-of-range coordinates do not remove literal protection", async () => {
  const { host, sent } = receiver();
  await host.handoff(ctx, "tr /read /ocr:1,2,3,4", text, allowed, {
    desktopRect: [0, 0, 1000000, 5],
  });
  sent("tr /read /ocr");
});

test("a different plugin receives exactly its configured arguments", async () => {
  const { host, api, sent } = receiver();
  await host.handoff(ctx, "find  /read /ocr", text, allowed, { desktopRect });
  sent("find  /read /ocr");
  expect(api.GetPluginInfo).not.toHaveBeenCalled();
});

test("attachment routing stays pinned and carries only the reference", async () => {
  const { host, sent } = receiver();
  const luxRef = "01ab".repeat(8);
  await host.handoff(ctx, "find /read", text, allowed, { luxRef, desktopRect });
  sent("tr /ref:" + luxRef);
});

test.each(["2.0.9", ""])(
  "no protocol guess for version %s",
  async (version) => {
    const { host, sent } = receiver(version);
    await host.handoff(ctx, "tr", text, allowed, { desktopRect });
    sent("tr");
  },
);

test.each(["self copy", "tr /ref:dead", "tr /help", "tr /ocr /once"])(
  "does not deliver a misconfigured target: %s",
  async (route) => {
    const { host, api } = receiver();
    host.aliases.push("SELF");
    await expect(host.handoff(ctx, route, text, allowed)).rejects.toMatchObject(
      {
        key: "badTarget",
      },
    );
    expect(api.ChangeQuery).not.toHaveBeenCalled();
  },
);

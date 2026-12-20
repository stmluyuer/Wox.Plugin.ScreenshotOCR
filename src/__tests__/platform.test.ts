import { WoxScreenshotProvider } from "../platform";

describe("WoxScreenshotProvider", () => {
  test("passes auto-confirm option to Wox screenshot API", async () => {
    const api = {
      HideApp: jest.fn(async () => undefined),
      Log: jest.fn(async () => undefined),
      Screenshot: jest.fn(async () => ({
        Success: true,
        ScreenshotPath: __filename,
        ErrMsg: "",
      })),
    };
    const provider = new WoxScreenshotProvider({
      pluginDirectory: __dirname,
      api: api as never,
    });
    (
      provider as unknown as {
        fallbackProvider: {
          captureRegion: jest.Mock;
        };
      }
    ).fallbackProvider.captureRegion = jest.fn();

    const result = await provider.captureRegion({} as never, "wox", true);

    expect(result).toEqual({ path: __filename, source: "capture" });
    expect(api.Screenshot).toHaveBeenCalledWith(
      {},
      {
        HideAnnotationToolbar: true,
        AutoConfirm: true,
      },
    );
    expect(api.HideApp).not.toHaveBeenCalled();
    expect(api.Log).not.toHaveBeenCalled();
    expect(
      (
        provider as unknown as {
          fallbackProvider: {
            captureRegion: jest.Mock;
          };
        }
      ).fallbackProvider.captureRegion,
    ).not.toHaveBeenCalled();
  });
});

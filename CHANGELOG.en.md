# Changelog

[简体中文](CHANGELOG.md) · [Home](README.en.md) · [User guide](docs/guide.en.md)

## 1.0.0 · Internal build

### Coming from the public 0.1.0 release

- **Pick an action before you capture.** Bind `ocr copy`, `ocr capture` and `ocr tr` to separate silent Wox query hotkeys. Release the mouse to copy, review, or hand off text. Cancelling or failing to recognize text does not replace your clipboard with an empty string.
- **Take just the part you need.** Select the full text, a paragraph, one line, or a field such as an email address, URL or date. Jump back to the matching area of the image when the engine supplies coordinates. Reopen the last successful result in this session with `ocr last`.
- **Paste, drop or process a batch.** Recognize several images in input order. Retry a single failed image without repeating the whole batch.
- **Recognize locally.** On Windows x64, use Windows OCR or install PP-OCRv6 Small or PP-OCRv5 Mobile with `ocr models`. Pin an engine or rerun an image using a different engine.
- **Rejoin wrapped text before translation.** Preview the outgoing paragraphs alongside the original line breaks with `ocr last`. The receiving plugin translates the text. Lists and dialogue retain their own boundaries where possible.
- **Save presets for repeat tasks.** Choose the source, recognition options and final action. Local history across sessions is optional and off by default.

### Changes in 1.0

- The Native AOT Windows helper runs without a separate .NET installation. The package went from 43.15 MiB in the 2.5.0 test build to 9.06 MiB. See the [same-machine comparison](docs/performance.md#english) for latency, memory, output parity and limitations.
- Six common settings stay visible. Open advanced options by category without resetting hidden values.
- Fixed a possible HTTP 403 when fetching enhanced models. Reinstalling verifies the files and repairs only missing or damaged components.

### Before upgrading

Use **Wox 2.5.1+** with Node.js available. The plugin ID is unchanged and saved choices carry over. On a fresh install, pressing Enter on `ocr` starts a capture for review. To always translate, bind `ocr tr` and check the target prefix. Explicit actions take priority. macOS and Linux require a separately configured engine. [Hotkeys](docs/guide.en.md#shortcuts) · [Engine setup](docs/guide.en.md#engines)

## 0.1.0

[Earlier public release](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases/tag/v0.1.0). Its interface and installation requirements differ from those on this branch.

# Changelog

[简体中文](CHANGELOG.md) · [Home](README.en.md) · [User guide](docs/guide.en.md)

## 1.0.2 · Internal build

- Wait for complete commands and confirm external engines for reference captures. Automatic copy on Windows leaves newer clipboard contents alone.

## 1.0.1 · Internal build

**Support starts at 1.0.0. This branch is no longer compatible with 0.1.x.** The plugin ID stays the same. No old settings are imported and no existing configuration, models, history or presets are cleared. [Check your OCR engine, Wox hotkeys and presets](docs/guide.en.md#upgrade) after upgrading.

- Old service tables, engine preferences and automatic handoff settings no longer take effect. Nine settings now have separate storage keys. If you used an early 2.x test build, set those options again as needed.
- Automatic selects local OCR only. You can still pin V6, V5 or Windows OCR. To use an external engine, configure a vision service or one of three independent custom bridges. A missing bridge path now prompts for configuration instead of switching to Windows OCR.
- Use `ocr tr` instead of `ocr translate` to send text. For immediate execution use `--run` or `!` instead of `--go`. Silent Wox query hotkeys don't need a suffix.

## 1.0.0 · Internal build

### Capture, review and handoff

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

Use **Wox 2.5.1+** with Node.js available. By default, pressing Enter on `ocr` starts a capture for review. To always send the text, bind `ocr tr` and confirm the receiving plugin. macOS and Linux require a separately configured engine. [Hotkeys](docs/guide.en.md#shortcuts) · [Engine setup](docs/guide.en.md#engines)

## Archive

[0.1.0](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases/tag/v0.1.0) remains available for reference only and is no longer maintained.

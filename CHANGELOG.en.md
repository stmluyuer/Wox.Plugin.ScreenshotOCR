# Changelog

[简体中文](CHANGELOG.md) · [Home](README.en.md) · [User guide](docs/guide.en.md)

## 1.1.0 · Unreleased

Changes since 0.1.0. Earlier 2.x numbers identified internal test builds, not public releases.

### Capture and use the text

- **Pick the action before capturing.** Bind `ocr copy`, `ocr capture` and `ocr tr` to separate silent Wox shortcuts for copying, reviewing and sending text. Cancellation and failed recognition never copy empty text. On Windows, automatic copy also leaves newer clipboard contents alone.
- **Review and correct.** Use `ocr last` to revisit the last five successful results. Copy or edit the full text, a page, paragraph, line or field. Locate text in the image when coordinates are available. Compare a second recognition before choosing a version. Changes are reversible, never resend automatically and don't alter saved history.
- **Paste, drop and process batches.** Each result opens the right image. Missing pages are marked and retries preserve the original order. Apply presets before or after recognition. Changing only layout or destination can reuse the text.
- **Translate a capture.** Join wrapped lines within paragraphs while keeping dialogue, options and lists separate. Set a destination and layout per preset. LuxTranslate 1.1.0 distinguishes text from commands. Retry a failed follow-up, edit the text and return it within the original 90-second window. Ordinary captures never count as references. Older receivers can still use regular `tr` queries.

### Recognition and settings

- **Local recognition.** On Windows x64 use Windows OCR, or install PP-OCRv6 Small and PP-OCRv5 Mobile with `ocr models`. Automatic mode stays local. Vision services and three custom bridges require explicit configuration. Retries identify external destinations and only offer to disable filters when one was applied.
- **Native AOT on Windows** removes the need for a separate .NET installation. Fixed a possible HTTP 403 during model downloads. Reinstalling repairs only missing or damaged files. See the [internal build comparison](docs/performance.md#english) for package size, latency, memory and OCR results.
- **Six common settings** stay visible. Other options open by category. Saved history, automatic execution while typing, recognition on paste and automatic handoff default to off. Automatic execution while typing requires a source, an action and quotes around file paths. Silent shortcuts, `--run` and `!` still work directly.

### Before upgrading

Requires **Wox 2.5.2+ and Node.js**. The plugin ID is unchanged. Existing data stays in place, but 0.1.x settings, permissions and presets are not imported. Check engines, shortcuts and presets. Use `ocr tr` instead of `ocr translate` and `--run` instead of `--go`. On macOS and Linux, configure an OCR engine separately. If you used an internal test build, see [switching versions](docs/guide.en.md#upgrade).

## Archive

[0.1.0](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases/tag/v0.1.0) remains available for reference only and is no longer maintained.

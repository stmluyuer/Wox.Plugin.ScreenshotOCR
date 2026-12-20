# <img src="images/app.svg" alt="" width="36" height="36"> Screenshot OCR 1.0

[English](README.en.md) · [中文](README.md) · [Report an issue](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/issues)

Select a region in [Wox](https://github.com/Wox-launcher/Wox) to copy text, review it, or pass it to another plugin. Use `ocr last` to retrieve the original text even after leaving the results. Local OCR on Windows needs neither an API key nor a translation plugin.

## Install and try it

1. Use **Wox 2.5.1 or later**. Check that Node.js is available in Settings → Plugins → Runtime settings. Double-click `wox.plugin.screenshotocr-1.0.0.wox` and confirm the version in the [Wox local installer](https://github.com/Wox-launcher/Wox/blob/v2.5.1/www/docs/guide/plugins/system/wpm.md). This guide describes that local package; the store and GitHub Releases may still list an older build.
2. Windows uses the bundled OCR helper by default. On macOS or Linux, first configure Tesseract, a custom bridge, or a vision model as described below.
3. Type `ocr` or `截图识别`. On a fresh install, press Enter and drag to select a region. Release to see the result and press Enter to copy all text. To adjust the selection before confirming, turn off **Start on mouse release**.

**Settings in 1.0.** Six everyday controls cover default action, release-to-recognize, copy notice, engine, text handling, and history. Under **More settings → Category**, show one group at a time or select **Collapsed**. Switching groups preserves saved values. Per-preset recognition overrides are initially collapsed. History limits appear when history is on.

**Windows x64.** The .NET 10 Native AOT helper includes the ONNX Runtime and its app-local Visual C++ dependencies. No separate .NET installation is needed. Windows OCR works with installed system OCR languages even without downloaded models.

### Set up Wox query hotkeys

Create three query hotkeys in Wox. Choose your own key combinations, enter the queries below and enable **silent execution** for all three. Do not append `--run`.

| Query         | After selecting a region                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ocr tr`      | Pass the text to another plugin. The default `tr` target requires [LuxTranslate](https://github.com/stmluyuer/Wox.Plugin.LuxTranslate), installed separately. |
| `ocr copy`    | Copy the text directly and paste it in your current app. Disable **Notify after quick copy** to suppress the confirmation.                                    |
| `ocr capture` | Review the full text, paragraphs, lines, or extracted items.                                                                                                  |

Canceling, finding no text, or failing to recognize an image does not replace clipboard contents with empty text. The captured image itself is not copied.

## Input and results

| Query                                | What it does                                                                                         |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `ocr cap`, `ocr translate`           | Aliases for `ocr capture` and `ocr tr`, respectively.                                                |
| `ocr cb`, `ocr clipboard`            | Read a clipboard image (Windows only). `ocr cb tr` and `ocr tr cb` also pass the text to the target. |
| `ocr file "C:\Docs\page 1.png" view` | Open an image and review the text. Use `f` for short, e.g. `ocr f "C:\Docs\page 1.png" tr`.          |
| `ocr last`, `ocr last 404`           | Open the latest successful result in this plugin session, optionally filtered by keyword.            |
| `ocr retry`                          | Revisit a failed recognition when the image is still available.                                      |
| `ocr history`, `ocr history 404`     | Manage saved results or find entries by keyword.                                                     |

When typing a recognition command, add a **space** followed by `--run`, `--go` or `!` to skip Enter, e.g. `ocr cb copy --run`. You can also enable **Run complete commands as you type**. If you often append paths or actions, leave it off and use the suffix instead.

- **Paste and drop:** Use `Ctrl+V` (`Cmd+V` on macOS) in the launcher, drop image files onto Wox, or invoke a Wox file selection query on images selected in Explorer. Preview an image before recognition, or recognize several together. Combined text follows input order. Retry individual failures without discarding the other pages. Automatic recognition of a single pasted or dropped image is off by default and only runs the bundled local helper (Windows OCR, Balanced, PP-OCRv6 Small or PP-OCRv5 Mobile).
- **Select and review:** Copy all text or select a paragraph, line, URL, email, path, IP address, number, error code, date, time or color. Extracted items are not executed. Use the action menu to see the original image, reformat text, copy, send, or run another engine. Locate text on the original when both the image and line coordinates are available.
- **Long previews:** Wox may omit the middle of a long preview. Use **Next text page** and **Previous text page** in the action menu to read all of it. Copy and send still use the complete selection. Incomplete batches open for review instead of sending partial text; a successful retry restores the page in its original position.
- **Reformat without running OCR again:** Checked fields (default) repairs spacing and punctuation in structured values such as URLs, emails, IP addresses, dates and hex codes while keeping line breaks. Local PP-OCR uses glyph geometry and limited local re-reading to review ambiguous characters, missing spaces and raised or lowered digits. For Japanese, it checks alternate readings from the same pass against nearby text and glyphs on the same image, including long vowels, small kana and voicing marks. Clear shapes before the first letter can restore omitted square bullets and reference marks. Tiny or touching characters may be indistinguishable; check important identifiers against the image. If changed, an original copy remains available. The Code image preset and specialized formats skip automatic repair. Original keeps the engine output. Smart handles CJK spacing and soft wraps. Plain text normalizes whitespace within lines. Single line joins lines. Code preserves indentation and line breaks reported by the engine; it cannot restore whitespace that the engine missed.

### Send text to LuxTranslate or another plugin

**Target query prefix** defaults to `tr`. You can enter another plugin's keyword and optional arguments. Try `tr hello` manually first. When Wox exposes plugin information, Screenshot OCR checks whether LuxTranslate is installed, enabled and handles the default keyword. Check other prefixes yourself before passing text to them.

**Layout before sending (2.4).** With Checked fields, `ocr tr` and sending full text or paragraphs to `tr` join soft wraps using line geometry, spacing, punctuation and script. Lists, code, dialogue, fields, paragraph breaks and image boundaries are kept separate where detectable. Japanese middle dots, symbols and numbering mark separate list items. Inline quotations can continue a sentence without joining separate dialogue or speaker labels. English words receive spaces; Chinese and Japanese text normally joins without them. Without reliable coordinates the plugin uses text cues only. Reflow uses no additional inference or translation service.

- `ocr last` keeps the line-by-line result. If the outgoing text differs, **Translation input · Paragraphs** previews the reflowed version for copying or sending. **Send as displayed** bypasses reflow.
- Choose **Send as displayed** in settings to disable reflow, or **Send paragraphs** to enable it for a custom translation keyword. Original, Code, Plain, Single line and Smart send their selected formatting. Individual lines, fields and the raw result are sent as selected.

Screenshot OCR saves the result first, then puts the full text into a Wox input query. This does not use the clipboard or send the image to the target. LuxTranslate handles translation independently. Wox or the target may retain queries, parse options or impose length limits. Sending a query does not confirm successful translation. For example, LuxTranslate 0.1.8 may interpret leading `history`, `his`, service aliases or language codes as commands. If the target does not open or text looks different, use `ocr last` to inspect the original, copy it or try again.

## Custom presets

Add a row under **Custom presets → Recognition presets**. Enter the command **without `ocr`**. Save it and bind a query such as `ocr game` to a Wox hotkey.

| Name      | Command | Input     | Engine                         | Preprocessing  | Format   | Text formatting         | Action                | Confirm selection  |
| --------- | ------- | --------- | ------------------------------ | -------------- | -------- | ----------------------- | --------------------- | ------------------ |
| Subtitles | `game`  | Capture   | Tesseract (offline)            | Game subtitles | Text     | Smart paragraphs        | Pass to target plugin | Skip               |
| Code      | `code`  | Capture   | Windows OCR                    | Code           | Text     | Code (keep indentation) | Copy recognized text  | Skip               |
| Document  | `doc`   | Clipboard | OpenAI-compatible vision model | Document       | Markdown | Original                | Show results          | Use global setting |

Configure the chosen engines first. `ocr game copy` copies instead of sending. **`ocr doc` sends the clipboard image to the selected model.** File presets require a path after the command. Start a command with a letter or digit, then use letters, digits, hyphens or underscores. Built-in commands are reserved. Duplicate commands are case-insensitive and disable all matching rows.

Adaptive (default) handles small text, dark backgrounds and low contrast inside the local helper without re-encoding images. Tesseract uses the General preset in Adaptive mode; bridges and vision services get the original. The source is always retained. General checks dimensions and contrast before filtering. Game subtitles and Code can enlarge small images, stretch contrast and invert dark backgrounds. Document and Manga also remove specks and binarize. Filters are not guaranteed to improve accuracy; retry without them if strokes disappear. Manual filters and highlighted previews support PNG/JPEG up to 40 MiB and 12 megapixels. Other images go directly to the engine, subject to its format support.

## Choose an engine

**Local enhancement (Windows x64):** Enter `ocr models`, choose [RapidAI's detection and recognition models](https://github.com/RapidAI/RapidOCR/blob/main/python/rapidocr/default_models.yaml) and press Enter to install or verify. PP-OCRv6 Small (~29.7 MiB) and PP-OCRv5 Mobile (~20.5 MiB) are stored separately in `ppocr-v6-small` and `ppocr-v5-mobile` under the plugin data directory. Only the selected files are requested from ModelScope, with pinned SHA-256 checksums. No images or text are sent, no automatic downloads. Inference runs locally on CPU without Python, GPU or credentials.

- **Previous or local default** keeps an explicitly chosen engine, bridge executable or language. With the local default or an unconfigured legacy bridge and automatic language, installed V6 Small runs first. Windows OCR runs only on failure or empty output. With V5 alone, the default remains Balanced. Without models, it uses Windows OCR.
- **Balanced** starts with Windows OCR and invokes the local model (V6 preferred, V5 when V6 is not installed) for small text, mixed scripts, dense numeric or technical content and similar cases. If the model fails or loses too much text, Windows output is retained.
- **Explicit models**: choose PP-OCRv6 Small or PP-OCRv5 Mobile in settings, presets or result actions to pin a model without switching engines. Adaptive mode locates lines on uniform backgrounds and uses the detector when the background is complex or recognition is uncertain. Best for horizontal screen text; rotated, vertical, handwritten or complex layouts can lose content. Input limit: 40 megapixels. No engine wins on every image.
- **For speed** select Windows OCR. Re-run a different engine on the original from the result actions without repeating copy or handoff.

**Screenshot performance (2.5).** The local helper warms up during selection and exits after about one idle minute, extended to three or five minutes for repeated requests. Long text is recognized in parallel batches without reducing resolution. Complex backgrounds and ambiguous rows still use full detection. For slow captures (about 850 ms or more after selection) or delivery failures, the plugin may log stage timings and status locally in Wox, without images, text or paths in these timing entries.

**Windows OCR.** The bundled Windows x64 helper uses Windows Runtime OCR. **Windows OCR languages** defaults to `auto`, which selects an available recognizer using system preferences. Alternatively enter up to eight tags, e.g. `zh-CN,ja-JP,en-US`. Auto can add another installed language when needed. Explicit languages are compared per line using box overlap, script and coverage. For missing languages, install the corresponding OCR support in Windows language options or choose an installed language. The built-in region selector is Windows-only. Other platforms use Wox Screenshot; paste or drop files instead of using `ocr cb`.

**Tesseract (offline).** Independent of Windows OCR. The executable and language models are not bundled.

1. On Windows, follow the [Tesseract installation guide](https://tesseract-ocr.github.io/tessdoc/Installation.html#windows) for 5.x and the languages you need. On macOS, use [`brew install tesseract-lang`](https://formulae.brew.sh/formula/tesseract-lang). On Debian or Ubuntu, use `sudo apt install tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-jpn tesseract-ocr-eng`.
2. Run `tesseract --list-langs`. If the program is not on PATH, try `& 'C:\Program Files\Tesseract-OCR\tesseract.exe' --list-langs` in PowerShell. Missing models? Download `chi_sim.traineddata`, `jpn.traineddata` or `eng.traineddata` from [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) into the installation's `tessdata` directory.
3. Set **OCR engine** to **Tesseract (offline)**. For **Tesseract executable**, use `tesseract` or the absolute executable path without arguments or quotes. Set **Tesseract languages** to `chi_sim+jpn+eng` for Simplified Chinese, Japanese and English or `eng` for English alone. More languages usually take longer. Raise **OCR timeout (ms)** from the default `15000` if needed.

**Vision models and bridges.** Add a row in this settings table, then select the corresponding engine globally or in a preset. Only the first row per service is used. A local failure or timeout never switches to cloud OCR automatically.

- **Vision model:** Enter a vision-capable OpenAI-compatible base URL (e.g. `https://api.openai.com/v1`), model ID and required API key. Images go to that service via `chat/completions`. Markdown, tables, LaTeX formulas, handwriting and complex layouts depend on model support. Other engines return ordinary text.
- **Custom bridge:** Enter the path to a trusted executable without arguments. It receives one absolute image path and writes UTF-8 text or JSON to standard output, e.g. `{"text":"Hello","lines":[{"text":"Hello","box":{"x":12,"y":8,"width":80,"height":20}}]}`. Coordinates are in pixels of the supplied image. Legacy Snipping Tool and WeChat/QQ options without a bridge path use Windows OCR; they do not connect directly to those apps.

## History and upgrades

- When upgrading from 2.0, unset image and text modes now default to Adaptive and Checked fields. Choose Original or Code to preserve the characters reported by the engine.

- `ocr last` is session-only. Saved history defaults to Off. Choose Text only or Text and images. The default limits are 50 entries and 30 days. Set days to 0 to keep only the entry limit. A text-only record cannot restore the source image. Local files are stored under `ocr-history-v1` in the plugin data directory, or `~/.wox-screenshot-ocr/ocr-history-v1` when Wox does not supply one. They are not encrypted.
- Turning history off hides existing records. Switching to Text only does not remove previously saved images. Use `ocr history` to delete individual entries or clear everything. Clearing is available even with history off. This affects only the plugin's saved copies, not your files or Wox's own screenshot, clipboard and query histories.
- When upgrading from 0.1.0, the plugin keeps its ID, aliases and saved choices for default action, automatic execution, capture and confirmation, engines and service table, timeout and target prefix. Unsaved defaults follow 2.0: `ocr` offers capture and review first, recognition starts on release and text is not automatically sent out. If you relied on translation as the old default, bind `ocr tr` explicitly.
- **Explicit actions override presets, which override global settings.** The old automatic handoff setting applies only to clipboard commands, file commands and presets without an action. It cannot override `ocr capture`, `ocr copy` or an explicit `view` or `copy` suffix. Review the previous engine selection after upgrading. To keep recognition local, explicitly select a local engine.

<details>
<summary>Legacy file demo (Wox 2.4.7 / Screenshot OCR 0.1.0; the 2.0 UI differs)</summary>

![File recognition in 0.1.0](https://raw.githubusercontent.com/stmluyuer/Wox.Plugin.ScreenshotOCR/2da31550d6454adec0031886dcec40d5cd836665/screenshots/ocr-file-demo.gif)

Download the [sample input](https://raw.githubusercontent.com/stmluyuer/Wox.Plugin.ScreenshotOCR/2da31550d6454adec0031886dcec40d5cd836665/screenshots/ocr-input.png) and substitute its path in `ocr file "C:\Temp\ocr-input.png" view`.

![Legacy input and OCR output comparison](https://raw.githubusercontent.com/stmluyuer/Wox.Plugin.ScreenshotOCR/2da31550d6454adec0031886dcec40d5cd836665/screenshots/ocr-result-comparison.png)

</details>

## Build from source

On Windows x64 use Node.js, pnpm, the .NET 10 SDK, and Visual Studio 2022 or newer with Desktop development with C++, the Windows SDK and x64 VC++ Redist. From this version's source directory, run `pnpm install`, `pnpm test` and `pnpm run package`. Packaging includes formatting, building, and publishing the self-contained Windows x64 helper. It produces `dist/` and `wox.plugin.screenshotocr-1.0.0.wox` without installing anything into Wox.

Developed and tested with assistance from OpenAI Codex. The author is responsible for requirements, review, verification and release decisions. [MIT License](LICENSE)

For compiler comparisons only, set OCR_PUBLISH_MODE=Managed when packaging. This creates tmp/managed-dist and a separate -managed package without replacing dist. The default is Aot. Debug symbols stay in tools/WindowsOcr/bin/symbols.

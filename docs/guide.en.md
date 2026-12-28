# Screenshot OCR user guide

[Back to the README](../README.en.md) · [中文](guide.md)

[Get started](#start) · [Upgrading](#upgrade) · [Hotkeys](#shortcuts) · [Image sources](#input) · [Review results](#results) · [Translation](#translation) · [Presets](#presets) · [OCR engines](#engines) · [History and privacy](#privacy) · [Troubleshooting](#faq)

<a name="start" id="start"></a>

## Copy text from your screen

This guide covers the **1.1.0 release line**. You can [build it from source](build.md). The Wox store and GitHub Releases may offer different versions. If you've used an older release or a test build, read [Upgrading](#upgrade) first.

1. Use [Wox](https://github.com/Wox-launcher/Wox) **2.5.2 or later**. Check that Node.js is available under **Settings → Plugins → Runtime settings**. Double-click `wox.plugin.screenshotocr.wox` and confirm installation in Wox.
2. **Windows x64:** If Windows has OCR support for your language, you're ready to go. No API key, translation plugin or extra model is needed. The bundled .NET 10 Native AOT helper includes ONNX Runtime and the required Visual C++ components. You don't need to install .NET. **macOS and Linux:** [Set up Tesseract, a bridge or a vision model](#engines) first.
3. Enter `ocr capture` in Wox, press Enter and drag around the text. By default, recognition starts when you release the mouse button. Select **Full text** in the results, press Enter to copy and paste into your app.

Type just `ocr` or `截图识别` to see available actions. Press Enter to run the **Default action**. A fresh install starts with **Capture and view**. You can change it to capture and copy, read a clipboard image or send the text to another plugin. Both keywords work in all the examples below.

**Where are the settings?** Open Screenshot OCR in Wox's plugin settings and scroll to **Capture and input**, **Recognition and layout**, **Translation handoff**, **History and privacy**, **Custom presets** or **External engines**. Your saved settings and presets still apply.

**Try a short query:** Type `ocr copy`, press Enter and select `Platform 7 · 19:30`. Paste it into a text editor. Then use `ocr last 19` to find the time again without another capture.

<a name="upgrade" id="upgrade"></a>

## Upgrading

**Used an internal 2.x build?** The 1.1.0 numbering starts the public release line. Wox loads the highest version for the same plugin ID. Quit Wox, move all `@2.x` test directories for this plugin outside the plugins folder as a backup, then install 1.1.0. Leave the plugin data folder alone. Skip this step if you've only used 0.1.x.

The plugin ID is unchanged. Version 1.1.0 keeps the `ocr3_` settings, presets, compatible models and `ocr-history-v3` records of internal builds 2.7 and 2.8. If you enabled automatic execution while typing, check [which commands run immediately](#shortcuts).

**From 0.1.x or internal 2.6.x:** Settings from these versions are no longer compatible. The plugin doesn't import service settings, keys, permissions or presets. It leaves your old data alone and can reuse compatible local models. Wox Screenshot is the default. You can reselect the built-in selector. Check these three things:

1. **OCR engine and permissions:** Review a sample with `ocr capture`. For external OCR, configure a service or bridge again under **External engines**, supply any required keys and select it explicitly.
2. **Wox hotkeys and the receiving plugin:** Wox hotkeys aren't rewritten. Use `ocr capture` to review or `ocr copy` to copy. Confirm the target plugin and prefix before replacing `ocr translate` with `ocr tr`. Replace `cap`, `f`, and `--go` with `capture`, `file`, and `--run`, respectively. Silent hotkeys don't need a suffix.
3. **Presets and automatic actions:** Recreate the presets you need. Automatic execution while typing, recognition on paste and handoff when no action is specified all start off. A hotkey explicitly bound to `ocr tr` still requests a handoff.

Entries from 2.6.x won't appear in `ocr history`. **Clearing history removes records shared with the internal 2.7 and 2.8 builds.** It leaves earlier records alone. [History and privacy](#privacy)

<a name="shortcuts" id="shortcuts"></a>

## Set up query hotkeys

In Wox, add a query hotkey for each action you want. Choose your own keys, enter the query below and enable **silent execution**. Don't append `--run`.

| Goal | Query | After you select a region |
| --- | --- | --- |
| Paste into another app | `ocr copy` | Copies the text, not the image. Turn off **Notify after quick copy** to suppress the notice. |
| Check the text first | `ocr capture` | Opens the results so you can pick the full text, a paragraph, a line or a field. |
| Send text to another plugin | `ocr tr` | Passes the text to the [target plugin](#translation). Set up the target first. |

Canceling a capture, getting no text or encountering an OCR error won't overwrite your clipboard with empty text. Turn off **Start on mouse release** to adjust the selection before confirming. The default capture tool is Wox Screenshot. Windows users can also choose the built-in selector under **Capture and input → Capture tool**.

**Copied something else while waiting on Windows?** The plugin keeps the newer clipboard content. Use `ocr last` to recover the recognized text and copy it when you're ready.

### Skip Enter when typing a command

To run an OCR query immediately just this once, add a space and `--run` or `!` at the end, as in `ocr cb copy --run`. Silent Wox hotkeys still work with the short queries above.

With **Capture and input → Run complete commands as you type** enabled, type both a **source and an action**. For files, put quotes around the entire path, even if it contains no spaces:

| Waits for Enter or more input | Runs automatically |
| --- | --- |
| `ocr copy` or `ocr capture` | `ocr capture copy` |
| `ocr cb` | `ocr cb view` |
| `ocr file "C:\Docs\page.png"` | `ocr file "C:\Docs\page.png" tr` |

A preset name alone also waits. For example, after creating the `game` preset below, type `ocr game copy` to request a copy explicitly.

<a name="input" id="input"></a>

## Recognize images you already have

### Paste, drop or select several files

In Wox, enter `ocr` followed by one space and no filter. Press `Ctrl+V` (`Cmd+V` on macOS) or drag image files onto it. You can also select images in Explorer and run a Wox file selection query.

- **One image:** Preview it, then choose whether to view, copy or send the text. Choose **Open results** from the action menu to inspect individual lines. On Windows, **Capture and input → Automatically recognize a single pasted or dropped image** is off by default. It only runs the bundled helper (Windows OCR, Balanced or either PP-OCR model), never Tesseract, a bridge or a vision service.
- **Several images:** Pick an image or choose **Recognize all images**. The combined text follows input order. The plugin flags missing pages instead of automatically copying or sending incomplete text. Each page keeps its place, even if it takes several retries to read it.
- **Already have a preset?** Choose a [preset](#presets) from the image's action menu or from its result after recognition. It uses the current image instead of starting a new capture or reading the clipboard. The preset's engine, formatting and final action still apply. Check whether these will share the image with an external engine or send text to another plugin.

File selection queries accept PNG, JPEG/JFIF, BMP, GIF, WebP, TIFF, HEIC, HEIF and AVIF files. Your engine must also be able to read the image. PDFs aren't image files.

### Specify the source and action in a query

| Source | Example | Result |
| --- | --- | --- |
| Clipboard image (Windows only) | `ocr cb` or `ocr clipboard` | Shows the text by default. |
| Clipboard image (Windows only) | `ocr cb tr` or `ocr tr cb` | Sends the text to the target plugin. |
| Image file | `ocr file "C:\Docs\page 1.png" view` | Opens the results. Quote paths containing spaces. |
| Image file | `ocr file "C:\Docs\page 1.png" tr` | Sends only recognized text. |

Replace the sample path with your own. The actions are `view`, `copy` and `tr` (send). **An explicit action overrides the preset, and the preset overrides global settings.** The **Translation handoff → Send text when no action is specified** switch only affects clipboard commands, file commands and presets without an action. On its own, `ocr capture` explicitly asks to view the text, so this switch won't send it.

For example, drop three pages of a manual into Wox in order and choose **Recognize all images**. If the second page fails, retry it in the results before copying the full text.

<a name="results" id="results"></a>

## Find, filter and check results

**Already switched windows?** Enter `ocr last` to reopen the latest successful result, even if you copied or sent it directly. Try `ocr last 404` to filter that result. Under **Recent in this session**, pick an earlier result from the last five successes, including the current one. To find text across sessions, enable [recognition history](#privacy) beforehand.

**Just read several images?** Choose **Open results** on the item you want. You'll get that item's text even if another image finished later.

- **Copy just the part you need.** Select a paragraph, line or extracted item and press Enter. The plugin can pick out URLs, email addresses, paths, IP addresses, numbers, error codes, dates, times and colors. These are text suggestions. The plugin won't open links or run commands.
- **Read a long preview.** If Wox skips the middle, use **Next text page** and **Previous text page** in the action menu. Paging only changes the preview. Copy and send still use the entire selected item.
- **Check a character.** Open the source image from the action menu. If the image is available and the engine returned coordinates, you can locate the text on the image. When formatting changes the text, select **Original text** to compare or copy the engine output.

### Correct a character or try another engine

**Know the right spelling?** Select the full text, a field, paragraph or line and edit it from the action menu. If the engine mistook a letter `O` for a zero in an email address, edit just that address. For a batch, make corrections one page at a time.

**Unsure which reading is right?** If the image is still available, choose another engine from the action menu on the full text or the page. If the text changes, compare the two readings before accepting the new one. You can undo an edit or a change of version. These actions affect only the session copy, not saved history. Retrying doesn't repeat the original copy or send action.

**No text at all?** Use `ocr retry` if the whole attempt failed. For a missing page, retry that page in the batch. **Retry without filters** isn't offered if filters were already off. Check the notices on retry options: a vision service receives the image and a custom bridge can read it, even if you're only viewing results.

### Change formatting without running OCR again

Select **Full text** and pick a format in the action menu. To make it the default for future images, change **Text formatting** in the plugin settings.

| Mode | What it does |
| --- | --- |
| Checked fields · Keep layout (default) | Keeps line breaks and corrects punctuation and spacing in URLs, emails, IP addresses, dates, times, hex numbers and color values. |
| Original | Keeps the characters and whitespace reported by the engine. |
| Smart paragraphs | Joins soft wraps and removes stray spaces in Chinese and Japanese text. |
| Plain text | Keeps lines separate, normalizes whitespace within lines and reduces excess blank lines. |
| Single line | Joins lines for use in a search box or another single-line field. |
| Code (keep indentation) | Preserves indentation and line breaks the engine found. It can't restore missing spaces. |

Local PP-OCR also checks letter shapes, spacing and baselines to distinguish similar characters, recover spaces and identify superscript or subscript digits. It can reread small regions when needed. For Japanese, it compares alternative readings with nearby text and glyphs on the same image to check long vowels, small kana and voicing marks. Clear marks at the start of a line can help restore missing square bullets or reference symbols. Tiny or touching characters and busy backgrounds remain tricky. Check important identifiers against the image. The Code image preset and specialized recognition formats skip the default field corrections.

<a name="translation" id="translation"></a>

## Send text to a translator or another plugin

**Screenshot OCR doesn't translate text itself.** Skip this section if you only want to recognize and copy text.

1. The default target is `tr`. Install and enable [LuxTranslate](https://github.com/stmluyuer/Wox.Plugin.LuxTranslate) separately, then try `tr hello` in Wox. When Wox provides plugin status, Screenshot OCR checks that LuxTranslate is installed, enabled, ready and registered for `tr`.
2. For a different plugin, set **Translation handoff → Target query prefix** to its keyword and any arguments. Test the prefix manually so you know which plugin will receive the text. Leaving it blank selects `tr`. Don't use Screenshot OCR's own keywords.
3. Run `ocr tr` and select a region, or send selected text from the results menu. Screenshot OCR keeps the result in the current session before putting the prefix and text into a Wox query. It doesn't use the clipboard or pass the image to the target.

### How the two plugins work together

You can install and upgrade the plugins independently. With the default `tr` target, Screenshot OCR picks the query format for you.

| Situation | What Wox receives |
| --- | --- |
| LuxTranslate 1.1.x or internal builds 2.1–2.3 are ready and the keyword matches | For example, `tr /ocr His train leaves at seven.` Everything after `/ocr` is recognized text, so “His” isn't a history command. |
| The target prefix includes options such as `tr /once /bar` or `tr /panel` | With a compatible receiver, the options go before the text marker, as in `tr /once /bar /ocr His train leaves at seven.` You don't need to add `/ocr` yourself. |
| The built-in selector has reliable physical desktop coordinates | An immediate handoff can include the capture area: `tr /ocr:-640,120,480,160 His train leaves at seven.` The numbers are X, Y, width and height in pixels. A second monitor can have a negative origin. |
| The target is older or its version is unknown | A regular query: `tr His train leaves at seven.` If Wox reports the target is unavailable or the keyword doesn't match, the plugin stops and keeps the text in `ocr last`. |

Wox Screenshot, clipboard images, files and history don't supply a reliable current desktop selection. The plugin never guesses it from OCR line positions. It doesn't pass the screenshot or its path, repeat recognition or contact an online service to check compatibility.

### Add context to one translation

With both plugins on the 1.1 line, start a follow-up capture from a LuxTranslate result and select the text that explains the original. Only the translation that requested it gets the extra context, even if you've configured a different everyday target.

Mixed installations with internal 2.x builds may require manual handoff. Copy the recognized text, enter `tr /attach` in LuxTranslate and paste it there. Ordinary captures don't count as references.

If OCR fails, use `ocr retry`. Review the result and choose to send it back to LuxTranslate as context within 90 seconds of starting the follow-up. The retry itself doesn't send anything. Expired requests get no text. Start another follow-up from the translation if needed. Canceling sends nothing, and regular captures never count as follow-ups.

### Join wrapped lines or keep the original breaks

With **Checked fields** and the default `tr` target, the plugin joins lines within paragraphs when you send the full text, one image's text or a paragraph. For example, `open the` followed by `settings` on the next line can become `open the settings`. Chinese and Japanese text usually joins without an extra space. This doesn't change what you copy or see in `ocr last`.

- **Preview what will be sent:** If it differs from the displayed text, choose **Translation input · Paragraphs** to preview, copy or send it.
- **Keep the current line breaks:** Choose **Send as displayed to…** on the full text. To make this permanent, choose **Translation handoff → Layout before sending → Send as displayed**.
- **Join wraps for a custom keyword:** Choose **Send paragraphs · Include custom targets**. This still applies only to ordinary text in Checked fields mode. Individual lines, extracted items, original text, code, specialized formats and other text modes go out as selected.

The plugin evaluates each image separately. It uses line positions, spacing, punctuation and script, or just text clues if coordinates are unreliable. It tries to preserve lists, code, fields, paragraph breaks and dialogue, including Japanese lists marked with middle dots, speaker labels and quotes within a sentence. Reflow doesn't run OCR again or call a translation service.

For example, “The doors open” and “at seven.” may be two lines of one sentence. Use `ocr capture`, then compare the layouts in `ocr last`. For separate menu items, choose **Send as displayed to…** instead.

<a name="presets" id="presets"></a>

## Save a preset for a recurring task

Add a row under **Custom presets → Recognition presets**. Give it a name, command, input and action. **Enter just the command name, such as `game`, without `ocr`.** Expand **Recognition and handoff settings** to customize the engine, preprocessing, format, text formatting and selection confirmation. Unspecified options use global settings.

You can also set **Target query prefix** and **Layout before sending** for one preset. For Japanese dialogue, for example, use `tr /once /ja:zh` to translate into Chinese and choose **Send as displayed**. Other presets can still use the global target and layout. A blank preset prefix **inherits the global target**, which might not be `tr`. These options won't turn a view or copy action into a send action.

| Example query | Input → Action | Overrides |
| --- | --- | --- |
| `ocr code` | Capture → Copy recognized text | Windows OCR; Code preprocessing; Text; Code (keep indentation); Skip confirmation |
| `ocr game` | Capture → Pass to target plugin | Tesseract (offline); Game subtitles; Text; Smart paragraphs; Skip confirmation |
| `ocr doc` | Clipboard → Show results | OpenAI-compatible vision model; Document; Markdown; Original |

These are examples to create yourself. Configure the corresponding engines and target plugin first. **The `ocr doc` example sends the clipboard image to your vision model**, even though the action only shows the results. After saving a preset, bind its query to a hotkey. To copy subtitles just this once, use `ocr game copy`. For an image file preset, add the path after the preset name.

Start the command with a letter or number. Subsequent characters may also include `-` and `_`. Built-in commands and aliases are reserved. Names that differ only in case count as duplicates, and all rows with a duplicate command are disabled. Type `ocr` to see the row numbers of invalid or conflicting presets.

### Improve small, dark or noisy text

Set **Recognition and layout → Image preprocessing** globally or override it in a preset. Filters don't modify the original image.

- **Adaptive (default):** The bundled helper adjusts for small text, dark backgrounds and low contrast as needed. Tesseract uses General. Bridges and vision models receive the original image.
- **General, Game subtitles and Code:** General checks size and brightness before filtering. Game subtitles and Code can enlarge text, stretch contrast and invert dark backgrounds.
- **Document and Manga:** These also remove specks and convert the image to black and white. If thin strokes disappear, turn preprocessing **Off** and retry.

Manual filters and highlighted previews work with PNG/JPEG images up to **40 MiB and 12 megapixels**. Other images go directly to the engine.

<a name="engines" id="engines"></a>

## Choose and configure an OCR engine

Use **OCR engine** for your everyday choice and a preset or result action for exceptions. **Local failures and timeouts never switch to a cloud service automatically.** **Automatic** never selects a vision service or a custom bridge. It uses the local options below on Windows and defaults to Tesseract on macOS and Linux.

### Windows x64: system OCR and local models

Choose an install or repair action under **Recognition and layout → Local OCR models**. It starts immediately. Alternatively, enter `ocr models` in Wox, choose a version and press Enter to install it. Use the same menu to verify and repair an existing installation. The plugin downloads only the selected [detection and recognition models](https://github.com/RapidAI/RapidOCR/blob/main/python/rapidocr/default_models.yaml) from ModelScope on request and checks them against pinned SHA-256 checksums. No images or text are sent. The models run locally on your CPU without Python, a GPU or credentials.

| Model | Approx. download | Folder under the plugin data directory |
| --- | ---: | --- |
| PP-OCRv6 Small | 29.7 MiB | `ppocr-v6-small` |
| PP-OCRv5 Mobile | 20.5 MiB | `ppocr-v5-mobile` |

**Installing a model doesn't mean every query will use it.** Choose the behavior you want:

- **Automatic** prefers V6 Small when installed and language selection is automatic. Windows OCR takes over if V6 fails or returns no text. With only V5 installed, you get Balanced. If neither model is installed or you specify Windows OCR languages, the plugin uses Windows OCR directly.
- **Balanced** starts with Windows OCR. It calls a local model as needed for small text, mixed scripts, dense numbers or symbols. It prefers V6 and uses V5 if V6 isn't installed. If the model fails or misses too much text, the Windows result is retained.
- **Accuracy · PP-OCRv6 Small / PP-OCRv5 Mobile** pins the selected version without switching engines. Adaptive mode tries to locate lines on uniform backgrounds and runs the detector on busy backgrounds or uncertain layouts. Horizontal screen text works best. Vertical, rotated or handwritten text and complex layouts may lose content. Detector input is limited to 40 megapixels.
- **Windows OCR** uses Windows Runtime OCR alone. Choose it for speed or to avoid downloading models.

**System languages:** Under **Recognition and layout → Windows OCR languages**, leave the field blank or use `auto` to follow system preferences and try additional installed languages when needed. Alternatively, specify up to eight tags, such as `zh-CN,ja-JP,en-US`. With multiple explicit languages, the plugin runs them separately and chooses a reading per line based on overlapping boxes, character shapes and language fit. It doesn't concatenate duplicate results. Install missing OCR support in Windows language options or pick an installed language.

### Tesseract: offline OCR on all three platforms

Tesseract runs independently of Windows OCR. The executable and language data are separate downloads.

1. On Windows, follow the [installation guide](https://tesseract-ocr.github.io/tessdoc/Installation.html#windows) for Tesseract 5.x and your languages. On macOS, use [`brew install tesseract-lang`](https://formulae.brew.sh/formula/tesseract-lang). On Debian or Ubuntu, use `sudo apt install tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-jpn tesseract-ocr-eng`.
2. Run `tesseract --list-langs`. If Tesseract isn't on PATH, try `& 'C:\Program Files\Tesseract-OCR\tesseract.exe' --list-langs` in PowerShell. For missing languages, download the relevant files such as `chi_sim.traineddata`, `jpn.traineddata` or `eng.traineddata` from [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) into your installation's `tessdata` folder.
3. Under **External engines → Tesseract executable**, enter `tesseract` or the absolute executable path without quotes or arguments. **Tesseract languages** defaults to `chi_sim+jpn+eng`. If you only installed English, enter `eng`. Set **OCR engine** to **Tesseract (offline)**.

### Vision models and custom bridges

Add a row under **External engines → Vision models and bridges**, then choose the corresponding service under **OCR engine** or in a preset. Only the first row of each service type is used. Adding more rows of the same type won't rotate services.

**Vision model:** Choose **OpenAI-compatible vision model**. Enter a base URL for a service that accepts images (for example, `https://api.openai.com/v1`), a model ID and an API key. Only loopback addresses allow a blank key, and the service itself may still require one. Images go to the configured service via `chat/completions`. Check that you're comfortable sharing the image with that service.

For structured output, use **Recognition and layout → Recognition format** to select Markdown, Table, Formula (LaTeX), Handwriting or Complex layout. Results depend on model capabilities. Selecting a format doesn't switch engines. Non-vision engines still return ordinary text.

**Custom bridge 1 / 2 / 3:** Use one slot per program. Choose the same number in the service table and the engine selector or preset. Enter the path to a trusted executable without arguments. The program receives one absolute image path and writes UTF-8 text or JSON like the following to standard output. Coordinates are in pixels of the supplied image.

```json
{
  "text": "Hello",
  "lines": [
    { "text": "Hello", "box": { "x": 12, "y": 8, "width": 80, "height": 20 } }
  ]
}
```

If a selected bridge has no executable path, the plugin asks you to configure it. It won't substitute Windows OCR or another program.

<a name="privacy" id="privacy"></a>

## Save, find and delete recognition history

`ocr last` works only in the current plugin session, even with history off. To retrieve text after a restart, change **Recognition history** from **Off** (the default) to **Text only** or **Text and images**. Text-only records can't restore the image. Browse with `ocr history` or search with a query like `ocr history 404`.

- **Retention:** Under **History and privacy**, you can preset the entry limit (1–1,000, default 50) and retention in days (0–3,650, default 30). Automatic cleanup runs only when history is on. With zero days, the entry limit still applies.
- **Location:** Records are unencrypted local files in `ocr-history-v3` under the Wox plugin data directory. The `v3` suffix identifies the storage format, not the plugin version. Version 1.1.0 shares this directory with internal builds 2.7 and 2.8. Search, automatic cleanup and manual deletion apply only to that directory. The plugin doesn't import or delete older entries in `ocr-history-v1`.
- **Deletion:** Use `ocr history` to delete individual entries or clear all records. Turning history off only hides previous entries. You can still clear them. Switching to **Text only** doesn't remove previously stored images. Deletion affects only the plugin's saved copies, not your source files.

**For sensitive images**, explicitly choose a local engine and a view or copy action. Check for engine overrides in presets. A vision service receives the image, a bridge can read it, and a target plugin receives the text you send. The history switch doesn't control Wox's screenshot, clipboard or query history or anything the target plugin records.

<a name="faq" id="faq"></a>

## Troubleshooting

**Why does Enter do something different after an upgrade?**  
Pressing Enter on `ocr` runs your **Default action**, initially **Capture and view**. See the [upgrade checklist](#upgrade). For a dedicated translation hotkey, bind `ocr tr` directly.

**Why is Windows OCR still running after I installed V6?**  
Verify the model in `ocr models`, then check **OCR engine**, **Windows OCR languages** and your preset. Selecting Windows OCR, setting a specific system language or using Balanced can put system OCR first. Choose PP-OCRv6 Small explicitly to use only that model.

**OCR is slow, times out or leaves a helper running. Is that normal?**  
Try fewer Tesseract languages or increase **Recognition and layout → OCR timeout (ms)** from the default `15000` using a positive integer. The Windows helper warms up during selection and handles long text in parallel batches at the original resolution. It normally exits after about one idle minute, extended to three or five minutes after repeated use. If processing takes about 850 ms or more after capture, or delivery fails, Wox may log stage timings and status locally. Those timing entries don't include images, text or paths.

**Why did the translator miss text or fail to translate?**  
Opening a Wox query doesn't confirm successful translation. The target may limit input length. Older receivers may interpret a leading `history`, `his`, service alias or language code as a command in a regular query. Check the complete text in `ocr last`, then send smaller sections or copy it. If the target didn't open, try its keyword manually and check **Target query prefix**.

[Back to the start](#start) · [Back to the README](../README.en.md) · [Report an issue](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/issues)

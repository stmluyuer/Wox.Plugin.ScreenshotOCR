<h1 align="center"><img src="./images/app.svg" width="32" height="32" alt=""> Screenshot OCR</h1>

<p align="center"><strong>Select an area. Take just the text you need.</strong></p>

<p align="center">
  Read text from screenshots and images in <a href="https://www.woxlauncher.com/">Wox</a>. Copy a paragraph, pick out one email address, or send text to a translator.<br>
  Local OCR on Windows · No API key required · Translation optional
</p>

<p align="center">
  <strong><a href="#start">Get started</a></strong> ·
  <a href="https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases">Releases</a> ·
  <a href="./docs/guide.en.md">User guide</a> ·
  <a href="./CHANGELOG.en.md">What’s new</a> ·
  <a href="https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/issues/new/choose">Report an issue</a>
</p>

<p align="center"><a href="./README.md">简体中文</a> · <strong>English</strong></p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="./screenshots/v2/hero-en.webp">
    <img src="./screenshots/v2/capture-en.webp" width="840" alt="Selecting an observatory poster, reading the result and locating the extracted email address in the source image">
  </picture>
</p>

<p align="center">
  <sub>Need only the address? Select the email and press <kbd>Enter</kbd> to copy it.
  <a href="./screenshots/v2/poster-en.png">Try the poster</a> · <a href="./screenshots/v2/hero-en.webp">Still image</a></sub>
</p>

## Three shortcuts, three outcomes

Wox’s [built-in screenshot tool](https://www.woxlauncher.com/features/screenshot.html) is handy for annotations, pinning images and searching history. Use Screenshot OCR when you want the **text**: a field to paste into a form, a paragraph to quote, or a passage to translate.

| I want to… | Wox query | What happens on release |
| --- | --- | --- |
| Paste text into a document | `ocr copy` | The recognized text goes straight to the clipboard. |
| Check a line against the image | `ocr capture` | Browse the full text, paragraphs, lines or fields. Locate a selection when coordinates are available. |
| Read a game scene or article | `ocr tr` | Rejoin wrapped lines and send the text to a translation plugin. |

Assign each query a hotkey in Wox and enable **silent execution**. You can also type a command and press Enter. [Set up hotkeys](docs/guide.en.md#shortcuts)

**Translation is optional.** Capture, recognition, formatting and copying work on their own. The default `ocr tr` target requires [LuxTranslate](https://github.com/stmluyuer/Wox.Plugin.LuxTranslate), or you can [choose a different plugin](docs/guide.en.md#translation). The handoff sends text, not the source image.

## From one line to a full article

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Keep dialogue turns separate</strong>
      <p>Rejoin lines that belong to one sentence without flattening separate replies. Preview the text to be sent with <code>ocr last</code>.</p>
      <a href="./screenshots/v2/dialogue-en.webp"><img src="./screenshots/v2/dialogue-en.webp" alt="Japanese narration and dialogue in the translation input preview"></a>
    </td>
    <td width="50%" valign="top">
      <strong>Read a narrow column as paragraphs</strong>
      <p>Restore spaces between English words and keep paragraph breaks. Switch back to the original lines to check a quote.</p>
      <a href="./screenshots/v2/article-en.webp"><img src="./screenshots/v2/article-en.webp" alt="Reflowed paragraphs from an astronomy article"></a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Work through a batch</strong>
      <p>Type <code>ocr</code> followed by a space, then paste or drop images. Combine them in input order or choose one at a time.</p>
      <a href="./screenshots/v2/multi-en.webp"><img src="./screenshots/v2/multi-en.webp" alt="Three image files in Wox, with options to process all or one"></a>
    </td>
    <td width="50%" valign="top">
      <strong>Save your frequent actions</strong>
      <p>Six common settings stay in view. Create presets for subtitles, code or receipts, each with its own recognition and output options.</p>
      <a href="./screenshots/v2/settings-en.webp"><img src="./screenshots/v2/settings-en.webp" alt="Native Wox settings showing the active engine and common controls"></a>
    </td>
  </tr>
</table>

### Restore a sentence without joining the next paragraph

In the [sample article](screenshots/v2/article.png), a narrow column splits one sentence across two lines. The preview restores the space between “lights” and “of” and keeps the next paragraph separate.

| Lines in the image | Text for translation |
| --- | --- |
| On a moonless night, walk away from the lights<br>of town and give your eyes a little time to adjust. | On a moonless night, walk away from the lights of town and give your eyes a little time to adjust. |

Reopen the latest successful result in this session with `ocr last`. Remember only part of an address? Try `ocr last hello`. You can also send the original line breaks. [Text options](docs/guide.en.md#results) · [Try the Japanese scene](screenshots/v2/story.png)

<a name="start" id="start"></a>

## Get started

> Internal **1.0.2** snapshot. [Build this branch](docs/build.md). The [published plugin](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases) may differ.

**Upgrading?** Support starts at **1.0.0**. The plugin ID stays the same, but 0.1.x is no longer supported and its settings aren't imported. [Check your engine, hotkeys and presets](docs/guide.en.md#upgrade) before your first capture.

1. Install **Wox 2.5.1 or newer** and check that Wox can find Node.js in plugin runtime settings. Double-click the downloaded `.wox` file and confirm installation in Wox.
2. On **Windows x64**, start with a supported Windows OCR language. No separate .NET installation is needed. For the engine shown here, type `ocr models` and install **PP-OCRv6 Small**. On **macOS or Linux**, [configure Tesseract or another engine](docs/guide.en.md#engines) first.
3. Type `ocr capture` in Wox, press Enter and select the [example poster](screenshots/v2/poster-en.png). Choose a result and press <kbd>Enter</kbd> to copy it. Open Actions to locate it in the image. Cancelling or failing to read text won’t replace your clipboard with an empty string.

### Size and privacy

- **9.06 MiB download** for internal build 2.6.0 on Windows x64, 23.86 MiB unpacked, or 53.58 MiB with the optional V6 model. [Size, speed and output comparison](docs/performance.md#english)
- Windows OCR and the bundled local engine process images on your machine. External OCR and translation services have their own data handling policies. Persistent plugin history is off by default. Wox manages its own history separately. [Data and history](docs/guide.en.md#privacy)

[User guide](docs/guide.en.md) · [Troubleshooting](docs/guide.en.md#faq) · [Build from source](docs/build.md) · [MIT license](LICENSE)

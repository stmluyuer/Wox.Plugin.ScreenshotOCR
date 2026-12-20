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

<p align="center"><strong>1.1.0</strong> · Wox 2.5.2+ · <a href="./docs/guide.en.md#upgrade">Upgrading from an earlier version</a></p>

> **Try copying just the email address.** Type `ocr capture` in Wox, press Enter and draw a box around the line below. Select the extracted address and press <kbd>Enter</kbd> to copy it.
>
> **Night sky observation · 19:30 · sky@example.org**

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
      <strong>Find that email address again</strong>
      <p>Use <code>ocr last sky</code> to find the address you just read. Already took another screenshot? Use <code>ocr last</code> to revisit recent results in this session, even with history off.</p>
    </td>
    <td width="50%" valign="top">
      <strong>Fix a character before copying</strong>
      <p>Is that a zero or the letter O? Locate the line on the image when coordinates are available and edit it directly. Or try another engine and <a href="docs/guide.en.md#results">compare the two readings</a>.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Work through a batch</strong>
      <p>Type <code>ocr</code> followed by a space, then paste or drop images. Choose <strong>Recognize all images</strong> to combine them in order. Retry a missing page to put it back in place.</p>
    </td>
    <td width="50%" valign="top">
      <strong>Reuse a preset on a new image</strong>
      <p>Have a preset for capturing game subtitles? Apply it to a pasted screenshot without drawing another box. On Windows, <code>ocr cb view</code> also reads an image straight from the clipboard.</p>
    </td>
  </tr>
</table>

### Rejoin a sentence without merging the next paragraph

Try `ocr capture` on the left column. The default translation layout tries to restore the space at the line break and keep the next paragraph separate.

| Lines in the image | Text for translation |
| --- | --- |
| The last train leaves from<br>platform seven at midnight.<br><br>Keep your ticket. | The last train leaves from platform seven at midnight.<br><br>Keep your ticket. |

Use `ocr last` to compare the original with the translation preview. You can also send the original line breaks. [Text options](docs/guide.en.md#results) · [Create a preset](docs/guide.en.md#presets)

**What if a sentence starts with “His”?** With LuxTranslate 1.1.0, `ocr tr` marks where the text begins so “His ticket is still on the train.” stays intact. Upgrade either plugin independently. Older receivers still get a regular `tr` query. [Translation and follow-up captures](docs/guide.en.md#translation)

<a name="start" id="start"></a>

## Get started

> Check the version on the [Releases page](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases) or [build from source](docs/build.md).

**Upgrading from 0.1.x?** Earlier settings aren't imported and existing data isn't deleted. [Check your engine, shortcuts and presets](docs/guide.en.md#upgrade). If you've used an internal test build, see the same section before switching.

1. Install **Wox 2.5.2 or newer** and check that Wox can find Node.js in plugin runtime settings. Double-click `wox.plugin.screenshotocr.wox` and confirm installation in Wox.
2. On **Windows x64**, start with a supported Windows OCR language. No separate .NET installation is needed. To add **PP-OCRv6 Small**, type `ocr models`. On **macOS or Linux**, [configure Tesseract or another engine](docs/guide.en.md#engines) first.
3. Type `ocr capture` in Wox, press Enter and select some text on screen. Choose a result and press <kbd>Enter</kbd> to copy it. Cancelling or failing to read text won’t replace your clipboard with an empty string.

### Recognition and privacy

- Windows OCR and the local models process images on your machine. External OCR services may receive the image. Translation handoff sends the recognized text, not the image or its file path.
- Persistent history is off by default. `ocr last` works only in the current session. Wox manages its own records separately. [Data and history](docs/guide.en.md#privacy)

[User guide](docs/guide.en.md) · [Troubleshooting](docs/guide.en.md#faq) · [Build from source](docs/build.md) · [MIT license](LICENSE)

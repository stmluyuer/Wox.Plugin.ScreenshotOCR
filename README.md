<h1 align="center"><img src="./images/app.svg" width="32" height="32" alt=""> Screenshot OCR</h1>

<p align="center"><strong>屏幕上的文字，框选即用。</strong></p>

<p align="center">
  在 <a href="https://www.woxlauncher.com/zh/">Wox</a> 里识别截图和图片。复制全文，提取一个邮箱，或把整理好的段落交给翻译插件。<br>
  Windows 本地识别 · 无需 API Key · 翻译插件可选
</p>

<p align="center">
  <strong><a href="#start">快速开始</a></strong> ·
  <a href="https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases">已发布版本</a> ·
  <a href="./docs/guide.md">使用指南</a> ·
  <a href="./CHANGELOG.md">更新记录</a> ·
  <a href="https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/issues/new/choose">反馈问题</a>
</p>

<p align="center"><strong>简体中文</strong> · <a href="./README.en.md">English</a></p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="./screenshots/v2/hero-zh.webp">
    <img src="./screenshots/v2/capture-zh.webp" width="840" alt="在 Wox 框选天文台海报，查看识别结果，选中邮箱并高亮它在原图中的位置">
  </picture>
</p>

<p align="center">
  <sub>只想要报名邮箱？选中邮箱，按 <kbd>Enter</kbd> 就能复制。
  <a href="./screenshots/v2/poster-zh.png">试试这张海报</a> · <a href="./screenshots/v2/hero-zh.webp">查看静态图</a></sub>
</p>

## 三个快捷键，三种用法

Wox 的[内置截图](https://www.woxlauncher.com/zh/features/screenshot.html)方便标注、置顶和搜索历史。想把图里的字直接粘进文档、单独复制某个字段，或把断行整理成自然段时，用 Screenshot OCR。

| 你想做什么 | Wox 查询内容 | 松开鼠标后 |
| --- | --- | --- |
| 把文字粘到正在写的文档 | `ocr copy` | 文字进入剪贴板，回到文档粘贴即可 |
| 核对原图，只取一行 | `ocr capture` | 浏览全文、段落、单行和提取项，有坐标时可定位原图 |
| 读外语剧情或文章 | `ocr tr` | 先整理折行，再交给目标插件翻译 |

在 Wox **查询快捷键**中给常用命令分配按键，开启**静默执行**。也可以直接在 Wox 输入命令，按回车运行。[配置方法](docs/guide.md#shortcuts)

**识别和翻译可以分开用。** 取字、整理、复制都不依赖翻译插件。默认的 `ocr tr` 需要另装 [LuxTranslate](https://github.com/stmluyuer/Wox.Plugin.LuxTranslate)，也可以[改用其他接收插件](docs/guide.md#translation)。联动传递文字，不把原图交给翻译插件。

## 从一行文字到一整篇文章

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>让游戏对白各归其位</strong>
      <p>角色换人时保留分段，同一句里的折行接回去。用 <code>ocr last</code> 预览即将送去翻译的文字。</p>
      <a href="./screenshots/v2/dialogue-zh.webp"><img src="./screenshots/v2/dialogue-zh.webp" alt="日文剧情的译前排版，旁白和两句对白独立显示"></a>
    </td>
    <td width="50%" valign="top">
      <strong>把网页窄栏读成完整段落</strong>
      <p>英文单词之间补空格，段落之间留空行。需要核对原句时，切回按原行显示的全文。</p>
      <a href="./screenshots/v2/article-zh.webp"><img src="./screenshots/v2/article-zh.webp" alt="英文天文文章的段落重排预览"></a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>一次读完多张图</strong>
      <p>输入 <code>ocr</code> 加空格，粘贴或拖入图片。按顺序合并全部文字，也可以只选其中一张。</p>
      <a href="./screenshots/v2/multi-zh.webp"><img src="./screenshots/v2/multi-zh.webp" alt="在 Wox 中一次选择三张图片，提供识别全部以及逐张识别"></a>
    </td>
    <td width="50%" valign="top">
      <strong>给常用操作留一条捷径</strong>
      <p>六项常用设置直接可见。在「更多设置」里选择「自定义预设」，给游戏字幕、代码或票据分别设置处理方式。</p>
      <a href="./screenshots/v2/settings-zh.webp"><img src="./screenshots/v2/settings-zh.webp" alt="Screenshot OCR 的 Wox 原生设置页，显示当前引擎和常用操作"></a>
    </td>
  </tr>
</table>

### 接回一句旁白，分开两句对白

这句旁白在[日文剧情图](screenshots/v2/story.png)里分了两行。译前排版把它接成一句，后面的两句对白各自成段。

| 图片里的换行 | 译前排版 |
| --- | --- |
| 駅の時計が十一時を指したとき、<br>彼女は古い切符をポケットから取り出した。 | 駅の時計が十一時を指したとき、彼女は古い切符をポケットから取り出した。 |

用 `ocr last` 找回本次会话最近一次成功的结果。只记得邮箱的一部分？试试 `ocr last hello`。想保留换行，可以选择按当前排版发送。[文字处理](docs/guide.md#results) · [试试英文原图](screenshots/v2/article.png)

<a name="start" id="start"></a>

## 快速开始

> **1.0.2** 内部开发版本，可[从本分支打包](docs/build.md)。[已发布的版本](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases)可能不同。

**从旧版升级？** 本项目以 **1.0.0** 为维护基线，不再兼容 0.1.x。插件 ID 不变，不迁移旧设置。首次使用前请[核对引擎、快捷键和预设](docs/guide.md#upgrade)。

1. 使用 **Wox 2.5.1 或更高版本**，在「设置 → 插件 → 运行时设置」确认 Node.js 可用。双击下载的 `.wox` 安装包，在 Wox 中确认安装。
2. **Windows x64** 有对应系统 OCR 语言即可开始，无需单独安装 .NET。想用演示中的增强引擎，输入 `ocr models`，选择 **PP-OCRv6 Small** 下载。**macOS / Linux** 请先[配置 Tesseract 或其他引擎](docs/guide.md#engines)。
3. 在 Wox 输入 `ocr capture`，回车，框选[示例海报](screenshots/v2/poster-zh.png)。松开后选中一项按 <kbd>Enter</kbd> 复制，打开操作菜单还能定位原图。取消或识别失败不会用空文字覆盖剪贴板。

### 体积与隐私

- **内部实测版本 2.6.0 的 Windows x64 包为 9.06 MiB**，解压后 23.86 MiB；加上可选的 V6 模型共 53.58 MiB。[体积、速度与识别实测](docs/performance.md)
- Windows OCR 和本地增强模型在本机处理图片。使用外部引擎或翻译服务时，数据由你选择的服务处理。插件长期历史默认关闭，Wox 本身的记录独立管理。[数据与历史](docs/guide.md#privacy)

[完整指南](docs/guide.md) · [常见问题](docs/guide.md#faq) · [构建说明](docs/build.md) · [MIT 许可](LICENSE)

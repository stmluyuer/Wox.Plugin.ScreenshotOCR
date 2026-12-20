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

<p align="center"><strong>1.1.0</strong> · Wox 2.5.2+ · <a href="./docs/guide.md#upgrade">从旧版升级</a></p>

> **试试只取一个邮箱。** 在 Wox 输入 `ocr capture`，回车，框住下面这行。选中提取出的邮箱，按 <kbd>Enter</kbd> 就可以粘贴给别人。
>
> **夜间观测报名　19:30　sky@example.org**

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
      <strong>找回刚才的邮箱</strong>
      <p>输入 <code>ocr last sky</code> 筛出刚识别的报名邮箱。已经截了下一张？用 <code>ocr last</code> 回看本次会话前几次成功的结果，不用开历史。</p>
    </td>
    <td width="50%" valign="top">
      <strong>改对一个字符再复制</strong>
      <p>错误码里是数字 0 还是字母 O？有行框时可以定位原图，直接校对这一行。也可以换引擎重读，<a href="docs/guide.md#results">对比后选用一个版本</a>。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>一次读完多张图</strong>
      <p>输入 <code>ocr</code> 加空格，粘贴或拖入多张图片。选「识别全部图片」按顺序合并，漏掉的页可以单独重试，补回原位。</p>
    </td>
    <td width="50%" valign="top">
      <strong>用已有预设读新图</strong>
      <p>平时用预设框选游戏字幕？粘贴截图后就能套用同一预设，不用重新框选。Windows 也可以用 <code>ocr cb view</code> 直接读剪贴板图片。</p>
    </td>
  </tr>
</table>

### 接回一句旁白，分开两句对白

用 `ocr capture` 框选下面左栏的文字。默认的译前排版会尝试合并句内折行，保留独立对白。

| 图片里的换行 | 译前排版 |
| --- | --- |
| 夜行列車が駅に着くと、<br>彼女は窓を開けた。<br>「ここで降りるの？」<br>「次の駅だよ。」 | 夜行列車が駅に着くと、彼女は窓を開けた。<br><br>「ここで降りるの？」<br><br>「次の駅だよ。」 |

用 `ocr last` 回看原文，对照译前排版；需要时可以按原换行发送。[文字处理](docs/guide.md#results) · [设置常用预设](docs/guide.md#presets)

**原文以 His 开头也能照常发送。** 例如 `His ticket is still on the train.`。搭配 LuxTranslate 1.1.0 时，`ocr tr` 自动标出正文边界。两个插件可以独立升级，接收端不支持增强交接时仍走普通 `tr` 查询。[联动与补框](docs/guide.md#translation)

<a name="start" id="start"></a>

## 快速开始

> 下载时请核对[发布页](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/releases)上的版本，也可[从源码打包](docs/build.md)。

**从 0.1.x 升级？** 不会导入旧设置或删除旧数据。请[核对引擎、快捷键和预设](docs/guide.md#upgrade)。装过内部测试包的用户请先看同一节的切换说明。

1. 使用 **Wox 2.5.2 或更高版本**，在「设置 → 插件 → 运行时设置」确认 Node.js 可用。双击 `wox.plugin.screenshotocr.wox`，在 Wox 中确认安装。
2. **Windows x64** 有对应系统 OCR 语言即可开始，无需单独安装 .NET。输入 `ocr models` 可选装 **PP-OCRv6 Small**。**macOS / Linux** 请先[配置 Tesseract 或其他引擎](docs/guide.md#engines)。
3. 在 Wox 输入 `ocr capture`，回车，框选一段文字。选中一项按 <kbd>Enter</kbd> 复制。取消或识别失败不会用空文字覆盖剪贴板。

### 识别与隐私

- Windows OCR 和本地增强模型在本机处理图片。外部识别服务可能接收图片；翻译联动传递识别出的文字，不传截图或文件路径。
- 长期历史默认关闭。`ocr last` 只在本次会话有效，Wox 自身的记录独立管理。[数据与历史](docs/guide.md#privacy)

[完整指南](docs/guide.md) · [常见问题](docs/guide.md#faq) · [构建说明](docs/build.md) · [MIT 许可](LICENSE)

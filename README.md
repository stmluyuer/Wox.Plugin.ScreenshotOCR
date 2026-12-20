# <img src="images/app.svg" alt="" width="36" height="36"> Screenshot OCR 1.0

[中文](README.md) · [English](README.en.md) · [反馈问题](https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR/issues)

在 [Wox](https://github.com/Wox-launcher/Wox) 框选一段文字，直接复制、查看结果，或交给其他插件。识别后切走窗口，也能用 `ocr last` 找回原文。Windows 本地识别不需要 API Key，也不需要翻译插件。

## 安装与第一次取字

1. 使用 **Wox 2.5.1 或更新版本**。在「设置 → 插件 → 运行时设置」确认 Node.js 可用。双击本地包 `wox.plugin.screenshotocr-1.0.0.wox`，在 [Wox 本地安装器](https://github.com/Wox-launcher/Wox/blob/v2.5.1/www/docs/zh/guide/plugins/system/wpm.md) 中确认版本并安装。本文对应此包，不代表商店或 GitHub Release 已更新。
2. Windows 默认使用内置的 Windows OCR 助手。macOS / Linux 请先配置下文的 Tesseract、桥接程序或视觉模型。
3. 输入 `ocr` 或 `截图识别`。首次安装时，按回车即可框选；松开鼠标后查看文字，回车复制全文。想调整选区再确认，可在插件设置中关闭「松手后直接识别」。

**1.0 设置**：常用页只列默认操作、松手识别、复制提示、识别引擎、文字处理和识别历史。在「更多设置 → 设置分类」选择截图与输入、识别与排版、翻译联动、自定义预设、外部引擎或历史与隐私，改完可选「收起」。切换分类不会清空原值。预设的单独识别参数默认折叠；开启历史后才显示保留期限和条数。

**Windows x64**：随包的助手采用 .NET 10 Native AOT，含本地运行所需的 ONNX Runtime 和 VC++ 组件；不需要另装 .NET。未下载增强模型时可直接使用 Windows OCR（需要相应的系统 OCR 语言）。

### 绑定三条 Wox 查询快捷键

在 Wox 的「查询快捷键」中分别新建条目，自选按键，按下面填写**查询内容**。三条都开启**静默执行**，不加 `--run`。

| 查询内容      | 框选后                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `ocr tr`      | 直接把文字交给目标插件；默认目标 `tr` 需另装 [LuxTranslate](https://github.com/stmluyuer/Wox.Plugin.LuxTranslate) |
| `ocr copy`    | 直接复制文字，回原应用粘贴；可关闭「直接复制成功时提示」                                                          |
| `ocr capture` | 打开识别结果，按全文、段落、行或提取项选择                                                                        |

取消、未识别到文字或识别失败时，不会用空文字覆盖剪贴板。截图本身不作为复制结果。

## 图片输入与结果复用

| 输入                                 | 用法                                                                 |
| ------------------------------------ | -------------------------------------------------------------------- |
| `ocr cap`、`ocr translate`           | 分别是 `ocr capture`、`ocr tr` 的别名                                |
| `ocr cb`、`ocr clipboard`            | 读取剪贴板图片（仅 Windows）；`ocr cb tr`、`ocr tr cb` 识别并发送    |
| `ocr file "C:\Docs\page 1.png" view` | 识别并查看。文件命令可简写为 `f`，如 `ocr f "C:\Docs\page 1.png" tr` |
| `ocr last`、`ocr last 404`           | 打开本次插件会话最近的成功结果，或按关键词筛选                       |
| `ocr retry`                          | 识别失败且图片仍可用时，打开重试入口                                 |
| `ocr history`、`ocr history 404`     | 管理已保存的记录或按关键词查找                                       |

手动输入识别命令时，可以在末尾加**空格**和 `--run`、`--go` 或 `!` 免回车，如 `ocr cb copy --run`。也可开启「输入完整命令后自动执行」。如果打算继续输入路径或动作，建议关闭这项，改用末尾标记。

- **粘贴和拖入**：在 Wox 主窗口按 `Ctrl+V`（macOS 为 `Cmd+V`）或拖入图片文件，也可在资源管理器中选中图片，通过 Wox 的选中文件查询打开。单图可预览后识别；多图可逐张或全部识别。合并文本按输入顺序排列，单张失败可单独重试。自动识别粘贴或拖入的单图默认关闭，只适用于随包的本地助手（Windows OCR、均衡、PP-OCRv6 Small、PP-OCRv5 Mobile）。
- **选择和校对**：默认复制全文，也能只选一行、一段、网址、邮箱、路径、IP、数字、错误码、日期时间或颜色值。提取项不会自动执行。通过结果操作菜单可查看原图、切换排版、复制、发送或换引擎重识别。保留原图且引擎返回坐标时，可定位对应文字。
- **长文预览**：Wox 的长文本预览可能省略中间内容。新版用操作菜单中的「下一屏文字」「上一屏文字」完整翻阅。翻页只影响预览，复制和发送的仍是所选项的全部文字。批量有失败时先查看，不会把缺页的内容自动发出去；重试成功后原位补回这一页。
- **换排版不重跑识别**：默认「结构校对」保留排版，按格式修正网址、邮箱、IP、日期时间、十六进制、颜色值等的符号和空格。本地 PP-OCR 还会依据原图的间距和基线恢复空格及数字上下标，结合字形或有限的局部复读核对易混字符。日文校对利用同一次识别的候选、相邻文字和同图字形，区分长音、大小假名和浊音等；行首有清晰笔画时也可恢复漏掉的方块与注记符。复杂背景、过小或粘连的字形可能无法区分；重要编号请对照原图。原文与校对版不同时可对照复制。代码预处理、专业格式不自动校对。「保留原文」不改内容；「智能排版」处理中文多余空格与段内断行；「纯文本」整理行内空白；「单行」合并换行；「代码」保留引擎读出的缩进和换行，不能补回引擎丢失的缩进。

### 与 LuxTranslate 或其他插件联动

「目标查询前缀」默认 `tr`，也可填其他插件的触发词和参数。先在 Wox 手动试一次 `tr hello`。使用默认前缀时，若宿主提供插件信息，Screenshot OCR 会检查 LuxTranslate 的安装、启用状态和触发词。其他前缀请先确认会调用哪个插件。

**译前排版（2.4）**：默认「结构校对」下，`ocr tr` 和将全文或段落发送至 `tr` 时，会结合行框、行距、标点和书写系统合并段内折行。按图片分别处理，尽量保留列表、代码、对话、字段与真实段间空行。日文中点、编号和符号列表按项分行；句内引用尽量与前后文连读，独立对白和角色标签仍分开。英文单词之间补空格，中文、日文连续文字直接接合。原图没有可靠坐标时只依据文字。不会为排版二次识别或调用翻译接口。

- `ocr last` 仍按原行查看和复制。若发送文本不同，会多出「译前排版 · 自然段」，可预览、复制或发送；全文操作还可选「按当前换行发送到…」。
- 「译前排版」可改为「按当前排版发送」。自定义翻译触发词默认不重排，如需启用可选「按自然段发送」。已经指定原文、代码、纯文本、单行或智能排版的输出按所选模式发送；单独选择行、字段及原文时不再合并。

插件先保存识别结果，再通过 Wox 输入查询传递完整文字，不经剪贴板，也不把原图发给目标插件。翻译由 LuxTranslate 独立处理。Wox 或目标插件可能记录查询、解析参数或限制长度，发起查询不代表翻译成功。例如 LuxTranslate 0.1.8 可能把开头的 `history`、`his`、服务别名或语言代码当成指令。若对方未打开、原文较长或格式不对，输入 `ocr last` 核对、复制或重新发送。

## 自定义快捷操作

在「自定义预设 → 识别预设」新增一行。**命令列只填单词，不带 `ocr`**。可按下表填写，保存后把 `ocr game` 等绑定到 Wox 查询快捷键。

| 名称     | 命令   | 输入     | 引擎                | 预处理   | 识别格式 | 文字处理         | 完成动作       | 选区确认     |
| -------- | ------ | -------- | ------------------- | -------- | -------- | ---------------- | -------------- | ------------ |
| 游戏字幕 | `game` | 区域截图 | Tesseract 离线 OCR  | 游戏字幕 | 纯文字   | 智能排版         | 发送给目标插件 | 跳过         |
| 提取代码 | `code` | 区域截图 | Windows 本地 OCR    | 代码     | 纯文字   | 代码（保留缩进） | 复制识别文本   | 跳过         |
| 文档     | `doc`  | 剪贴板   | OpenAI 兼容视觉模型 | 文档     | Markdown | 保留原文         | 查看结果       | 跟随全局设置 |

先配置对应引擎。`ocr game copy` 会复制而非发送；`ocr doc` **会把剪贴板图片发送给所选模型**。文件预设须在命令后加路径。命令以字母、汉字或数字开头，可含 `-` 和 `_`；不可占用内置命令。重名不分大小写，同名行全部停用。

默认「自适应」：内置助手按需分析小字、对比度和暗底，避免反复编解码；Tesseract 使用通用策略，外部桥接和视觉服务保留原图。其他预设可独立选择，始终保留原图。通用模式按尺寸和明暗判断是否需要处理；游戏字幕、代码模式可放大、拉伸对比度或反转暗底；文档、漫画模式还会去噪和二值化。滤镜不一定提高准确率，细笔画消失时可关闭后重试。手动滤镜和高亮预览支持不超过 40 MiB、1200 万像素的 PNG/JPEG；其他图片直接交给引擎，能否识别取决于引擎。

## 选择识别引擎

**本地增强（Windows x64）**：输入 `ocr models`，选择 [RapidAI 的检测和识别模型](https://github.com/RapidAI/RapidOCR/blob/main/python/rapidocr/default_models.yaml) 后回车安装或校验。PP-OCRv6 Small（约 29.7 MiB）和 PP-OCRv5 Mobile（约 20.5 MiB）分开存放在插件数据目录的 `ppocr-v6-small` 和 `ppocr-v5-mobile`。只按需向 ModelScope 下载所选版本，并校验固定 SHA-256，不发送图片或原文。识别在本地 CPU 完成，不需要 Python、显卡或密钥。

- **沿用原设置或本地默认**：保留手选引擎、桥接命令及系统语言。系统语言自动、本地默认或旧桥接未配置命令时，首选已安装的 V6 Small；失败或空结果时才回退到 Windows OCR。只装了 V5 时沿用均衡；都未安装时用 Windows OCR。
- **均衡**：清晰文字优先走系统 OCR；小字、混排、密集数字和符号等按需用模型复读（V6 优先，未安装时用 V5）。模型失效或识别内容严重缺失时保留系统结果。
- **手选模型**：在设置、预设或结果操作中选择 PP-OCRv6 Small 或 PP-OCRv5 Mobile，固定该版本，不自动切换。自适应模式对纯色背景先尝试定位文字行，复杂背景或不确定时使用检测模型。横排屏幕文字最适合；竖排、旋转、大面积复杂排版或手写可能漏读。检测输入上限 4000 万像素。模型并不保证每张图都比系统 OCR 好。
- **速度优先**：选择「Windows 本地 OCR」。在结果操作菜单可用另一引擎对原图重识别；不会再次执行复制或翻译。

**截图性能（2.5）**：本地助手在框选时预热。单次使用后空闲约 1 分钟释放；连续识别时延长至 3 或 5 分钟。长文按原尺寸分批并行识别，复杂背景和难以分行的图片仍走完整检测。截图返回后的处理超过约 850 毫秒或交付失败时，插件可在 Wox 本地日志中记录分阶段耗时和状态，不在计时记录中写入图片、文字或路径。

**Windows 本地 OCR**：随包提供 Windows x64 助手，调用 Windows Runtime OCR。「Windows 识别语言」默认 `auto`，按系统语言选择可用识别器。也可填 `zh-CN,ja-JP,en-US`（最多 8 个语言标签）。自动模式可按需补充系统语言，显式多语言会分别识别并按重叠坐标、字符形态和语言匹配度逐行选择，不重复拼接。语言不可用时，先在 Windows 语言选项中安装对应 OCR 支持，或改用已安装的语言。Windows 另有内置选区窗口；其他平台通过 Wox 截图，不支持 `ocr cb` 时可直接粘贴或拖入文件。

**Tesseract 离线 OCR**：独立于 Windows OCR，安装包不含其程序和模型。

1. Windows 按 [Tesseract 安装指南](https://tesseract-ocr.github.io/tessdoc/Installation.html#windows) 安装 5.x 和所需语言。macOS 可用 [`brew install tesseract-lang`](https://formulae.brew.sh/formula/tesseract-lang)；Debian / Ubuntu 可用 `sudo apt install tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-jpn tesseract-ocr-eng`。
2. 运行 `tesseract --list-langs`。若程序未加入 PATH，PowerShell 示例：`& 'C:\Program Files\Tesseract-OCR\tesseract.exe' --list-langs`。缺少语言时可从 [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) 下载所需的 `chi_sim.traineddata`、`jpn.traineddata`、`eng.traineddata` 到该安装的 `tessdata` 目录。
3. 在「识别引擎」选择「Tesseract 离线 OCR」。「Tesseract 程序」填 `tesseract` 或可执行文件绝对路径（不加引号、参数）；「Tesseract 语言包」填 `chi_sim+jpn+eng`。只装了英文就填 `eng`。语言越多通常越慢，超时可调高「识别超时（毫秒）」，默认 `15000`。

**视觉模型与自定义桥接**：在同名设置表中新增服务，每种服务只使用第一行，再从「识别引擎」或预设明确选用。超时或本地失败不会自动转发到云端。

- **视觉模型**：填支持图片输入的 OpenAI 兼容 Base URL（如 `https://api.openai.com/v1`）、模型名和所需 API Key。插件通过 `chat/completions` 发送图片，请先确认服务方能处理该内容。Markdown、表格、LaTeX 公式、手写和复杂版面依赖模型能力，非模型引擎按普通文字识别。
- **桥接程序**：填可信可执行文件路径，不加参数。它接收一个图片绝对路径参数，标准输出应为 UTF-8 文字或 JSON，例如 `{"text":"Hello","lines":[{"text":"Hello","box":{"x":12,"y":8,"width":80,"height":20}}]}`。坐标为传入图片的像素。旧版截图工具、微信 / QQ 桥接未配路径时使用 Windows OCR，并非直接调用对应应用。

## 历史与升级

- 从 2.0 升级后，未保存过的图片处理和文字处理默认使用「自适应」和「结构校对」。需要逐字保真时选择「保留原文」或「代码」，引擎本身仍可能读错字符。

- `ocr last` 仅在当前插件会话中可用。长期历史默认关闭，可选仅保存文字或连同图片保存。默认最多 50 条、30 天，天数为 0 时只按条数清理。仅存文字的历史不能恢复原图。记录保存在 Wox 插件数据目录的 `ocr-history-v1`，宿主不提供该目录时用 `~/.wox-screenshot-ocr/ocr-history-v1`。这是本地文件，不是加密保险箱。
- 关闭历史会隐藏已有记录，切换到仅文字也不会删除旧图。要移除旧记录，请在 `ocr history` 单删或清空；关闭时仍可清空。操作仅影响插件保存的副本，不会删除用户原文件，也不控制 Wox 自己的截图、剪贴板和查询历史。
- 从 0.1.0 升级沿用插件 ID、旧命令及已经保存的默认动作、自动执行、截图与确认方式、识别服务及配置表、超时和目标前缀。未保存的旧默认值按新版处理：裸 `ocr` 首选截图查看，松手即识别，不自动外发。若之前依赖默认翻译，请显式改绑 `ocr tr`。
- **本次显式动作优先于预设，预设优先于全局设置。** 旧自动联动选项只影响未指定动作的剪贴板、文件与预设。`ocr capture`、`ocr copy`、追加的 `view` 或 `copy` 不会被改为外发。升级后可在「识别引擎」核对原设置；如需强制本地识别，请直接选择本地引擎。

<details>
<summary>旧版文件识别演示（Wox 2.4.7 / Screenshot OCR 0.1.0，2.0 界面已变化）</summary>

![旧版文件 OCR 操作](https://raw.githubusercontent.com/stmluyuer/Wox.Plugin.ScreenshotOCR/2da31550d6454adec0031886dcec40d5cd836665/screenshots/ocr-file-demo.gif)

可下载[样图](https://raw.githubusercontent.com/stmluyuer/Wox.Plugin.ScreenshotOCR/2da31550d6454adec0031886dcec40d5cd836665/screenshots/ocr-input.png)并将实际路径填入 `ocr file "C:\Temp\ocr-input.png" view`。

![旧版原图与结果对照](https://raw.githubusercontent.com/stmluyuer/Wox.Plugin.ScreenshotOCR/2da31550d6454adec0031886dcec40d5cd836665/screenshots/ocr-result-comparison.png)

</details>

## 从源码打包

在 Windows x64 使用 Node.js、pnpm、.NET 10 SDK 和 Visual Studio 2022 或更新版本的 C++ 桌面开发工具（含 Windows SDK 和 x64 VC++ Redist）。在本版本源码根目录执行 `pnpm install`、`pnpm test`、`pnpm run package`。打包包含格式化、构建和发布自包含 Windows x64 助手，输出 `dist/` 和 `wox.plugin.screenshotocr-1.0.0.wox`，不自动安装到 Wox。

本项目由作者在 OpenAI Codex 协助下开发和测试。需求、审阅、验证与发布决策由作者负责。 [MIT License](LICENSE)

仅用于编译对照时，可设置环境变量 OCR_PUBLISH_MODE=Managed 再打包；产物单独写入 tmp/managed-dist 和带 -managed 后缀的包，不替换 dist。默认 Aot。调试符号单独保存在 tools/WindowsOcr/bin/symbols。

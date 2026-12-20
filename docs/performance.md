# 2.6.0 对照记录 · Benchmark notes

[中文首页](../README.md) · [Home](../README.en.md) · [English notes](#english)

这次对照只回答一个问题：Windows 助手改成 Native AOT 后，体积、首次等待和识别输出有什么变化？基线是 **2.5.0 测试包**，不是 GitHub 上的 0.1.0。

| 本机实测 / Same machine | 2.5.0 | 2.6.0 |
| --- | ---: | ---: |
| 下载 / Download | 43.15 MiB | 9.06 MiB |
| 解压 / Unpacked | 109.78 MiB | 23.86 MiB |
| 解压 + V6 / With V6 | 139.50 MiB | 53.58 MiB |
| 解压 + 两个模型 / With V5 + V6 | 159.96 MiB | 74.03 MiB |
| 新建助手中位 / Cold median | 558.5 ms | 402.5 ms |
| 预热 800 ms 后的等待中位 / After an 800 ms selection | 309.5 ms | 205 ms |
| 连续识别中位 / Warm median | 312.5 ms | 313 ms |
| 连续识别 P95 / Warm P95 | 469 ms | 458 ms |
| 连续识别最长 / Warm max | 498 ms | 494 ms |
| 助手峰值工作集 / Helper peak working set | 327.8 MiB | 283.6 MiB |
| 助手峰值私有提交 / Helper peak private commit | 386.2 MiB | 374.4 MiB |

## 同图逐项对照 · Per-image results

下表前两列数字是单图连续识别中位数（ms）。后两列是与参考文本的编辑距离，**两个版本逐图相同**，分别列出结构校对前和校对后；不是两个版本的分数。

| 样本 / Sample | 2.5.0 | 2.6.0 | 原始 / Raw | 校对 / Checked |
| --- | ---: | ---: | ---: | ---: |
| 王都归来 / Return to the capital | 192 | 197.5 | 1 | 1 |
| 校园悬疑 / Mystery | 215.5 | 214 | 4 | 4 |
| 支线任务 / Side quest | 229 | 223 | 5 | 3 |
| 瞭望塔与密信 / Letter | 312.5 | 322 | 0 | 0 |
| 研究设施 / Log | 337 | 336 | 2 | 1 |
| 开放世界 / Interview | 281.5 | 277.5 | 3 | 2 |
| 显存与游戏 / Article | 468.5 | 457.5 | 5 | 5 |
| 攻略 / Guide | 341.5 | 344.5 | 10 | 3 |
| 攻略第二次框选 / Second crop¹ | 324.5 | 336 | 11 | 3 |

¹ 前七张为排版图，最后两张为同一份攻略的两次真实框选。第二次框选仅参与计时和逐图对照，不重复计分。

- **输出**：8 组计分文本共 3,916 个非空白字符，原始编辑距离 30，结构校对后 19。保留大小写、标点和全半角差异；排版另比对所有空白。必须续接的位置 72/72，未发现误合。9 张图的原文、行框、校对和送译文字在两版本间一致。样本不能代表任意语言、字形和背景的准确率。
- **方法**：同一台 Windows x64 电脑，PP-OCRv6 Small，交替两版出场顺序。每版 10 次新助手、10 次模拟框选预热、9 图 × 12 次连续识别。新建进程不清 Windows 文件缓存；持续识别复用模型会话，不复用文字。每次检查引擎及响应，无系统回退。未发生失败或超时。
- **边界**：隔离 Wox 截图和交接接口，实际运行插件与助手。通常从动作执行到完成计时，模拟预热项只计图像就绪到文字交接。排除下载、人工框选、窗口动画和网络翻译时间。仅统计助手内存，不计 Wox 或翻译插件。下载与解压分别按归档和解压文件字节数，模型按一份共享副本计算。
- **兼容性**：断网 Windows 沙箱没有安装 .NET，V5 和 V6 均可用。沙箱缺少系统 OCR 语言，两版都报告语言不可用；本机有语言、无增强模型的测试中，Windows OCR 交付的文字一致。不是对所有干净系统的兼容保证。

<a id="english"></a>
## English

The Windows x64 Native AOT build is smaller and starts faster than the **2.5.0 test build**. Warm performance is effectively unchanged; some images took a little longer. These numbers do not compare against 0.1.0.

- **Inputs:** Seven typeset images and two real crops of the same guide. Both crops count toward timing. Only the first counts toward the eight scored cases. The last two columns are the edit distances before and after structural corrections, identical for both versions.
- **Output:** 30 raw edits and 19 after correction across 3,916 non-whitespace characters, counting case, punctuation and width differences. All 72 required line joins were preserved, with no observed false joins. Raw text, bounding boxes, checked text and outgoing text including whitespace matched between versions on all nine images. This is a regression set, not an accuracy guarantee.
- **Method:** The same Windows machine ran PP-OCRv6 Small with alternating version order. Each version ran 10 fresh helpers, 10 simulated selections and 12 passes over nine images with a persistent helper. No OCR result reuse, fallback, timeouts or failures. Windows file caches were not cleared.
- **Scope:** Real plugin and helper with isolated Wox image input and handoff. Timing covers the action, except the prewarmed row which starts at image availability. No downloads, manual selection, window animation or network translation. Memory covers only the OCR helper. Model sizes count one shared copy.
- **Compatibility:** Both enhanced models ran in an offline Windows Sandbox without .NET. The guest had no Windows OCR languages, so both builds reported that limitation. On the host with OCR language support and no enhanced models, Windows OCR returned identical text.

The example poster in the README demonstrates the workflow. It was not part of this benchmark.

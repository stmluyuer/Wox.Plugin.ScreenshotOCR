using System.Diagnostics;
using Microsoft.ML.OnnxRuntime;
using System.Text;

// 与 WinRT 共用一个按需启动、限时驻留的进程，不要求用户安装 Python 或 GPU 组件。
sealed partial class PaddleReader
{
    static PaddleReader? current;
    readonly string directory;
    readonly InferenceSession recognition;
    InferenceSession? detection;
    readonly string[] alphabet;
    static InferenceSession Load(string directory, string name)
    {
        using var options = new SessionOptions
        {
            IntraOpNumThreads = Math.Clamp(Environment.ProcessorCount / 3, 1, name == "det" ? 6 : 4),
            InterOpNumThreads = 1,
            ExecutionMode = ExecutionMode.ORT_SEQUENTIAL,
            EnableCpuMemArena = true,
            EnableMemoryPattern = false,
            LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR,
        };
        // 允许短暂等待算子之间的工作，不在请求完成后持续占用桌面 CPU。
        options.AddSessionConfigEntry("session.intra_op.spin_duration_us", "300");
        // 大小核/游戏抢占时动态缩小剩余工作块，避免整批等待一个尾块。
        options.AddSessionConfigEntry("session.dynamic_block_base", "4");
        return new InferenceSession(ModelPack.Read(directory, name), options);
    }

    PaddleReader(string directory)
    {
        this.directory = directory;
        recognition = Load(directory, "rec");
        if (!recognition.ModelMetadata.CustomMetadataMap.TryGetValue("character", out var dictionary))
            throw new OcrFailure("model_missing");
        alphabet = ["", .. dictionary.TrimEnd('\n', '\r').Replace("\r", "").Split('\n'), " "];
        japaneseTokens = Enumerable.Range(1, alphabet.Length - 1).Where(i => Relevant(alphabet[i])).ToArray();
    }

    static readonly object Mutex = new();
    public static void Preload(string dir)
    {
        // 用户正在框选时提前读入模型，失败交由实际请求报告，不能输出无主的管道响应。
        _ = Task.Run(() => { try { Prepare(dir); } catch { } });
    }

    static PaddleReader Prepare(string? dir)
    {
        lock (Mutex)
        {
            if (string.IsNullOrEmpty(dir) || !Path.IsPathFullyQualified(dir)) throw new OcrFailure("model_missing");
            if (current?.directory != dir)
            {
                current?.recognition.Dispose();
                current?.detection?.Dispose();
                current = null;
                current = new PaddleReader(dir);
            }
            return current;
        }
    }

    public static async Task<Reading> ReadAsync(Request request)
    {
        if (string.IsNullOrEmpty(request.ModelDir)) throw new OcrFailure("model_missing");
        var engine = ModelPack.Engine(request.ModelDir);
        if (request.Engine != "balanced" && request.Engine != engine) throw new OcrFailure("model_missing");
        var clock = Stopwatch.StartNew();
        var reader = Prepare(request.ModelDir);
        long loaded = clock.ElapsedMilliseconds;
        var image = await PaddleImage.OpenAsync(request.ImagePath!, request.ImageMode == "adaptive");
        long decoded = clock.ElapsedMilliseconds;
        if (image.Uniform) return new Reading("", "", [], [], engine)
        {
            Timing = new(loaded, decoded - loaded, 0, 0, 0, 0, 0, "blank")
        };
        // 原图模式固定执行 det + rec；自适应模式才可直接按像素分行。
        bool refine = request.Refine && request.ImageMode != "code";
        var rows = !refine && image.BorderContrast ? null : image.TryRows();
        bool usedRows = rows != null;
        long scanned = clock.ElapsedMilliseconds, detectionMs = 0;
        string route = "rows";
        var output = rows == null ? [] : reader.Recognize(image, rows, refine);
        // 快路对置信度不足、丢行的大块文字不作猜测，转检测器重新定位。
        if (rows == null || rows.Count != output.Length || output.Any(r => r.Confidence < 0.76f))
        {
            route = rows == null ? "detect" : "retry";
            var before = clock.ElapsedMilliseconds;
            var boxes = reader.Detect(image);
            detectionMs = clock.ElapsedMilliseconds - before;
            if (boxes.Count == 0 && rows == null && image.Width >= image.Height * 1.5 && image.Height < 160)
                boxes.Add(image.Full);
            var detected = reader.Recognize(image, boxes, refine);
            if (output.Length == 0 || detected.Length > 0 && Quality(detected) > Quality(output))
            {
                output = detected;
                usedRows = false;
            }
        }
        else if (refine)
        {
            reader.CheckProjection(image, output);
        }
        long read = clock.ElapsedMilliseconds;
        var lines = output.Select(r => new Line(r.Text, r.Box)).ToArray();
        if (refine)
        {
            reader.Refine(image, output, lines);
            for (int i = 1; i < output.Length; i++)
                if (image.HasDivider(output[i - 1].Box, output[i].Box)) lines[i] = lines[i] with { BreakBefore = true };
        }
        return new Reading(string.Join('\n', lines.Select(l => l.Text)), "", lines, [], engine)
        {
            // 分行快路被检测器结果取代时，只有实际变换过采样值，关闭滤镜才有意义。
            FilterApplied = image.SamplingAdjusted || usedRows,
            Timing = new(loaded, decoded - loaded, scanned - decoded, detectionMs,
                read - scanned - detectionMs, clock.ElapsedMilliseconds - read, lines.Length, route)
        };
    }

    // 行投影没有检测框。只复核有明确歧义的短行，不因行平均置信度略高就整行替换。
    void CheckProjection(PaddleImage image, Result[] rows)
    {
        static bool Cjk(char c) => Han(c) || Kana(c);
        var samples = new KanaSamples(image, rows);
        var checks = new List<(int Row, string Expected, Bounds Box)>();
        for (int i = 0; i < rows.Length && checks.Count < 2; i++)
        {
            var r = rows[i];
            var b = r.Box;
            if (b.Height < 16 || b.Width > b.Height * 24 ||
                r.Marks.Any(m => (uint)m.At >= (uint)r.Text.Length || char.IsSurrogate(r.Text[m.At]))) continue;
            int d = Math.Max(1, b.Height / 16);
            // 使用主色排除页边后，按原图字形和模型备选提出候选，缩紧行框复核假名。
            if (image.BorderContrast && r.Marks.Any(m => m.Confidence < .7f && Kana(m.Alternative) &&
                Kana(r.Text[m.At]) && Hiragana(m.Alternative) == Hiragana(r.Text[m.At])))
            {
                var expected = CheckJapanese(image, rows, i, samples);
                if (expected != r.Text)
                {
                    checks.Add((i, expected, new Bounds(b.X + d, b.Y + d, b.Width - 2 * d, b.Height - 2 * d)));
                    continue;
                }
            }
            // 中日文之间的半角标点可能是裁框偏紧所致。只在低置信时放宽留白，不按语言统一全角化。
            if (b.X < d || b.Y < d || b.X + b.Width + d > image.Width || b.Y + b.Height + d > image.Height ||
                i > 0 && rows[i - 1].Box.Y + rows[i - 1].Box.Height > b.Y - d ||
                i + 1 < rows.Length && rows[i + 1].Box.Y < b.Y + b.Height + d) continue;
            for (int j = 1; j + 1 < r.Marks.Length; j++)
            {
                var mark = r.Marks[j];
                int at = mark.At;
                char c = r.Text[at];
                if (mark.Confidence >= .75f || c is < '!' or > '~' || char.IsAsciiLetterOrDigit(c) ||
                    !Cjk(Neighbor(r.Text, at - 1)) || !Cjk(Neighbor(r.Text, at + 1))) continue;
                // 相邻字中心过近时容不下全角符号，不扩大裁框去猜。
                if (r.Marks[j + 1].X - r.Marks[j - 1].X < b.Height * 1.25) continue;
                var expected = r.Text.ToCharArray();
                expected[at] = (char)(c + 0xFEE0);
                checks.Add((i, new string(expected), new Bounds(b.X - d, b.Y - d, b.Width + 2 * d, b.Height + 2 * d)));
                break;
            }
        }
        if (checks.Count == 0) return;
        Result?[] second;
        try { second = Decode(image, checks.Select(c => c.Box).ToList(), true); }
        catch (OnnxRuntimeException) { return; }
        catch (OcrFailure) { return; }
        for (int j = 0; j < checks.Count; j++)
        {
            var (i, expected, _) = checks[j];
            var first = rows[i];
            if (second[j] is not { } alt || alt.Text != expected || alt.Confidence <= first.Confidence) continue;
            if (first.Marks.Where(m => first.Text[m.At] != expected[m.At]).All(m =>
                Array.Find(alt.Marks, n => n.At == m.At).Confidence > (char.IsAscii(first.Text[m.At]) ? .90f : m.Confidence)))
                rows[i] = alt with { Box = first.Box };
        }
    }

    readonly record struct Mark(int At, float X, float Confidence, char Alternative);
    record Result(string Text, Bounds Box, float Confidence, Mark[] Marks);
    static double Quality(Result[] rows) => rows.Sum(row => row.Text.Length * Math.Pow(row.Confidence, 2));

    static IDisposableReadOnlyCollection<OrtValue> Infer(InferenceSession model, RunOptions opts, OrtValue input)
    {
        return model.Run(opts, model.InputNames, [input], model.OutputNames);
    }

    List<Bounds> Detect(PaddleImage image)
    {
        detection ??= Load(directory, "det");
        int longest = Math.Max(image.Width, image.Height);
        var ratio = Math.Min(1536.0 / longest, Math.Clamp(540.0 / Math.Min(image.Width, image.Height), 1.0, 2.0));
        int w = Math.Max(32, 32 * (int)Math.Round(image.Width * ratio / 32)), h = Math.Max(32, 32 * (int)Math.Round(image.Height * ratio / 32));
        float[] pixels = new float[3 * h * w];
        image.Fill(pixels, 0, image.Full, w, h, w);
        using var input = OrtValue.CreateTensorValueFromMemory(pixels, [1, 3, h, w]);
        using var opts = new RunOptions();
        using var values = Infer(detection, opts, input);
        var map = values[0].GetTensorDataAsSpan<float>();
        if (values[0].GetTensorTypeAndShape().Shape is not [1, 1, var height, var width] || height != h || width != w || map.Length != w * h)
            throw new OcrFailure("model_shape");
        return Components(map, w, h, image.Width, image.Height);
    }

    static List<Bounds> Components(ReadOnlySpan<float> map, int w, int h, int width, int height)
    {
        // DB 文本概率图中的连通区域是收缩的文字核，按面积和周长还原边界。
        var visited = new bool[map.Length];
        var stack = new int[map.Length];
        var boxes = new List<Bounds>();
        for (int i = 0; i < map.Length; i++)
        {
            if (visited[i] || map[i] < 0.30f) continue;
            int left = w, top = h, right = 0, bottom = 0, n = 0, size = 1;
            double total = 0;
            stack[0] = i; visited[i] = true;
            while (size > 0)
            {
                int j = stack[--size], x = j % w, y = j / w;
                n++; total += map[j];
                left = Math.Min(left, x); top = Math.Min(top, y); right = Math.Max(right, x + 1); bottom = Math.Max(bottom, y + 1);
                for (int yy = Math.Max(y - 1, 0); yy <= Math.Min(y + 1, h - 1); yy++)
                {
                    for (int xx = Math.Max(x - 1, 0); xx <= Math.Min(x + 1, w - 1); xx++)
                    {
                        int k = yy * w + xx;
                        if (!visited[k] && map[k] >= 0.30f)
                        {
                            visited[k] = true;
                            stack[size++] = k;
                        }
                    }
                }
            }
            int a = right - left, b = bottom - top;
            if (a < 3 || b < 3 || n < 12 || total / n < 0.5) continue;
            double pad = 0.78 * a * b / (a + b);
            int x0 = Math.Max(0, (int)((left - pad) * width / w)), y0 = Math.Max(0, (int)((top - pad) * height / h));
            int x1 = Math.Min(width, (int)Math.Ceiling((right + pad) * width / w)), y1 = Math.Min(height, (int)Math.Ceiling((bottom + pad) * height / h));
            if (x1 - x0 >= 3 && y1 - y0 >= 3) boxes.Add(new Bounds(x0, y0, x1 - x0, y1 - y0));
        }
        var sorted = new List<Bounds>();
        foreach (var b in boxes.OrderBy(b => b.Y + b.Height / 2))
        {
            int k = sorted.Count;
            while (k > 0 && sorted[k - 1].X > b.X && SameRow(sorted[k - 1], b)) k--;
            sorted.Insert(k, b);
        }
        return sorted;
    }

    static bool SameRow(Bounds a, Bounds b) =>
        Math.Abs((a.Y + a.Height / 2) - (b.Y + b.Height / 2)) < 0.45 * Math.Min(a.Height, b.Height);

    Result?[] Decode(PaddleImage image, List<Bounds> rows, bool refine = false)
    {
        if (rows.Count == 0) return [];
        const int h = 48;
        var output = new Result?[rows.Count];
        int Width(Bounds b) => Math.Clamp((int)Math.Ceiling((double)h * b.Width / b.Height), 8, 2048);
        // 按比例组小批，避免一条长行把整页的填充和输出矩阵都放大。
        var ordered = Enumerable.Range(0, rows.Count).OrderBy(i => Width(rows[i])).ToArray();
        var jobs = new List<(int Start, int Count, int Stride)>();
        for (int start = 0; start < ordered.Length;)
        {
            int batch = 1;
            while (batch < 6 && start + batch < ordered.Length && (batch + 1) * Width(rows[ordered[start + batch]]) <= 2048
                && Width(rows[ordered[start + batch]]) < Math.Max(320, Width(rows[ordered[start]]) * 1.65)) batch++;
            int stride = Math.Max(320, 32 * ((Width(rows[ordered[start + batch - 1]]) + 31) / 32));
            jobs.Add((start, batch, stride));
            start += batch;
        }

        void ReadBatch((int Start, int Count, int Stride) job)
        {
            var (start, batch, stride) = job;
            // 批次输入可达 1 MB，及时归还，避免一页文字反复分配大对象。
            int length = batch * 3 * h * stride;
            using var buffer = System.Buffers.MemoryPool<float>.Shared.Rent(length);
            var pixels = buffer.Memory[..length];
            for (int i = 0; i < batch; i++)
            {
                var b = rows[ordered[start + i]];
                image.Fill(pixels.Span, i * 3 * h * stride, b, Width(b), h, stride);
            }
            using var input = OrtValue.CreateTensorValueFromMemory<float>(
                OrtMemoryInfo.DefaultInstance, pixels, [batch, 3, h, stride]);
            using var opts = new RunOptions();
            using var values = Infer(recognition, opts, input);
            var probs = values[0].GetTensorDataAsSpan<float>();
            var dims = values[0].GetTensorTypeAndShape().Shape;
            if (dims.Length != 3 || dims[0] != batch || dims[2] != alphabet.Length) throw new OcrFailure("model_shape");
            int tokens = (int)dims[1];
            for (int i = 0; i < batch; i++)
            {
                int last = -1, m = 0;
                float confidence = 0;
                var text = new StringBuilder();
                var marks = new List<Mark>();
                var rect = rows[ordered[start + i]];
                float step = stride * rect.Width / ((float)tokens * Width(rect));
                for (int t = 0; t < tokens; t++)
                {
                    var table = probs.Slice((i * tokens + t) * alphabet.Length, alphabet.Length);
                    // CTC: 跳过空白类，同一连续字符只输出一次。
                    int token = 0;
                    float high = table[0];
                    // Softmax 概率超过一半的字符已经必然最大，常规清晰文字无需扫完整个字典。
                    if (high < 0.5f) for (int k = 1; k < table.Length; k++) if (table[k] > high)
                    {
                        token = k; high = table[k];
                        if (high > 0.5f) break;
                    }
                    if (token > 0 && token != last)
                    {
                        if (!string.IsNullOrWhiteSpace(alphabet[token]))
                            marks.Add(new Mark(text.Length, rect.X + (t + .5f) * step, high,
                                refine ? RunnerUp(table, token, high) : '\0'));
                        text.Append(alphabet[token]);
                        confidence += high; m++;
                    }
                    last = token;
                }
                string full = text.ToString();
                string word = full.Trim();
                if (m != 0 && confidence / m >= 0.50f && word.Length != 0)
                {
                    int pos = ordered[start + i];
                    int leading = full.Length - full.TrimStart().Length;
                    if (leading > 0)
                        for (int j = 0; j < marks.Count; j++) marks[j] = marks[j] with { At = marks[j].At - leading };
                    output[pos] = new Result(word, rows[pos], confidence / m, marks.ToArray());
                }
            }
        }
        // 大页只并行彼此独立的批次，复用同一个 CPU 模型；按原始下标回填。短行与低配机器仍串行。
        // 批大小、步长、填充与采样尺寸不变，禁止通过缩图、截行、量化换取耗时下降。
        int lanes = Environment.ProcessorCount switch { >= 16 => 3, >= 8 => 2, _ => 1 };
        if (lanes == 1 || jobs.Count < 2 ||
            GC.GetGCMemoryInfo().TotalAvailableMemoryBytes < 4L * 1024 * 1024 * 1024)
        {
            foreach (var job in jobs) ReadBatch(job);
        }
        else
        {
            try
            {
                Parallel.ForEach(jobs, new ParallelOptions { MaxDegreeOfParallelism = lanes }, ReadBatch);
            }
            catch (AggregateException e) when (e.Flatten().InnerExceptions.All(
                ex => ex is OnnxRuntimeException or OcrFailure))
            {
                // 部分运行时资源不足时回到原有串行路径，不发送未完成的结果。
                Array.Clear(output);
                foreach (var job in jobs) ReadBatch(job);
            }
        }
        return output;
    }

    Result[] Recognize(PaddleImage image, List<Bounds> rows, bool refine)
    {
        var output = Decode(image, rows, refine);
        // 同一行的左右片段按实际间隔连接，字符定位框取原图并集。
        var result = new List<Result>();
        foreach (var item in output.OfType<Result>())
        {
            if (result.Count != 0)
            {
                var prev = result[^1];
                var p = prev.Box;
                var b = item.Box;
                int gap = b.X - (p.X + p.Width);
                if (SameRow(p, b) && gap < Math.Max(p.Height, b.Height) * 2.6 && gap > -Math.Min(p.Width, b.Width) * 0.4)
                {
                    var box = new Bounds(p.X, Math.Min(p.Y, b.Y), b.X + b.Width - p.X, Math.Max(b.Y + b.Height, p.Y + p.Height) - Math.Min(b.Y, p.Y));
                    string head = prev.Text + (gap > 0 ? " " : "");
                    var next = item.Marks.Select(m => m with { At = head.Length + m.At });
                    result[^1] = new Result(head + item.Text, box, Math.Min(prev.Confidence, item.Confidence), [.. prev.Marks, .. next]);
                    continue;
                }
            }
            result.Add(item);
        }
        return result.ToArray();
    }
}

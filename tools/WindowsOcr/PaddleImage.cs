using Windows.Graphics.Imaging;

// 坐标始终是解码后原始像素，检测缩放和行归一化不修改或保存任何图片。
sealed partial class PaddleImage
{
    readonly byte[] pixels;
    readonly float[] scale;
    public readonly int Width, Height;
    public readonly bool Adaptive;
    public readonly bool SamplingAdjusted;
    public readonly bool Uniform;
    readonly int background;
    public bool BorderContrast => background != Luma(0);
    public Bounds Full => new(0, 0, Width, Height);
    public static async Task<PaddleImage> OpenAsync(string path, bool adaptive)
    {
        try
        {
            // 已经是插件持有的本地快照，直接读文件流，仍用同一 Windows 解码器和 BGRA 参数。
            using var file = File.OpenRead(path);
            using var stream = file.AsRandomAccessStream();
            var decoder = await BitmapDecoder.CreateAsync(stream);
            var w = (int)decoder.PixelWidth;
            var h = (int)decoder.PixelHeight;
            if (w < 1 || h < 1 || (long)w * h > 40_000_000) throw new OcrFailure("image_unreadable");
            var data = await decoder.GetPixelDataAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied,
                new BitmapTransform(), ExifOrientationMode.IgnoreExifOrientation, ColorManagementMode.DoNotColorManage);
            return new PaddleImage(data.DetachPixelData(), w, h, adaptive);
        }
        catch { throw new OcrFailure("image_unreadable"); }
    }

    PaddleImage(byte[] bytes, int width, int height, bool adaptive)
    {
        pixels = bytes;
        Width = width;
        Height = height;
        Adaptive = adaptive;
        // 透明图按可见笔色选反差底色。小字放大交给识别采样器，避免 PNG 重编码和重复缩放。
        var hist = new int[256];
        int step = Math.Max(1, width * height / 100000);
        int translucent = 0, light = 0, visible = 0;
        for (int i = 0; i < pixels.Length; i += 4 * step)
        {
            int alpha = pixels[i + 3];
            if (alpha < 16) translucent++;
            else
            {
                visible++;
                if (Luma(i) * 2 > alpha) light++;
            }
        }
        bool lightBackdrop = translucent == 0 || light * 2 <= visible;
        bool varied = false;
        for (int i = 0; i < pixels.Length; i += 4)
        {
            int white = 255 - pixels[i + 3];
            if (white > 0 && lightBackdrop)
            {
                for (int c = 0; c < 3; c++) pixels[i + c] = (byte)Math.Min(255, pixels[i + c] + white);
            }
            if (!varied) varied = pixels[i] != pixels[0] || pixels[i + 1] != pixels[1] || pixels[i + 2] != pixels[2];
        }
        // 纯色裁剪不能让无检测框的单行回退凭空生成文字。
        Uniform = !varied;
        int count = 0;
        for (var i = 0; i < pixels.Length; i += 4 * step) { hist[Luma(i)]++; count++; }
        int Percentile(int rank)
        {
            for (int v = 0; v <= 255; v++) if ((rank -= hist[v]) < 0) return v;
            return 255;
        }
        int low = Percentile(count / 300), high = Percentile(count - 1 - count / 300), median = Percentile(count / 2);
        // 框选常带浅色边缘或圆角，左上角未必位于正文底色。仅在直方图有明确主色时用主色。
        int corner = Luma(0);
        // 只处理浅色差边缘。一个明显不同的复杂背景不能仅凭主色绕开检测器。
        background = Math.Abs(corner - median) is > 8 and < 26 && hist[median] * 2 >= count &&
            high - low >= 90 ? median : corner;
        bool invert = adaptive && median < 105 && high - median > (median - low) * 1.5;
        bool stretch = adaptive && high - low is >= 22 and < 140;
        SamplingAdjusted = invert || stretch;
        scale = new float[256];
        for (int i = 0; i < 256; i++)
        {
            float v = stretch ? Math.Clamp((i - low) * 2f / (high - low) - 1f, -1f, 1f) : i / 127.5f - 1f;
            scale[i] = invert ? -v : v;
        }
    }

    int Luma(int at) => (pixels[at] * 29 + pixels[at + 1] * 150 + pixels[at + 2] * 77) >> 8;

    // 纯色背景、行间分隔清楚的普通屏幕文字可以直接定位，不必再跑一次全图神经网络。
    // 遇到渐变、边框、装饰、非文字块或多列，宁可回到文字检测器。
    public List<Bounds>? TryRows()
    {
        if (!Adaptive || Width < 18 || Height < 9 || Width * Height > 3_000_000) return null;
        var bg = background;
        int changed = 0;
        var ranges = new List<Bounds>();
        int x0 = Width, x1 = -1, y0 = -1, y1 = -1;
        for (int y = 0; y <= Height + 1; y++)
        {
            int foreground = 0;
            if (y < Height)
            {
                int a = y * Width * 4;
                for (int x = 0; x < Width; x++, a += 4)
                {
                    var distance = Math.Abs(Luma(a) - bg);
                    if (distance > 8) changed++;
                    if (distance < 26) continue;
                    x0 = Math.Min(x0, x); x1 = Math.Max(x1, x); foreground++;
                }
            }
            if (foreground > 0)
            {
                if (foreground > Width * 0.88) return null;
                if (y0 < 0) y0 = y;
                y1 = y;
            }
            else if (y0 >= 0 && y - y1 >= 2)
            {
                int h = y1 - y0 + 1, w = x1 - x0 + 1;
                if (h < 6 || h > 190 || w < h * 1.1 || w > h * 53 || ranges.Count >= 120) return null;
                int gap = 0;
                for (int x = x0; x <= x1; x++)
                {
                    bool active = false;
                    for (int row = y0; row <= y1; row++) if (Math.Abs(Luma((row * Width + x) * 4) - bg) >= 26) { active = true; break; }
                    gap = active ? 0 : gap + 1;
                    if (gap > h * 2.2) return null;
                }
                ranges.Add(new Bounds(x0, y0, w, h));
                x0 = Width; x1 = y0 = y1 = -1;
            }
        }
        if (changed > Width * Height * 0.38 || ranges.Count == 0) return null;
        // 贴边的半行可能是上一个窗口留下的文字，也可能是本段被截断的字，不能直接丢弃或猜读。
        if (BorderContrast && (ranges[0].Y == 0 || ranges[^1].Y + ranges[^1].Height == Height ||
            ranges.Any(line => line.X == 0 || line.X + line.Width == Width))) return null;
        for (int i = 0; i < ranges.Count; i++)
        {
            var b = ranges[i];
            int pad = Math.Max(2, (int)Math.Round(b.Height * 0.24));
            int top = Math.Max(0, b.Y - pad), bottom = Math.Min(Height, b.Y + b.Height + pad);
            if (i > 0) top = Math.Max(top, ranges[i - 1].Y + ranges[i - 1].Height);
            if (i + 1 < ranges.Count) bottom = Math.Min(bottom, (b.Y + b.Height + ranges[i + 1].Y) / 2);
            int left = Math.Max(0, b.X - pad);
            ranges[i] = new Bounds(left, top, Math.Min(Width, b.X + b.Width + pad) - left, bottom - top);
        }
        return ranges;
    }

    // BGR、NCHW，边缘取最近像素。直接写入批次内的有效宽度，其余保持零填充。
    public void Fill(Span<float> tensor, int offset, Bounds source, int w, int h, int stride)
    {
        int plane = h * stride;
        if (stride != w) tensor.Slice(offset, 3 * plane).Clear();
        double sx = source.Width / (double)w, sy = source.Height / (double)h;
        var left = new int[w];
        var right = new int[w];
        var frac = new float[w];
        for (int x = 0; x < w; x++)
        {
            var px = Math.Clamp((x + 0.5) * sx - 0.5, 0, source.Width - 1);
            left[x] = ((int)px + source.X) * 4;
            right[x] = Math.Min(left[x] + 4, (source.X + source.Width - 1) * 4);
            frac[x] = (float)(px - (int)px);
        }
        for (int y = 0; y < h; y++)
        {
            var py = Math.Clamp((y + 0.5) * sy - 0.5, 0, source.Height - 1);
            int p = ((int)py + source.Y) * Width * 4, q = Math.Min(p + Width * 4, (source.Y + source.Height - 1) * Width * 4);
            float dy = (float)(py - (int)py);
            for (int x = 0; x < w; x++)
            {
                int at = offset + y * stride + x;
                for (int c = 0; c < 3; c++, at += plane)
                {
                    int a = left[x] + c, b = right[x] + c;
                    float u = scale[pixels[p + a]], v = scale[pixels[q + a]];
                    u += frac[x] * (scale[pixels[p + b]] - u);
                    v += frac[x] * (scale[pixels[q + b]] - v);
                    tensor[at] = u + (v - u) * dy;
                }
            }
        }
    }
}

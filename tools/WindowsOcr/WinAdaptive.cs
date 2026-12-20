using System.Buffers;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

static class WinAdaptive
{
    // 在内存中检测每一行的水平笔画边缘，不先跑一遍 OCR，不做临时 PNG 编解码。
    // 无需变换时返回 null，调用者继续用原图。透明背景文字、暗底浅字分别处理。
    public static SoftwareBitmap? Prepare(SoftwareBitmap bitmap)
    {
        int width = bitmap.PixelWidth, height = bitmap.PixelHeight;
        int n = checked(width * height);
        if (width < 2 || height < 2) return null;
        var pixels = ArrayPool<byte>.Shared.Rent(checked(n * 4));
        try
        {
            bitmap.CopyToBuffer(pixels.AsBuffer(0, n * 4));
            Span<int> histogram = stackalloc int[256];
            histogram.Clear();
            var edges = new int[height];
            int step = Math.Max(1, width / 900);
            // 判断预乘 alpha 上的笔色。浅色透明字叠黑底再反转，避免白字与白底融为一体。
            int transparent = 0, bright = 0, opaque = 0;
            for (int i = 0; i < 4 * n; i += 4 * Math.Max(1, n / 4096))
            {
                if (pixels[i + 3] < 16) transparent++;
                else
                {
                    opaque++;
                    if (2 * Luma(pixels, i, false) > pixels[i + 3]) bright++;
                }
            }
            bool white = transparent == 0 || bright * 2 < opaque;
            for (int y = 0; y < height; y++)
            {
                int prev = -1;
                int start = y * width;
                for (int x = 0; x < width; x += step)
                {
                    int i = 4 * (start + x);
                    var value = Luma(pixels, i, white);
                    histogram[value]++;
                    if (prev >= 0 && Math.Abs(value - prev) >= 14) edges[y]++;
                    prev = value;
                }
            }

            int count = ((width + step - 1) / step) * height;
            int low = Percentile(histogram, count / 200);
            int high = Percentile(histogram, count - count / 200 - 1);
            int median = Percentile(histogram, count / 2);
            int range = high - low;
            bool dark = median < 110 && median - low <= Math.Max(12, range / 3);
            bool stretch = range is >= 16 and < 165;
            int letterHeight = TypicalHeight(edges);
            // 屏幕行距与字号不等。只放大小字，避免把清晰文本和整页大图放大到超限。
            double scale = letterHeight is >= 3 and < 20 ? Math.Min(3.5, 27.0 / letterHeight) : 1;
            scale = Math.Min(scale, Math.Max(1, Math.Sqrt(3_000_000.0 / n)));
            scale = Math.Min(scale, (double)OcrEngine.MaxImageDimension / Math.Max(width, height));
            if (!stretch && !dark && transparent == 0 && scale < 1.1) return null;

            Span<byte> lut = stackalloc byte[256];
            double gain = stretch ? Math.Min(4, 235.0 / range) : 1;
            for (int i = 0; i < 256; i++)
            {
                int v = stretch ? Math.Clamp((int)((i - (low + high) * 0.5) * gain + 128), 0, 255) : i;
                lut[i] = (byte)(dark ? 255 - v : v);
            }

            // BGRA 原地压成单通道；再做固定点双线性插值，避免小字号笔画锯齿。
            for (int i = 0; i < n; i++) pixels[i] = lut[Luma(pixels, i * 4, white)];
            int w = (int)Math.Round(width * scale), h = (int)Math.Round(height * scale);
            if (w == width && h == height) return GrayBitmap(pixels, w, h);
            var enlarged = ArrayPool<byte>.Shared.Rent(w * h);
            try
            {
                Resize(pixels, width, height, enlarged, w, h);
                return GrayBitmap(enlarged, w, h);
            }
            finally { ArrayPool<byte>.Shared.Return(enlarged, clearArray: true); }
        }
        finally { ArrayPool<byte>.Shared.Return(pixels, clearArray: true); }
    }

    private static int Luma(byte[] p, int i, bool white) =>
        Math.Min(255, ((p[i] * 29 + p[i + 1] * 150 + p[i + 2] * 77) >> 8) + (white ? 255 - p[i + 3] : 0));

    private static int Percentile(ReadOnlySpan<int> histogram, int target)
    {
        for (int i = 0; i < histogram.Length; i++)
            if ((target -= histogram[i]) < 0) return i;
        return 255;
    }

    private static int TypicalHeight(int[] edges)
    {
        // 连续有笔画的行形成一条文字带，容许汉字笔画间的空白。过滤边框和大块图案。
        var bands = new List<int>();
        int first = -1, last = -1;
        int minimum = Math.Clamp(edges.Max() / 12, 3, 10);
        for (int y = 0; y <= edges.Length; y++)
        {
            if (y < edges.Length && edges[y] >= minimum)
            {
                if (first < 0) first = y;
                last = y;
            }
            else if (first >= 0 && (y == edges.Length || y - last > 1))
            {
                int h = last - first + 1;
                if (h is >= 3 and <= 120) bands.Add(h);
                first = -1;
            }
        }
        if (bands.Count == 0) return 0;
        bands.Sort();
        return bands[bands.Count / 2];
    }

    private static SoftwareBitmap GrayBitmap(byte[] pixels, int w, int h) =>
        SoftwareBitmap.CreateCopyFromBuffer(pixels.AsBuffer(0, w * h),
            BitmapPixelFormat.Gray8, w, h, BitmapAlphaMode.Ignore);

    private static void Resize(byte[] src, int width, int height, byte[] dst, int w, int h)
    {
        static int At(int i, int input, int output) =>
            Math.Clamp((int)((i + 0.5) * input * 256 / output - 128), 0, (input - 1) * 256 - 1);
        var xs = new int[w];
        for (int x = 0; x < w; x++) xs[x] = At(x, width, w);
        for (int y = 0; y < h; y++)
        {
            int sy = At(y, height, h), fy = sy & 255, row = (sy >> 8) * width;
            for (int x = 0; x < w; x++)
            {
                int i = row + (xs[x] >> 8), fx = xs[x] & 255;
                int a = src[i] * (256 - fx) + src[i + 1] * fx;
                int b = src[i + width] * (256 - fx) + src[i + width + 1] * fx;
                dst[y * w + x] = (byte)((a * (256 - fy) + b * fy + 32768) >> 16);
            }
        }
    }
}

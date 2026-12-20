// 只保留原图坐标。文字颜色和背景从局部取样，不假定白底黑字或某个字号。
readonly record struct GlyphPrint(int Left, int Top, int Width, int Height, int Background);

sealed partial class PaddleImage
{
    int Contrast(int x, int y, int bg) => Math.Abs(Luma((y * Width + x) * 4) - bg);

    // 取框上下边的背景。只在背景稳定且笔画有足够反差时测字，装饰或渐变不强行分割。
    bool ContrastRange(Bounds box, out int bg, out int threshold)
    {
        int sum = 0, x1 = box.X + box.Width, y1 = box.Y + box.Height - 1;
        for (int x = box.X; x < x1; x++)
            sum += Luma((box.Y * Width + x) * 4) + Luma((y1 * Width + x) * 4);
        bg = sum / (box.Width * 2);
        int edge = 0, max = 0;
        for (int x = box.X; x < x1; x++)
        {
            edge += Contrast(x, box.Y, bg) + Contrast(x, y1, bg);
            for (int y = box.Y + 1; y < y1; y++) max = Math.Max(max, Contrast(x, y, bg));
        }
        threshold = Math.Max(16, max / 4);
        return max >= 50 && edge < max * box.Width * .15;
    }

    public GlyphPrint? MeasurePrint(Bounds line, float x, double advance)
    {
        if (advance is < 12 or > 88 || line.Height is < 12 or > 128) return null;
        int x0 = Math.Max(line.X, (int)Math.Floor(x - advance * .8));
        int x1 = Math.Min(line.X + line.Width, (int)Math.Ceiling(x + advance * .8));
        if (x1 - x0 < advance ||
            !ContrastRange(new Bounds(x0, line.Y, x1 - x0, line.Height), out int bg, out int threshold)) return null;

        // 从候选字中心向两侧找字间空列。粘连或中心偏出行框时不拿切掉的半个字作证据。
        int y1 = line.Y + line.Height;
        bool Active(int column)
        {
            for (int y = line.Y; y < y1; y++) if (Contrast(column, y, bg) >= threshold) return true;
            return false;
        }
        int a = (int)(x - advance * .29), b = (int)(x + advance * .29);
        if (a <= x0 || b >= x1 - 1) return null;
        while (a >= x0 && Active(a)) a--;
        while (b < x1 && Active(b)) b++;
        if (a < x0 || b >= x1) return null;
        int l = b, r = a, t = y1, bottom = line.Y;
        for (int col = a + 1; col < b; col++)
            for (int y = line.Y; y < y1; y++)
                if (Contrast(col, y, bg) >= threshold)
                {
                    l = Math.Min(l, col); r = Math.Max(r, col);
                    t = Math.Min(t, y); bottom = Math.Max(bottom, y);
                }
        if (r - l < 4 || bottom - t < 4 || r - l >= advance * 1.04 || Math.Abs((r + l) * .5 - x) > advance * .26)
            return null;
        return new GlyphPrint(l, t, r - l + 1, bottom - t + 1, bg);
    }

    public bool SamePrint(GlyphPrint a, GlyphPrint b)
    {
        if (a.Width != b.Width || a.Height != b.Height || a.Left == b.Left && a.Top == b.Top) return false;
        int difference = 0, total = 0;
        for (int y = 0; y < a.Height; y++)
            for (int x = 0; x < a.Width; x++)
            {
                int u = Contrast(a.Left + x, a.Top + y, a.Background);
                int v = Contrast(b.Left + x, b.Top + y, b.Background);
                // 一两个点就是浊音的区别，不能仅比较整字的平均误差。
                if (Math.Abs(u - v) > 32) return false;
                difference += Math.Abs(u - v); total += u + v;
            }
        return difference < total * .025;
    }

    // 检测器有时框进了符号，而识别器只输出了后面的正文。只检查首个字符之前的孤立笔画。
    public string? LeadingMarker(Bounds line, float first)
    {
        int h = line.Height;
        double offset = first - line.X;
        if (h is < 12 or > 112 || offset < .96 * h || offset > 2.8 * h) return null;
        int end = Math.Min(line.X + line.Width, (int)(first - h * .20));
        if (end - line.X < 6 ||
            !ContrastRange(new Bounds(line.X, line.Y, end - line.X, h), out int bg, out int threshold)) return null;
        bool Dark(int x, int y) => Contrast(x, y, bg) >= threshold;
        int l = end, r = -1, top = line.Y + h, bottom = -1, count = 0;
        for (int x = line.X; x < end; x++)
        {
            if (r >= 0 && x - r > Math.Max(2, h * .18)) break;
            for (int y = line.Y; y < line.Y + h; y++)
                if (Dark(x, y))
                {
                    count++; l = Math.Min(l, x); r = x;
                    top = Math.Min(top, y); bottom = Math.Max(bottom, y);
                }
        }
        int w = r - l + 1, size = bottom - top + 1;
        if (w < h * .29 || size < h * .29 || w > h * .87 || Math.Abs(w - size) > Math.Max(1, w * .15) ||
            top <= line.Y || bottom >= line.Y + h - 1 || first - r < h * .55 || end - r < h * .18) return null;
        if (count >= w * size * .94 && w >= 5) return "■ ";
        // 注记号需要两条对角线和四个独立的侧点；不能把 X、乘号或任意花纹当作注记。
        if (w < 11 || count > w * size * .52 || count < w * size * .17) return null;
        bool Near(double fx, double fy)
        {
            int x = l + (int)Math.Round((w - 1) * fx), y = top + (int)Math.Round((size - 1) * fy);
            int radius = Math.Max(1, w / 14);
            for (int yy = Math.Max(y - radius, top); yy <= Math.Min(y + radius, bottom); yy++)
                for (int xx = Math.Max(x - radius, l); xx <= Math.Min(x + radius, r); xx++)
                    if (Dark(xx, yy)) return true;
            return false;
        }
        if (!Near(.5, .08) || !Near(.5, .92) || !Near(.08, .5) || !Near(.92, .5)) return null;
        for (int i = 0; i <= 8; i++)
            if (!Near(i / 8d, i / 8d) || !Near(i / 8d, 1 - i / 8d)) return null;
        return "※ ";
    }
}

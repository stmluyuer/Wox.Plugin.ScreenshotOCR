// 用原图的投影校验 CTC 给出的近似位置，而不是把网络的时间步当成精确的字符边界。
readonly record struct Ink(int Left, int Top, int Right, int Bottom, bool CenterStroke, bool Hollow, char Stem)
{
    public int Width => Right - Left;
    public int Height => Bottom - Top;
}

sealed partial class PaddleImage
{
    // 检测两行之间的表格横线。仅采样文字交叠范围内的少数列，避免把渐变或单一笔画判为分隔。
    public bool HasDivider(Bounds a, Bounds b)
    {
        int y0 = Math.Max(2, a.Y + a.Height - 1), y1 = Math.Min(Height - 3, b.Y + 1);
        int x0 = Math.Max(a.X, b.X), x1 = Math.Min(a.X + a.Width, b.X + b.Width);
        if (x1 - x0 < 20 || y0 > y1 || y1 - y0 > Math.Max(a.Height, b.Height)) return false;
        for (int y = y0; y <= y1; y++)
        {
            int aligned = 0;
            for (int j = 1; j <= 16; j++)
            {
                int x = x0 + j * (x1 - x0) / 17, p = (y * Width + x) * 4;
                int c = Luma(p), up = Luma(p - 8 * Width) - c, down = Luma(p + 8 * Width) - c;
                if (up > 32 && down > 32 || up < -32 && down < -32) aligned++;
            }
            if (aligned >= 13) return true;
        }
        return false;
    }

    public Ink[]? Glyphs(Bounds b, int count)
    {
        if (b.Height is < 8 or > 200 || b.Width < 8 || b.Width > 5500 || count < 2) return null;
        int w = b.Width, h = b.Height;
        byte Gray(int x, int y) => (byte)Luma(((b.Y + y) * Width + b.X + x) * 4);
        // 行框可能有上下留白、描边或局部渐变。先估计背景，反差不足或背景太杂时不作推断。
        var background = new int[256];
        for (int x = 0; x < w; x++) { background[Gray(x, 0)]++; background[Gray(x, h - 1)]++; }
        int bg = 0, n = 0;
        while (bg < 255 && (n += background[bg]) < w) bg++;
        var delta = new byte[w * h];
        int high = 0;
        for (int x = 0; x < w; x++)
        {
            for (int y = 0; y < h; y++)
            {
                int d = Math.Abs(Gray(x, y) - bg);
                delta[x * h + y] = (byte)d;
                high = Math.Max(high, d);
            }
        }
        if (high < 30) return null;
        int noisy = 0;
        for (int i = 0; i < background.Length; i++)
            if (Math.Abs(i - bg) > high * .25) noisy += background[i];
        if (noisy > w * .25) return null;

        // 先保留细笔画，如果抗锯齿使两字粘连，才提高阈值。笔画不能一一对应时不猜字形。
        foreach (var cutoff in new[] { .32, .49, .62 })
        {
            int threshold = (int)(high * cutoff);
            var glyphs = new List<Ink>(count);
            int start = -1, top = h, bottom = -1;
            for (int x = 0; x <= w; x++)
            {
                bool ink = false;
                if (x < w)
                    for (int y = 0; y < h; y++)
                        if (delta[x * h + y] >= threshold)
                        {
                            top = Math.Min(top, y); bottom = Math.Max(bottom, y);
                            ink = true;
                        }
                if (ink)
                {
                    if (start < 0) start = x;
                    continue;
                }
                if (start < 0) continue;
                // 等宽字体可能用中心点或斜杠区分零和大写字母 O。上下两条边必须都是封闭轮廓。
                int gh = bottom - top + 1, gw = x - start;
                bool middle = false, hollow = false;
                char stem = '\0';
                if (gh >= 9 && gw >= 6)
                {
                    int cx = (start + x - 1) / 2;
                    bool Filled(int a, int y) => delta[a * h + y] >= threshold;
                    if ((Filled(cx, top) || Filled(cx, top + 1)) && (Filled(cx, bottom) || Filled(cx, bottom - 1)))
                    {
                        int clear = 0;
                        for (int y = top + gh / 3; y <= top + gh * 2 / 3; y++)
                        {
                            if ((Filled(start, y) || Filled(start + 1, y)) &&
                                (Filled(x - 1, y) || Filled(x - 2, y)) &&
                                (Filled(cx, y) || Filled(cx + 1, y))) { middle = true; break; }
                            if (!Filled(cx, y) && !Filled(cx + 1, y) && !Filled(cx - 1, y)) clear++;
                        }
                        hollow = !middle && clear >= gh / 3;
                    }
                    int CountRow(int y)
                    {
                        int total = 0;
                        for (int k = start; k < x; k++) if (Filled(k, y)) total++;
                        return total;
                    }
                    // 横杠、上伸部和斜旗需要彼此区分；无衬线字体只有一道竖线时不作猜测。
                    int cap = CountRow(top), second = CountRow(top + 1), foot = CountRow(bottom);
                    if (CountRow(top + gh / 2) <= gw * .45 && foot >= gw * .75)
                    {
                        if (cap >= gw * .8 && Filled(start + 1, top) && Filled(x - 2, top)) stem = 'I';
                        else if (cap >= gw * .43 && cap <= gw * .77 && Filled(start + 1, top) && !Filled(x - 2, top)) stem = 'l';
                        else if (cap <= gw * .43 && second >= cap + 1 && !Filled(x - 1, top + 1)) stem = '1';
                    }
                }
                glyphs.Add(new Ink(start + b.X, top + b.Y, x + b.X, bottom + 1 + b.Y, middle, hollow, stem));
                start = -1; top = h; bottom = -1;
            }
            if (glyphs.Count == count) return glyphs.ToArray();
            if (glyphs.Count > count) break;
        }
        return null;
    }
}

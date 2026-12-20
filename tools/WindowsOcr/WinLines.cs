using Windows.Media.Ocr;

static class WinLines
{
    private static bool Han(char c) => c is >= '\u3400' and <= '\u9fff';
    private static bool Kana(char c) => c is >= '\u3041' and <= '\u30fa' or >= '\uff66' and <= '\uff9f';
    private static string Root(string tag) => tag.Split('-')[0].ToLowerInvariant();

    // auto 先使用系统语言，只在疑似混排、符号乱码或未识别时补一个已安装模型。
    public static string? Alternate(string primary, List<Line> lines)
    {
        var lang = Root(primary);
        bool han = false, kana = false, latin = false, suspect = lines.Count == 0;
        foreach (var line in lines)
        {
            int letters = line.Text.Count(char.IsLetterOrDigit);
            // 常见信号：东亚文字占据整行，却只识别出稀疏的汉字、数字和杂符号。
            if (line.Box is Bounds box && line.Text.Any(Han))
                suspect |= box.Width > 1.55 * Math.Max(1, letters) * box.Height ||
                    line.Text.Count(c => char.IsSymbol(c) || char.IsDigit(c)) >= Math.Max(2, letters / 3);
            han |= line.Text.Any(Han);
            kana |= line.Text.Any(Kana);
            latin |= line.Text.Count(char.IsAsciiLetter) >= 3;
            suspect |= line.Text.Count(c => !char.IsWhiteSpace(c)) > 2 * letters || line.Text.Contains('\ufffd');
        }
        string? next = lang switch
        {
            "zh" when kana || suspect || (han && latin) => "ja",
            "ja" when (han && (!kana || latin)) || suspect => "zh",
            not ("zh" or "ja") when kana => "ja",
            not ("zh" or "ja") when han || suspect => "zh",
            _ => null,
        };
        if (next == null && (!latin || lang == "en")) return null;
        var others = OcrEngine.AvailableRecognizerLanguages.Select(l => l.LanguageTag)
            .Where(tag => Root(tag) != lang).ToArray();
        if (latin && !kana && lang != "en" && others.FirstOrDefault(t => Root(t) == "en") is string english) return english;
        return others.FirstOrDefault(tag => Root(tag) == next)
            ?? (suspect ? others.FirstOrDefault() : null);
    }

    // 多种模型对同一行可能有不同的切分；按互相重叠的框连通分组，
    // 一组只保留一种切分，不按字符串全局去重（原文中相同的行可能出现多次）。
    public static List<Line> Merge(List<Line> current, List<Line> incoming)
    {
        if (current.Count == 0) return incoming;
        if (incoming.Count == 0) return current;
        var oldMatches = new List<int>[current.Count];
        var newMatches = new List<int>[incoming.Count];
        for (int j = 0; j < incoming.Count; j++)
        {
            if (incoming[j].Box is not Bounds b) continue;
            for (int i = 0; i < current.Count; i++)
            {
                if (current[i].Box is not Bounds a || !Matches(a, b)) continue;
                (oldMatches[i] ??= new()).Add(j);
                (newMatches[j] ??= new()).Add(i);
            }
        }

        var result = new List<Line>();
        var seen = new HashSet<int>();
        for (int i = 0; i < current.Count; i++)
        {
            if (oldMatches[i] == null) { result.Add(current[i]); continue; }
            if (!seen.Add(i)) continue;
            var old = new List<int> { i };
            var alternative = new SortedSet<int>();
            for (int k = 0; k < old.Count; k++)
                foreach (int j in oldMatches[old[k]])
                    if (alternative.Add(j))
                        foreach (int linked in newMatches[j])
                            if (seen.Add(linked)) old.Add(linked);

            old.Sort();
            var a = old.Select(index => current[index]).ToArray();
            var b = alternative.Select(index => incoming[index]).ToArray();
            result.AddRange(Score(b) > Score(a) + 0.12 ? b : a);
        }
        for (int j = 0; j < incoming.Count; j++)
        {
            if (newMatches[j] != null || incoming[j].Box is not Bounds box) continue;
            int index = result.FindIndex(line => line.Box is Bounds other &&
                (other.Y > box.Y + box.Height / 2 ||
                 (Math.Abs(other.Y - box.Y) < Math.Min(other.Height, box.Height) / 2 && other.X > box.X)));
            result.Insert(index < 0 ? result.Count : index, incoming[j]);
        }
        return result;
    }

    private static bool Matches(Bounds a, Bounds b)
    {
        int overlapY = Math.Min(a.Y + a.Height, b.Y + b.Height) - Math.Max(a.Y, b.Y);
        int overlapX = Math.Min(a.X + a.Width, b.X + b.Width) - Math.Max(a.X, b.X);
        return overlapY >= 0.55 * Math.Min(a.Height, b.Height)
            && overlapX >= 0.4 * Math.Min(a.Width, b.Width);
    }

    private static double Score(Line[] lines)
    {
        // WinRT 不返回置信度。以脚本吻合度、有效字符比例和覆盖范围作局部决策，
        // 不用长度决定胜负；标点很多的代码也可因模型间一致而保留。
        double total = 0, width = 0;
        foreach (var line in lines)
        {
            int glyphs = 0, letters = 0, han = 0, kana = 0, latin = 0, invalid = 0;
            foreach (char c in line.Text)
            {
                if (char.IsWhiteSpace(c)) continue;
                glyphs++;
                if (char.IsLetterOrDigit(c)) letters++;
                if (Han(c)) han++;
                if (Kana(c)) kana++;
                if (char.IsAsciiLetter(c)) latin++;
                if (c == '\ufffd' || char.IsControl(c)) invalid++;
            }
            int weight = line.Box!.Width;
            var tag = Root(line.Language!);
            double score = (letters - 2.0 * invalid) / Math.Max(1, glyphs);
            if (kana > 0 && tag == "ja") score += kana >= 2 ? 0.58 : 0.16;
            if (han > 0 && kana == 0 && tag == "zh") score += 0.16;
            if (latin > 0 && han + kana == 0 && tag == "en") score += 0.28;
            if (latin >= 6 && han + kana == 0)
            {
                // 出现小写单字母孤岛通常表示拉丁词被切碎，优先选择完整词形。
                int fragments = line.Text.Split(' ', StringSplitOptions.RemoveEmptyEntries)
                    .Count(word => word.Length == 1 && char.IsAsciiLetterLower(word[0]) && word != "a");
                score -= Math.Min(0.5, fragments * 0.24);
            }
            total += score * weight;
            width += weight;
        }
        return total / width + 0.55 * Math.Log(width);
    }
}

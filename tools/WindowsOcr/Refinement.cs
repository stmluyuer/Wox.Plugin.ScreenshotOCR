using System.Text;

sealed partial class PaddleReader
{
    // 普通正文不重跑网络。只有疑似混淆的短词才取两个留白不同的局部视图，同批送入已热的 rec。
    // 位置、上标和空格是派生建议，永远不写回引擎原文。
    record Patch(int Row, int At, string Word, float Score, Bounds Tight, Bounds Loose);

    void Refine(PaddleImage image, Result[] rows, Line[] lines)
    {
        var candidates = new List<Patch>();
        var changes = new Dictionary<int, string>();
        var samples = new KanaSamples(image, rows);
        for (int i = 0; i < rows.Length; i++)
        {
            var r = rows[i];
            if (r.Marks.Length is < 2 or > 180 || r.Text.Length > 256 ||
                r.Marks.Any(m => m.At < 0 || m.At >= r.Text.Length || char.IsSurrogate(r.Text[m.At]))) continue;
            // 等长候选先校对，保留原始行与 CTC 下标，后续再复原间距和前导符号。
            var japanese = CheckJapanese(image, rows, i, samples);
            if (japanese != r.Text)
            {
                changes[i] = japanese;
                r = r with { Text = japanese };
            }
            bool script = r.Text.Any(char.IsAsciiDigit);
            bool symbols = r.Text.Count(IsMathOrGreek) >= 3;
            bool uncertain = r.Marks.Any(m => m.Confidence < .87f && Ambiguous(r.Text[m.At]));
            if (!script && !symbols && !uncertain && (!r.Text.Any(char.IsAsciiLetter) || (r.Text.Contains(' ') && !r.Text.Any(c => c > 127)))) continue;
            var ink = image.Glyphs(r.Box, r.Marks.Length);
            // 一一对应且位置可信，才允许做几何修正；汉字左右部件或英文字母粘连时通常不满足条件。
            if (ink != null && r.Marks.Where((m, j) => Math.Abs(m.X - (ink[j].Left + ink[j].Right) * .5) > r.Box.Height * .78).Any())
                ink = null;
            if (ink != null)
            {
                var corrected = FromInk(r, ink, symbols);
                if (corrected != r.Text) changes[i] = corrected;
            }
            if (uncertain && (!changes.TryGetValue(i, out var edited) || edited == r.Text)) FindPatches(image, r, i, ink, candidates);
        }

        if (candidates.Count > 0)
        {
            // 同一张图最多复核两个短词；限宽以免技术文档变成整页二次推理。
            var chosen = candidates.OrderBy(c => c.Score).Take(2).OrderBy(c => c.At).ToArray();
            try
            {
                var output = Decode(image, chosen.SelectMany(c => new[] { c.Tight, c.Loose }).ToList());
                for (int i = chosen.Length - 1; i >= 0; i--)
                {
                    var p = chosen[i];
                    var a = output[2 * i];
                    var b = output[2 * i + 1];
                    if (a == null || b == null || a.Text == p.Word || a.Text != b.Text ||
                        Math.Min(a.Confidence, b.Confidence) < Math.Max(.92f, p.Score + .09f) ||
                        !Equivalent(p.Word, a.Text)) continue;
                    // 两个视图都需要支持变化的字符，不能由其余容易识别的字母抬高词均值。
                    if (a.Text.Length == p.Word.Length && !Supported(p, rows[p.Row], a, b)) continue;
                    var line = changes.GetValueOrDefault(p.Row, rows[p.Row].Text);
                    changes[p.Row] = line.Remove(p.At, p.Word.Length).Insert(p.At, a.Text);
                }
            }
            catch (Microsoft.ML.OnnxRuntime.OnnxRuntimeException) { /* 可选局部识别失败，保留第一遍。 */ }
            catch (OcrFailure) { }
        }
        for (int i = 0; i < rows.Length; i++)
        {
            var row = rows[i];
            string text = changes.GetValueOrDefault(i, row.Text);
            if (row.Marks.Length >= 2 && row.Marks[0].At == 0 && char.IsLetterOrDigit(row.Text[0]) &&
                image.LeadingMarker(row.Box, row.Marks[0].X) is { } marker)
                text = marker + text;
            if (text != row.Text) lines[i] = lines[i] with { Refined = text };
        }
    }

    static bool Ambiguous(char c) => "0Oo1Il|5Ss8B2Zz6G9qmwrnv".Contains(c);
    static bool IsMathOrGreek(char c) => c is >= '\u0370' and <= '\u03ff' or >= '\u2190' and <= '\u22ff' or >= '\u25a0' and <= '\u26ff' or '±' or '×' or '÷' || char.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.MathSymbol;
    static bool Supported(Patch patch, Result initial, Result a, Result b)
    {
        for (int j = 0; j < patch.Word.Length; j++)
        {
            if (patch.Word[j] == a.Text[j]) continue;
            var first = Array.Find(initial.Marks, m => m.At == patch.At + j);
            float support = Math.Min(Array.Find(a.Marks, m => m.At == j).Confidence, Array.Find(b.Marks, m => m.At == j).Confidence);
            if (first.Confidence >= .87f || support < Math.Max(.85f, first.Confidence + .10f)) return false;
        }
        return true;
    }

    static bool Equivalent(string source, string proposed)
    {
        // 只接受视觉近似的替换，其他字符（包括数字内容）必须完全一致。
        if (source.Length == proposed.Length)
        {
            int count = 0;
            for (int i = 0; i < source.Length; i++)
            {
                if (source[i] == proposed[i]) continue;
                if (++count > 2 || !new[] { "0Oo", "1Il", "5Ss", "8B", "2Zz", "6G", "9q" }
                    .Any(group => group.Contains(source[i]) && group.Contains(proposed[i]))) return false;
            }
            return count > 0;
        }
        return source.Replace("rn", "m").Replace("vv", "w") == proposed.Replace("rn", "m").Replace("vv", "w");
    }

    static void FindPatches(PaddleImage image, Result r, int row, Ink[]? ink, List<Patch> candidates)
    {
        for (int start = 0; start < r.Text.Length;)
        {
            if (!char.IsAsciiLetterOrDigit(r.Text[start])) { start++; continue; }
            int at = start;
            bool mixed = false, letter = false;
            while (start < r.Text.Length && char.IsAsciiLetterOrDigit(r.Text[start]))
            {
                mixed |= char.IsAsciiDigit(r.Text[start]);
                letter |= char.IsAsciiLetter(r.Text[start++]);
            }
            if (!letter || start - at is < 3 or > 16) continue;
            int lo = Array.FindIndex(r.Marks, m => m.At == at), hi = lo + start - at - 1;
            if (lo < 0 || hi >= r.Marks.Length || r.Marks[hi].At != start - 1) continue;
            float score = 1;
            for (int j = lo; j <= hi; j++)
            {
                var m = r.Marks[j];
                if (Ambiguous(r.Text[m.At])) score = Math.Min(score, m.Confidence);
            }
            if (score >= (mixed ? .87f : .63f)) continue;

            var b = r.Box;
            int x0 = ink != null ? ink[lo].Left : lo == 0 ? b.X : (int)((r.Marks[lo - 1].X + r.Marks[lo].X) * .5f);
            int x1 = ink != null ? ink[hi].Right : hi == r.Marks.Length - 1 ? b.X + b.Width : (int)((r.Marks[hi].X + r.Marks[hi + 1].X) * .5f);
            int top = b.Y, bottom = b.Y + b.Height;
            if (ink != null)
            {
                top = ink[lo].Top; bottom = ink[lo].Bottom;
                for (int j = lo + 1; j <= hi; j++) { top = Math.Min(top, ink[j].Top); bottom = Math.Max(bottom, ink[j].Bottom); }
            }
            int height = bottom - top;
            if (height < 7 || x1 - x0 < height || x1 - x0 > height * 11) continue;
            Bounds Crop(int pad)
            {
                int x = Math.Max(0, x0 - pad), y = Math.Max(0, top - pad);
                return new Bounds(x, y, Math.Min(image.Width, x1 + pad) - x, Math.Min(image.Height, bottom + pad) - y);
            }
            candidates.Add(new Patch(row, at, r.Text[at..start], score, Crop(Math.Max(1, height / 9)), Crop(Math.Max(2, height / 4))));
        }
    }

    static string FromInk(Result row, Ink[] ink, bool symbols)
    {
        var chars = row.Text.ToCharArray();
        var marks = row.Marks;
        char At(int index) => row.Text[marks[index].At];
        int Gap(int index) => ink[index].Left - ink[index - 1].Right;
        int[] normal = Enumerable.Range(0, ink.Length).Where(i => char.IsAsciiLetterOrDigit(At(i))).ToArray();
        int[] heights = ink.Select(g => g.Height).Order().ToArray();
        int height = heights[heights.Length * 2 / 3];
        if (height < 6 || (!symbols && height < 9)) return row.Text;
        var gaps = Enumerable.Range(1, ink.Length - 1).Select(Gap).Order().ToArray();
        int gap = gaps[gaps.Length / 4];
        var space = new int[chars.Length];
        // 只有等宽网格的绝大多数字心都落在同一节距上，才把列间距还原为多个空格。
        var steps = Enumerable.Range(1, ink.Length - 1).Select(i =>
            (ink[i].Left + ink[i].Right - ink[i - 1].Left - ink[i - 1].Right) * .5).ToArray();
        var sorted = steps.Order().ToArray();
        double pitch = sorted[sorted.Length / 2];
        bool grid = steps.Length >= 6 && pitch >= height * .54 && pitch <= height * 1.10 &&
            steps.Count(x => Math.Abs(x - pitch) <= 1.35) >= steps.Length * .68;
        // 成排符号不要求存在英文单词。多数空隙都接近半个字高时，通常是逐字分隔的字符表。
        bool loose = symbols && gaps.Count(x => x >= height * .43) >= gaps.Length * .65;
        for (int i = 1; i < ink.Length; i++)
        {
            int at = marks[i].At;
            int distance = at - marks[i - 1].At;
            if (grid && Gap(i) > pitch * 1.60 && steps[i - 1] < pitch * 9)
            {
                int cells = (int)Math.Round(steps[i - 1] / pitch);
                if (cells > distance && Math.Abs(steps[i - 1] - cells * pitch) < pitch * .23)
                    space[at] = cells - distance;
            }
            if (distance != 1 || space[at] != 0) continue;
            if (loose && Gap(i) >= height * .38) space[at] = 1;
            else if (Gap(i) >= Math.Max(height * .55, gap + height * .36) &&
                marks[i].X - marks[i - 1].X >= height * .79 &&
                (!char.IsAsciiDigit(At(i - 1)) || !char.IsAsciiDigit(At(i))) &&
                (char.IsLetterOrDigit(At(i - 1)) && char.IsLetterOrDigit(At(i)) ||
                 IsMathOrGreek(At(i - 1)) && IsMathOrGreek(At(i)) || "₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹".Contains(At(i - 1)) && char.IsLetter(At(i))))
                space[at] = 1;
        }

        // 以同一行的正常字高和基线作参照，矮而明显抬高或下沉的相邻数字才是上下标。
        if (normal.Length >= 2 && height >= 9)
        {
            var peers = normal.Where(i => ink[i].Height >= height * .84).ToArray();
            if (peers.Length > 0)
            {
                int baseline = peers.Select(i => ink[i].Bottom).Order().ElementAt(peers.Length / 2);
                for (int i = 1; i < ink.Length; i++)
                {
                    char c = At(i);
                    var g = ink[i];
                    if (!char.IsAsciiDigit(c) || !char.IsLetterOrDigit(At(i - 1)) && !")]}".Contains(At(i - 1)) ||
                        space[marks[i].At] != 0 || Gap(i) > height * .37 || g.Height < height * .40 || g.Height > height * .82 ||
                        Math.Abs(ink[i - 1].Bottom - baseline) > height * .30 && !("⁰¹²³⁴⁵⁶⁷⁸⁹₀₁₂₃₄₅₆₇₈₉".Contains(chars[marks[i - 1].At]) &&
                            Math.Abs(ink[i - 1].Bottom - g.Bottom) <= height * .10)) continue;
                    if (baseline - g.Bottom >= height * .33 && g.Top <= baseline - height + height * .13)
                        chars[marks[i].At] = "⁰¹²³⁴⁵⁶⁷⁸⁹"[c - '0'];
                    else if (g.Bottom - baseline >= height * .14 && g.Top >= baseline - height * .62)
                        chars[marks[i].At] = "₀₁₂₃₄₅₆₇₈₉"[c - '0'];
                }
            }
        }
        // 同行且同字号，只有已经看到有中划/点的零和空心的 O 两种轮廓，才纠正混淆。
        var round = normal.Where(i => At(i) is '0' or 'O' && ink[i].Height >= 9 && ink[i].Width >= 6).ToArray();
        if (round.Length >= 2 && round.Any(i => ink[i].CenterStroke && At(i) == '0') && round.Any(i => ink[i].Hollow))
        {
            var sample = round.First(i => ink[i].CenterStroke && At(i) == '0');
            foreach (int i in round)
            {
                if (Math.Abs(ink[i].Height - ink[sample].Height) > 1 || Math.Abs(ink[i].Width - ink[sample].Width) > 2) continue;
                int p = marks[i].At;
                if (ink[i].CenterStroke) chars[p] = '0';
                else if (ink[i].Hollow && (i > 0 && At(i - 1) is '0' or 'O' || i + 1 < ink.Length && At(i + 1) is '0' or 'O') &&
                    (row.Text.Any(char.IsAsciiLetter) || round.Count(j => ink[j].Hollow) >= 2)) chars[p] = 'O';
            }
        }

        if (grid && height >= 10)
        {
            var stems = normal.Where(i => At(i) is '1' or 'I' or 'l' && ink[i].Stem != '\0').ToArray();
            // 同一字体内至少有两类清楚不同的字形；只校对紧邻的易混字符，不把自然语言改成数字。
            if (stems.Length >= 2 && stems.Select(i => ink[i].Stem).Distinct().Count() >= 2)
            {
                int capHeight = normal.Where(i => (char.IsAsciiDigit(At(i)) || char.IsAsciiLetterUpper(At(i))) && ink[i].Height >= height * .80)
                    .Select(i => ink[i].Height).Order().DefaultIfEmpty(height).First();
                foreach (int i in stems)
                {
                    int at = marks[i].At;
                    if (!stems.Any(j => Math.Abs(at - marks[j].At) == 1)) continue;
                    if (ink[i].Stem == 'l' && ink[i].Height >= capHeight + 1) chars[at] = 'l';
                    if (ink[i].Stem == 'I' && ink[i].Height <= capHeight + 1) chars[at] = 'I';
                    if (ink[i].Stem == '1' && ink[i].Height <= capHeight + 1 && At(i) == 'I') chars[at] = '1';
                }
            }
        }

        var result = new StringBuilder();
        for (int i = 0; i < chars.Length; i++)
        {
            if (space[i] > 0) result.Append(' ', space[i]);
            result.Append(chars[i]);
        }
        return result.ToString();
    }
}

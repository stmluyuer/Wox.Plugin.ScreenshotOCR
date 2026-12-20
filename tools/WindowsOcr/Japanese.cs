sealed partial class PaddleReader
{
    static bool Hiragana(char c) => c is >= 'ぁ' and <= 'ゖ';
    static bool Katakana(char c) => c is >= 'ァ' and <= 'ヺ';
    static bool Kana(char c) => Hiragana(c) || Katakana(c);
    static bool Han(char c) => c is >= '\u3400' and <= '\u9fff';

    // 成对列出视觉近似的字形，不按词替换。只读取模型本身也支持的候选。
    const string SameShape = "へヘべベぺペりリ";
    const string KatakanaOrHan = "ー一ロ口カ力エ工タ夕ニ二ハ八ト卜オ才チ千";
    const string Variants = "値值歩步黒黑強强説說戻戾涙淚顔顏黄黃毎每戸戶内內";

    static bool Pair(string pairs, char a, char b)
    {
        for (int i = 0; i + 1 < pairs.Length; i += 2)
            if (pairs[i] == a && pairs[i + 1] == b) return true;
        return false;
    }

    static bool Relevant(string token) => token.Length == 1 &&
        (Kana(token[0]) || KatakanaOrHan.Contains(token[0]) || Variants.Contains(token[0]));

    // 按当前模型内嵌字典预索引，不假定不同版本的字符序号一致。
    // 只对存疑字符访问少量概率；候选权重必须高于除前两位之外的概率之和。
    readonly int[] japaneseTokens;
    char RunnerUp(ReadOnlySpan<float> table, int token, float high)
    {
        if (high >= .88f || !Relevant(alphabet[token])) return '\0';
        foreach (int k in japaneseTokens)
        {
            if (k == token) continue;
            float p = table[k];
            if (p >= .12f && high + 2 * p > 1 && high + p >= .76f) return alphabet[k][0];
        }
        return '\0';
    }

    static char Neighbor(string s, int i) => (uint)i < (uint)s.Length ? s[i] : '\0';

    // 用一小段连续全角字的平均步长抵消 CTC 峰值的左右抖动。混排、比例字体或字距突变时放弃估算。
    static double Advance(Result row, int index)
    {
        var m = row.Marks;
        bool Adjacent(int i, int j)
        {
            int at = m[j].At;
            if ((uint)at >= (uint)row.Text.Length || Math.Abs(at - m[i].At) != 1) return false;
            char c = row.Text[at];
            double step = Math.Abs(m[j].X - m[i].X) / row.Box.Height;
            return step is > .38 and < 1.25 && (Kana(c) || Han(c) || c == 'ー');
        }
        int a = index, b = index;
        while (a > 0 && a > index - 5 && Adjacent(a, a - 1)) a--;
        while (b + 1 < m.Length && b < index + 5 && Adjacent(b, b + 1)) b++;
        return b - a >= 3 ? (m[b].X - m[a].X) / (b - a) : 0;
    }

    // 两个浊点与半浊点在小字号下极易混淆。只有同图中已有高置信的同字形才借用它的读法；
    // 不缓存跨截图字库，避免把另一种字体或另一个窗口的证据混进来。
    sealed class KanaSamples(PaddleImage image, Result[] rows)
    {
        readonly Dictionary<char, List<GlyphPrint>> known = new();

        public bool Confirms(char alternate, GlyphPrint sample)
        {
            if (!known.TryGetValue(alternate, out var references))
            {
                references = known[alternate] = [];
                foreach (var row in rows)
                {
                    if (!row.Text.Contains(alternate)) continue;
                    for (int i = 0; i < row.Marks.Length; i++)
                    {
                        var m = row.Marks[i];
                        if (m.Confidence < .84f || Neighbor(row.Text, m.At) != alternate) continue;
                        if (image.MeasurePrint(row.Box, m.X, Advance(row, i)) is { } other)
                            references.Add(other);
                        if (references.Count == 8) break;
                    }
                    if (references.Count == 8) break;
                }
            }
            return references.Any(other => image.SamePrint(sample, other));
        }
    }

    static string CheckJapanese(PaddleImage image, Result[] rows, int row, KanaSamples samples)
    {
        var r = rows[row];
        string s = r.Text;
        bool NearbyKana(int delta)
        {
            for (int n = 1; n <= 2; n++)
            {
                int k = row + delta * n;
                if ((uint)k >= (uint)rows.Length) break;
                if (Math.Abs(rows[k].Box.Y - r.Box.Y) > r.Box.Height * 5) break;
                if (rows[k].Text.Any(Kana)) return true;
            }
            return false;
        }
        char[]? result = null;
        for (int j = 0; j < r.Marks.Length; j++)
        {
            var mark = r.Marks[j];
            char alt = mark.Alternative;
            if (alt == '\0') continue;
            int i = mark.At;
            char c = s[i], left = Neighbor(s, i - 1), right = Neighbor(s, i + 1);
            bool supported = false;
            if (Pair(SameShape, alt, c) || Pair(SameShape, c, alt))
            {
                // 单个异体夹在同一假名系统之中才改。句末的「へ」可能是助词。
                supported = Hiragana(alt) ? Hiragana(left) && Hiragana(right)
                    : Katakana(left) && Katakana(right);
            }
            else if (Pair(KatakanaOrHan, alt, c))
                supported = Katakana(left) && Katakana(right);
            else if (c == 'ー' && alt == '一')
                supported = Han(right) && (Hiragana(left) || Han(left) && s.Any(Kana));
            else if (Pair(Variants, alt, c))
            {
                // 不做繁简转换。仅在日文行或上下文明确的日文短标签里接受形近候选。
                supported = s.Any(Kana) || (Han(left) || Han(right)) && r.Text.Count(Han) <= 6 &&
                    NearbyKana(-1) && NearbyKana(1);
            }
            else if (Kana(c) && Kana(alt) && mark.Confidence < .78f)
            {
                if (Hiragana(c) != Hiragana(alt)) continue;
                double advance = Advance(r, j);
                if (image.MeasurePrint(r.Box, mark.X, advance) is not { } glyph) continue;
                // 促音和普通假名共占一个字符格，比较墨迹而不是字符框。
                if ((c is 'っ' or 'ッ') && (alt is 'つ' or 'ツ'))
                    supported = glyph.Width >= advance * .76 && glyph.Height >= advance * .49;
                // 仅当拗音前不是可拼读的假名，且字身不小，才接受对应的普通假名候选。
                if ((c is 'ゃ' or 'ゅ' or 'ょ') && alt == c + 1 && Hiragana(left) && Hiragana(right) &&
                    !"きぎしじちぢにひびぴみり".Contains(left))
                    supported = glyph.Height >= advance * .56;
                // 其余同种假名（包括浊音、半浊音）要有同图近乎相同的字形作证。
                if (!supported) supported = samples.Confirms(alt, glyph);
            }
            if (supported) (result ??= s.ToCharArray())[i] = alt;
        }
        return result == null ? s : new string(result);
    }
}

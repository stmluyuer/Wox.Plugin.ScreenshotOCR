using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;

Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
if (args is ["--guard-copy"])
{
    Environment.ExitCode = ClipboardGuard.Run();
    return;
}
if (args is ["--install-models", var destination])
{
    Environment.ExitCode = await ModelPack.InstallAsync(destination);
    return;
}
var json = new OcrJson(new JsonSerializerOptions(JsonSerializerDefaults.Web)
{
    Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
});
var recognizer = new WindowsRecognizer();
if (args is ["--server"] or ["--server", _])
{
    if (args.Length == 2) PaddleReader.Preload(args[1]);
    // 串行使用 WinRT 引擎。父进程关闭管道即释放整个会话，坏请求不影响下一张图。
    string Error(string code) => JsonSerializer.Serialize(new ServerError(code), json.ServerError);
    while (await Console.In.ReadLineAsync() is { } input)
    {
        string result;
        try
        {
            var request = JsonSerializer.Deserialize(input, json.Request);
            using var qos = InteractiveWork.Begin();
            result = JsonSerializer.Serialize(await recognizer.ReadAsync(request), json.Reading);
        }
        catch (JsonException) { result = Error("invalid_request"); }
        catch (OcrFailure ex) { result = Error(ex.Message); }
        catch (Exception) { result = Error("recognition_failed"); }
        await Console.Out.WriteLineAsync(result);
    }
}
else
{
    // 旧版单次 CLI 保持 lines 为字符串数组，不把异常、文件名或正文写进错误信息。
    try
    {
        var result = await recognizer.ReadAsync(new Request(args.FirstOrDefault(), null));
        var response = new CliResponse("ok", result.Text, result.Language, result.Lines.Select(line => line.Text).ToArray());
        Console.WriteLine(JsonSerializer.Serialize(response, json.CliResponse));
    }
    catch (Exception ex)
    {
        var error = new CliError("error", ex is OcrFailure ? ex.Message : "recognition_failed");
        Console.WriteLine(JsonSerializer.Serialize(error, json.CliError));
        Environment.ExitCode = 1;
    }
}

// 服务模式返回带坐标的行，旧版 CLI 返回字符串数组。显式使用源生成的类型信息，保持两个协议独立。
[JsonSerializable(typeof(Request))]
[JsonSerializable(typeof(Reading))]
[JsonSerializable(typeof(ServerError))]
[JsonSerializable(typeof(CliResponse))]
[JsonSerializable(typeof(CliError))]
internal partial class OcrJson : JsonSerializerContext { }

record ServerError(string Error);
record CliResponse(string Status, string Text, string Language, string[] Lines);
record CliError(string Status, string Message);
record Request(string? ImagePath, string? Language, string? ImageMode = null, string? Engine = null, string? ModelDir = null, bool AllowSystemFallback = false, bool Refine = true);
record Bounds(int X, int Y, int Width, int Height);
record Line(string Text, Bounds? Box, string? Language = null, string? Refined = null, bool? BreakBefore = null);
record Reading(string Text, string Language, Line[] Lines, string[] MissingLanguages, string Engine = "windows_app_sdk", string? Fallback = null)
{
    public OcrTiming? Timing { get; init; }
    // 跟随实际采用的引擎结果，避免回退后仍报告被舍弃的预处理。
    public bool FilterApplied { get; init; }
}
record OcrTiming(long LoadMs, long DecodeMs, long ScanMs, long DetectMs, long ReadMs, long RefineMs, int Rows, string Route);
class OcrFailure(string code) : Exception(code);

sealed class WindowsRecognizer
{
    private readonly Dictionary<string, OcrEngine> engines = new(StringComparer.OrdinalIgnoreCase);

    private OcrEngine? GetEngine(string tag)
    {
        if (engines.TryGetValue(tag, out var cached)) return cached;
        OcrEngine? engine;
        if (tag == "auto")
        {
            engine = OcrEngine.TryCreateFromUserProfileLanguages();
            if (engine == null)
                engine = OcrEngine.AvailableRecognizerLanguages.Select(OcrEngine.TryCreateFromLanguage)
                    .FirstOrDefault(candidate => candidate != null);
        }
        else
        {
            if (!Language.IsWellFormed(tag)) throw new OcrFailure("invalid_language");
            engine = OcrEngine.TryCreateFromLanguage(new Language(tag));
        }
        if (engine != null)
        {
            // 不保留无限多个语言包，空闲进程由插件回收。
            if (engines.Count >= 4) engines.Remove(engines.Keys.First());
            engines[tag] = engine;
        }
        return engine;
    }

    public async Task<Reading> ReadAsync(Request? request)
    {
        if (string.IsNullOrWhiteSpace(request?.ImagePath)) throw new OcrFailure("invalid_request");
        // 自动模式只在 V6 失败或空结果时启动 WinRT。指定版本、重识别和直接调用都不偷换引擎。
        if (request.Engine == "paddle_v6" && request.AllowSystemFallback)
        {
            string reason;
            try
            {
                var result = await PaddleReader.ReadAsync(request);
                if (result.Lines.Length > 0) return result;
                reason = "fallback_model_empty";
            }
            catch (Exception e) when (e is not OutOfMemoryException && e is not OcrFailure { Message: "image_unreadable" })
            {
                reason = "fallback_model_unavailable";
            }
            var fallback = await WindowsAsync(request);
            return fallback with { Fallback = reason };
        }
        if (request.Engine is "paddle" or "paddle_v6") return await PaddleReader.ReadAsync(request);
        if (request.Engine != "balanced" || string.IsNullOrEmpty(request.ModelDir)) return await WindowsAsync(request);

        // 本地均衡模式：清晰且脚本匹配的行直接交付。只对疑难内容再运行一次离线模型。
        Reading quick;
        try { quick = await WindowsAsync(request); }
        catch (OcrFailure e) when (e.Message == "language_unavailable")
        {
            return await PaddleReader.ReadAsync(request);
        }
        if (!NeedsRefinement(quick)) return quick;
        try
        {
            var refined = await PaddleReader.ReadAsync(request);
            // 检测器漏掉大部分原文时不把已有的多行文字变成残片。
            if (refined.Lines.Length == 0 || Count(refined) * 2 < Count(quick))
                return quick with { Fallback = "fallback_model_incomplete" };
            return refined;
        }
        catch (Exception e) when (quick.Lines.Length > 0 && e is not OutOfMemoryException)
        {
            return quick with { Fallback = "fallback_model_unavailable" };
        }
    }

    static int Count(Reading result) => result.Text.Count(char.IsLetterOrDigit);

    static bool NeedsRefinement(Reading result)
    {
        if (result.Lines.Length == 0) return true;
        var heights = result.Lines.Where(l => l.Box != null).Select(l => l.Box!.Height).Order().ToArray();
        bool small = heights.Length > 0 && heights[heights.Length / 3] <= 18;
        bool east = false, kana = false, latin = false;
        int digits = 0, marks = 0;
        foreach (var c in result.Text)
        {
            if (c >= '\u3040' && c <= '\u30ff') kana = true;
            if (c >= '\u3400' && c <= '\u9fff') east = true;
            if (char.IsAsciiLetter(c)) latin = true;
            if (char.IsDigit(c)) digits++;
            if (char.IsPunctuation(c) || char.IsSymbol(c)) marks++;
        }
        // 无对应系统语言时短英文字母、数字和大小写容易混淆。
        return small || kana || east && latin || digits >= 2 && marks >= 1 || marks >= Math.Max(3, Count(result) / 6)
            || latin && !result.Language.Contains("en", StringComparison.OrdinalIgnoreCase)
                && heights.Length > 0 && heights[heights.Length / 2] < 24;
    }

    async Task<Reading> WindowsAsync(Request request)
    {
        var tags = string.IsNullOrWhiteSpace(request.Language)
            ? new[] { "auto" }
            : request.Language.ToLowerInvariant().Split(',', StringSplitOptions.TrimEntries);
        if (tags.Length > 8 || tags.Any(string.IsNullOrEmpty)) throw new OcrFailure("invalid_language");
        var candidates = new List<OcrEngine>();
        var missing = new List<string>();
        foreach (var tag in tags.Distinct())
        {
            var engine = GetEngine(tag);
            if (engine == null) missing.Add(tag);
            else if (!candidates.Any(e => e.RecognizerLanguage.LanguageTag == engine.RecognizerLanguage.LanguageTag))
                candidates.Add(engine);
        }
        if (candidates.Count == 0) throw new OcrFailure("language_unavailable");

        var (original, width, height) = await DecodeAsync(request.ImagePath!);
        using (original)
        using (var processed = request.ImageMode == "adaptive" ? WinAdaptive.Prepare(original) : null)
        {
            var bitmap = processed ?? original;
            var lines = new List<Line>();
            for (int index = 0; index < candidates.Count; index++)
            {
                var engine = candidates[index];
                string language = engine.RecognizerLanguage.LanguageTag;
                OcrResult result;
                try { result = await engine.RecognizeAsync(bitmap); }
                catch when (tags is ["auto"] && index > 0)
                {
                    // 自动补充的识别包失效不能丢掉已完成的主语言结果。
                    missing.Add(language);
                    break;
                }
                var recognized = result.Lines.Where(l => !string.IsNullOrWhiteSpace(l.Text))
                    .Select(l => new Line(l.Text, MapBounds(l, result.TextAngle ?? 0,
                        bitmap.PixelWidth, bitmap.PixelHeight, width, height), language)).ToList();
                lines = WinLines.Merge(lines, recognized);
                if (index == 0 && tags is ["auto"] && request.Engine != "balanced" &&
                    WinLines.Alternate(language, lines) is string tag && GetEngine(tag) is OcrEngine other)
                    candidates.Add(other);
            }
            var used = lines.Select(line => line.Language).Distinct();
            string actual = lines.Count == 0 ? candidates[0].RecognizerLanguage.LanguageTag : string.Join(',', used);
            return new Reading(string.Join('\n', lines.Select(l => l.Text)), actual, lines.ToArray(), missing.ToArray())
            {
                FilterApplied = processed != null
            };
        }
    }

    private static async Task<(SoftwareBitmap, int, int)> DecodeAsync(string path)
    {
        try
        {
            var file = await StorageFile.GetFileFromPathAsync(Path.GetFullPath(path));
            using var stream = await file.OpenReadAsync();
            var decoder = await BitmapDecoder.CreateAsync(stream);
            int width = checked((int)decoder.PixelWidth), height = checked((int)decoder.PixelHeight);
            // WinRT 拒绝超过 MaxImageDimension 的图片。只缩小超限图，不裁剪，分别保留两轴取整误差。
            double scale = Math.Min(1, (double)OcrEngine.MaxImageDimension / Math.Max(width, height));
            var transform = new BitmapTransform
            {
                ScaledWidth = (uint)Math.Max(1, Math.Round(width * scale)),
                ScaledHeight = (uint)Math.Max(1, Math.Round(height * scale)),
                InterpolationMode = BitmapInterpolationMode.Fant
            };
            var bitmap = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8,
                BitmapAlphaMode.Premultiplied, transform, ExifOrientationMode.IgnoreExifOrientation,
                ColorManagementMode.DoNotColorManage);
            return (bitmap, width, height);
        }
        catch (Exception) { throw new OcrFailure("image_unreadable"); }
    }

    private static Bounds? MapBounds(OcrLine line, double degrees, int w, int h, int width, int height)
    {
        // 识别坐标位于纠偏后的平面，需围绕图像中心顺时针旋转回解码图，再还原解码时的缩放。
        var angle = degrees * Math.PI / 180;
        var cos = Math.Cos(angle);
        var sin = Math.Sin(angle);
        double left = w, top = h, right = 0, bottom = 0;
        foreach (var word in line.Words)
        {
            var rect = word.BoundingRect;
            foreach (var px in new[] { rect.Left, rect.Right })
                foreach (var py in new[] { rect.Top, rect.Bottom })
                {
                    var x = (px - w / 2d) * cos - (py - h / 2d) * sin + w / 2d;
                    var y = (px - w / 2d) * sin + (py - h / 2d) * cos + h / 2d;
                    left = Math.Min(left, x);
                    top = Math.Min(top, y);
                    right = Math.Max(right, x);
                    bottom = Math.Max(bottom, y);
                }
        }
        int x0 = Math.Max(0, (int)Math.Floor(left * width / w));
        int y0 = Math.Max(0, (int)Math.Floor(top * height / h));
        int x1 = Math.Min(width, (int)Math.Ceiling(right * width / w));
        int y1 = Math.Min(height, (int)Math.Ceiling(bottom * height / h));
        return x1 > x0 && y1 > y0 ? new Bounds(x0, y0, x1 - x0, y1 - y0) : null;
    }
}

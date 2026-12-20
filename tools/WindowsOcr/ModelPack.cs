using System.Security.Cryptography;

// RapidAI/RapidOCR v3.10.0 的 ONNX 导出，识别字典随模型嵌入。模型与插件版本分开保存。
// https://github.com/RapidAI/RapidOCR/blob/main/python/rapidocr/default_models.yaml
static class ModelPack
{
    const string Root = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx";
    record Asset(string Key, int Bytes, string Digest, string Url);
    static readonly Asset[] V5 = [
        new("det", 4819576, "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae", "PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx"),
        new("rec", 16631306, "5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5", "PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile.onnx")
    ];
    static readonly Asset[] V6 = [
        new("det", 9929594, "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f", "PP-OCRv6/det/PP-OCRv6_det_small.onnx"),
        new("rec", 21234383, "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884", "PP-OCRv6/rec/PP-OCRv6_rec_small.onnx")
    ];

    // 每个目录只允许一整套模型，禁止检测、识别或内嵌字典跨版本混用。
    public static string Engine(string directory) => Path.GetFileName(directory) switch
    {
        "ppocr-v6-small" => "paddle_v6",
        "ppocr-v5-mobile" => "paddle",
        _ => throw new OcrFailure("model_missing")
    };
    static Asset[] Files(string directory) => Engine(directory) == "paddle_v6" ? V6 : V5;

    static bool Valid(byte[] data, Asset model) =>
        data.Length == model.Bytes && Convert.ToHexString(SHA256.HashData(data)).Equals(model.Digest, StringComparison.OrdinalIgnoreCase);

    public static byte[] Read(string directory, string key)
    {
        var model = Files(directory).Single(m => m.Key == key);
        try
        {
            var path = Path.Combine(directory, model.Key + ".onnx");
            if (new FileInfo(path).Length == model.Bytes)
            {
                var bytes = File.ReadAllBytes(path);
                if (Valid(bytes, model)) return bytes;
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        throw new OcrFailure("model_missing");
    }

    // 只有独立的安装命令有网络操作，识别进程不触发下载，也不会带上图片、路径或正文。
    public static async Task<int> InstallAsync(string directory)
    {
        try
        {
            if (!Path.IsPathFullyQualified(directory)) return 2;
            var pack = Files(directory);
            if (Directory.CreateDirectory(directory).Attributes.HasFlag(FileAttributes.ReparsePoint)) return 2;
            using var client = new HttpClient();
            // 模型服务可能拒绝没有 User-Agent 的下载。只标明插件及版本，不提交机器、语言或截图信息。
            var version = typeof(ModelPack).Assembly.GetName().Version?.ToString(3);
            client.DefaultRequestHeaders.UserAgent.Add(new("Wox.Plugin.ScreenshotOCR", version));
            client.DefaultRequestHeaders.UserAgent.Add(new("(+https://github.com/stmluyuer/Wox.Plugin.ScreenshotOCR)"));
            using var deadline = new CancellationTokenSource(TimeSpan.FromMinutes(3));
            foreach (var model in pack)
            {
                var path = Path.Combine(directory, model.Key + ".onnx");
                if (File.Exists(path))
                {
                    if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint)) return 2;
                    try { Read(directory, model.Key); continue; }
                    catch (OcrFailure) { /* 只替换损坏的模型，且先校验新文件。 */ }
                }
                var url = $"{Root}/{model.Url}";
                using var response = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
                response.EnsureSuccessStatusCode();
                await using var input = await response.Content.ReadAsStreamAsync(deadline.Token);
                var bytes = new byte[model.Bytes];
                await input.ReadExactlyAsync(bytes, deadline.Token);
                if (await input.ReadAsync(new byte[1], deadline.Token) != 0 || !Valid(bytes, model)) return 3;
                var temp = path + "." + Guid.NewGuid().ToString("N") + ".part";
                try
                {
                    await File.WriteAllBytesAsync(temp, bytes, deadline.Token);
                    File.Move(temp, path, true);
                }
                finally { File.Delete(temp); }
            }
            return 0;
        }
        catch { return 1; }
    }
}

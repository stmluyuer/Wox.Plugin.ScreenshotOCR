using System.Runtime.InteropServices;

// 只为一次自动复制存在。框选和识别期间阻塞在匿名管道上，不持有剪贴板，也不读取其内容。
static class ClipboardGuard
{
    public static int Run()
    {
        try
        {
            uint sequence = GetClipboardSequenceNumber();
            if (sequence == 0) return 1;
            nint owner = GetClipboardOwner();
            Console.WriteLine("ready");
            Console.Out.Flush();

            // 仅 EOF 不能表示同意复制：父进程退出、写入中断也会关闭管道。
            string input = Console.In.ReadToEnd();
            if (input.Length == 0)
            {
                Console.WriteLine("cancelled");
                return 0;
            }
            if (input.IndexOf('\0') != input.Length - 1 || input.AsSpan(0, input.Length - 1).IsWhiteSpace())
                return 1;
            string result = Commit(input, sequence, owner);
            Console.WriteLine(result);
            return result == "failed" ? 1 : 0;
        }
        catch (Exception) { return 1; }
    }

    static string Commit(string terminated, uint sequence, nint owner)
    {
        // OpenClipboard(NULL) 后 EmptyClipboard 不会得到有效的所有者。消息窗口不会显示或抢焦点。
        nint window = CreateWindowExW(0, "STATIC", null, 0, 0, 0, 0, 0, -3, 0, 0, 0);
        if (window == 0) return "failed";
        nint memory = 0;
        try
        {
            // 先准备好含结尾 NUL 的 CF_UNICODETEXT，再尽可能短地独占剪贴板。
            const uint GMEM_MOVEABLE = 2, CF_UNICODETEXT = 13;
            memory = GlobalAlloc(GMEM_MOVEABLE, (nuint)terminated.Length * sizeof(char));
            if (memory == 0) return "failed";
            nint data = GlobalLock(memory);
            if (data == 0) return "failed";
            try
            {
                unsafe { terminated.AsSpan().CopyTo(new Span<char>((void*)data, terminated.Length)); }
            }
            finally { GlobalUnlock(memory); }

            // 剪贴板管理器可能正在短暂读取；只重试加锁，不轮询内容。
            for (int retry = 0; !OpenClipboard(window); retry++)
            {
                if (retry >= 5) return "failed";
                Thread.Sleep(10);
            }
            try
            {
                // 延迟渲染可能推迟序号递增，额外检查所有者。不能先检查再交给 Wox 异步写入。
                uint current = GetClipboardSequenceNumber();
                if (current == 0) return "failed";
                if (current != sequence || GetClipboardOwner() != owner) return "changed";
                if (!EmptyClipboard() || SetClipboardData(CF_UNICODETEXT, memory) == 0) return "failed";
                memory = 0; // 成功后由系统释放。
                return "copied";
            }
            finally { CloseClipboard(); }
        }
        finally
        {
            if (memory != 0) GlobalFree(memory);
            DestroyWindow(window);
        }
    }

    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern nint GetClipboardOwner();
    [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern nint CreateWindowExW(uint styleEx, string className, string? name, uint style,
        int x, int y, int width, int height, nint parent, nint menu, nint instance, nint param);
    [DllImport("user32.dll")] static extern bool DestroyWindow(nint window);
    [DllImport("user32.dll")] static extern bool OpenClipboard(nint window);
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll")] static extern nint SetClipboardData(uint format, nint data);
    [DllImport("kernel32.dll")] static extern nint GlobalAlloc(uint flags, nuint size);
    [DllImport("kernel32.dll")] static extern nint GlobalFree(nint memory);
    [DllImport("kernel32.dll")] static extern nint GlobalLock(nint memory);
    [DllImport("kernel32.dll")] static extern bool GlobalUnlock(nint memory);
}

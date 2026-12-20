using System.Runtime.InteropServices;

// 截图时 Wox 窗口处于隐藏状态，但用户正在等结果。只在当前助手执行请求期间请求交互式调度，
// 不提升进程优先级，不改系统电源计划；离开作用域（含异常）恢复原来的系统管理策略。
readonly struct InteractiveWork : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    struct PowerState { public uint Version, ControlMask, StateMask; }

    const int ProcessPowerThrottling = 4;
    const uint ExecutionSpeed = 1;
    static readonly uint size = (uint)Marshal.SizeOf<PowerState>();

    [DllImport("kernel32.dll")]
    static extern nint GetCurrentProcess();

    [DllImport("kernel32.dll")]
    static extern bool GetProcessInformation(nint process, int info, ref PowerState state, uint size);

    [DllImport("kernel32.dll")]
    static extern bool SetProcessInformation(nint process, int info, in PowerState state, uint size);

    readonly PowerState saved;

    InteractiveWork(PowerState state) => saved = state;

    public static InteractiveWork Begin()
    {
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 16299)) return default;
        var saved = new PowerState { Version = 1 };
        var process = GetCurrentProcess();
        if (!GetProcessInformation(process, ProcessPowerThrottling, ref saved, size) ||
            (saved.ControlMask & ExecutionSpeed) != 0) return default;
        var active = saved;
        active.ControlMask |= ExecutionSpeed;
        active.StateMask &= ~ExecutionSpeed;
        return SetProcessInformation(process, ProcessPowerThrottling, active, size) ? new(saved) : default;
    }

    public void Dispose()
    {
        if (saved.Version != 0) SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, saved, size);
    }
}

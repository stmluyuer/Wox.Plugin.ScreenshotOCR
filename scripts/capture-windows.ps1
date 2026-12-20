param(
  [Parameter(Mandatory = $true)]
  [string]$OutputPath,
  [switch]$SkipConfirm
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing @"
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class WoxScreenshotNative {
  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();

  [DllImport("user32.dll")]
  public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);
}

public sealed class WoxSnipOverlayForm : Form {
  private readonly Bitmap desktopBitmap;
  private readonly string outputPath;
  private readonly bool skipConfirm;
  private bool dragging;
  private Point startPoint, endPoint;
  private Rectangle selection;
  private Rectangle confirmButton;
  private Rectangle cancelButton;
  private int hoveredButton;
  private readonly bool chinese = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh";

  public Rectangle CaptureRect { get { return selection; } }
  public bool Completed { get; private set; }
  public bool Failed { get; private set; }

  protected override CreateParams CreateParams {
    get {
      CreateParams cp = base.CreateParams;
      cp.ExStyle |= 0x02000000; // WS_EX_COMPOSITED
      return cp;
    }
  }

  public WoxSnipOverlayForm(Rectangle bounds, Bitmap desktopBitmap, string outputPath, bool skipConfirm) {
    this.desktopBitmap = desktopBitmap;
    this.outputPath = outputPath;
    this.skipConfirm = skipConfirm;
    this.FormBorderStyle = FormBorderStyle.None;
    this.StartPosition = FormStartPosition.Manual;
    this.Bounds = bounds;
    this.TopMost = true;
    this.ShowInTaskbar = false;
    this.KeyPreview = true;
    this.Cursor = Cursors.Cross;
    this.AutoScaleMode = AutoScaleMode.None;
    this.BackColor = Color.Black;
    this.SetStyle(
      ControlStyles.UserPaint |
      ControlStyles.AllPaintingInWmPaint |
      ControlStyles.OptimizedDoubleBuffer |
      ControlStyles.ResizeRedraw,
      true
    );
    this.UpdateStyles();
  }

  protected override void OnPaintBackground(PaintEventArgs e) {
    // Handled entirely in OnPaint.
  }

  protected override void OnPaint(PaintEventArgs e) {
    Graphics g = e.Graphics;
    g.CompositingMode = CompositingMode.SourceOver;
    g.CompositingQuality = CompositingQuality.HighSpeed;
    g.InterpolationMode = InterpolationMode.NearestNeighbor;
    g.PixelOffsetMode = PixelOffsetMode.Half;

    g.DrawImageUnscaled(desktopBitmap, 0, 0);

    using (SolidBrush overlay = new SolidBrush(Color.FromArgb(150, 0, 0, 0))) {
      g.FillRectangle(overlay, this.ClientRectangle);
    }

    if (selection.Width > 0 && selection.Height > 0) {
      // draw clean selection without dimming
      g.SetClip(selection);
      g.DrawImageUnscaled(desktopBitmap, 0, 0);
      g.ResetClip();

      // selection border
      using (Pen border = new Pen(Color.FromArgb(255, 74, 163, 255), 2)) {
        g.DrawRectangle(border, selection);
      }

      // size label
      string label = selection.Width + " x " + selection.Height;
      using (Font font = new Font("Segoe UI", 10)) {
        SizeF textSize = g.MeasureString(label, font);
        float labelX = selection.Left;
        float labelY = Math.Max(0, selection.Top - textSize.Height - 8);
        RectangleF labelRect = new RectangleF(labelX, labelY, textSize.Width + 12, textSize.Height + 6);
        using (SolidBrush labelBrush = new SolidBrush(Color.FromArgb(230, 15, 23, 42)))
        using (SolidBrush textBrush = new SolidBrush(Color.White)) {
          g.FillRectangle(labelBrush, labelRect);
          g.DrawString(label, font, textBrush, labelRect.X + 6, labelRect.Y + 3);
        }
      }

      // 松手确认仅在显式开启确认时出现，避免在截图中显示无关操作。
      if (!dragging && !skipConfirm && EnsureMinSelection()) DrawToolbar(g);
    }
  }

  private void DrawToolbar(Graphics g) {
    double scale = g.DpiX / 96.0;
    int btnW = (int)(90 * scale), btnH = (int)(34 * scale), padding = (int)(7 * scale);
    Rectangle barRect = GetToolbarRect(btnW, btnH, padding);
    using (GraphicsPath barPath = RoundedRect(barRect, 6))
    using (SolidBrush barBrush = new SolidBrush(Color.FromArgb(235, 30, 30, 32))) {
      g.SmoothingMode = SmoothingMode.AntiAlias;
      g.FillPath(barBrush, barPath);
      g.SmoothingMode = SmoothingMode.None;
    }

    confirmButton = new Rectangle(barRect.X + padding, barRect.Y + padding, btnW, btnH);
    cancelButton = new Rectangle(confirmButton.Right + padding, confirmButton.Top, btnW, btnH);
    DrawButton(g, confirmButton, chinese ? "确认" : "Confirm", hoveredButton == 1);
    DrawButton(g, cancelButton, chinese ? "取消" : "Cancel", hoveredButton == 2);
  }

  private Rectangle GetToolbarRect(int btnW, int btnH, int padding) {
    // 虚拟桌面可能包含不存在的显示区。按框选终点所在屏幕约束工具栏，而非按整张桌面约束。
    var monitor = RectangleToClient(Screen.FromPoint(PointToScreen(endPoint)).Bounds);
    int totalW = btnW * 2 + padding * 3;
    int totalH = btnH + padding * 2;
    int left = Clamp(selection.Right - totalW, monitor.Left, monitor.Right - totalW);
    int below = selection.Bottom + padding;
    int above = selection.Top - padding - totalH;
    int top = below + totalH <= monitor.Bottom ? below :
      above >= monitor.Top ? above : monitor.Bottom - padding - totalH;
    return new Rectangle(left, Clamp(top, monitor.Top, monitor.Bottom - totalH), totalW, totalH);
  }

  private static int Clamp(int value, int min, int max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  private void DrawButton(Graphics g, Rectangle rect, string text, bool hovered) {
    g.SmoothingMode = SmoothingMode.AntiAlias;

    Color bg = hovered ? Color.FromArgb(80, 80, 88) : Color.FromArgb(60, 60, 66);
    Color border = hovered ? Color.FromArgb(120, 120, 128) : Color.FromArgb(80, 80, 86);
    Color fg = hovered ? Color.White : Color.FromArgb(220, 220, 224);

    using (GraphicsPath path = RoundedRect(rect, 5))
    using (SolidBrush bgBrush = new SolidBrush(bg))
    using (Pen pen = new Pen(border, 1)) {
      g.FillPath(bgBrush, path);
      g.DrawPath(pen, path);
    }

    using (Font font = new Font(chinese ? "Microsoft YaHei UI" : "Segoe UI", 11, FontStyle.Regular))
    using (SolidBrush textBrush = new SolidBrush(fg))
    using (StringFormat sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center }) {
      g.DrawString(text, font, textBrush, rect, sf);
    }

    g.SmoothingMode = SmoothingMode.None;
  }

  private static GraphicsPath RoundedRect(Rectangle rect, int radius) {
    GraphicsPath path = new GraphicsPath();
    int d = radius * 2;
    path.AddArc(rect.X, rect.Y, d, d, 180, 90);
    path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
    path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
    path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
    path.CloseFigure();
    return path;
  }

  protected override void OnMouseDown(MouseEventArgs e) {
    if (e.Button == MouseButtons.Right) { Close(); return; }
    if (e.Button != MouseButtons.Left) return;
    if (confirmButton.Contains(e.Location) || (e.Clicks > 1 && selection.Contains(e.Location))) {
      CompleteCapture();
      return;
    }
    if (cancelButton.Contains(e.Location)) { Close(); return; }
    dragging = true;
    startPoint = e.Location;
    hoveredButton = 0;
    selection = confirmButton = cancelButton = Rectangle.Empty;
    Invalidate();
  }

  private void UpdateSelection(Point point) {
    endPoint = point;
    selection = Rectangle.Intersect(ClientRectangle, Rectangle.FromLTRB(
      Math.Min(startPoint.X, point.X), Math.Min(startPoint.Y, point.Y),
      Math.Max(startPoint.X, point.X), Math.Max(startPoint.Y, point.Y)));
    Invalidate();
  }

  protected override void OnMouseMove(MouseEventArgs e) {
    if (dragging) { UpdateSelection(e.Location); return; }
    int button = confirmButton.Contains(e.Location) ? 1 : cancelButton.Contains(e.Location) ? 2 : 0;
    if (hoveredButton != button) {
      hoveredButton = button;
      Cursor = button > 0 ? Cursors.Hand : Cursors.Cross;
      Invalidate();
    }
  }

  protected override void OnMouseUp(MouseEventArgs e) {
    if (!dragging || e.Button != MouseButtons.Left) return;
    dragging = false;
    UpdateSelection(e.Location);
    if (skipConfirm) CompleteCapture();
  }

  protected override void OnKeyDown(KeyEventArgs e) {
    if (e.KeyCode == Keys.Escape) Close();
    if (e.KeyCode == Keys.Enter) CompleteCapture();
  }

  private bool EnsureMinSelection() {
    return selection.Width >= 2 && selection.Height >= 2;
  }

  private void CompleteCapture() {
    if (!EnsureMinSelection()) return;
    try {
      // 仅生成任务临时图。是否复制识别出的文字由 OCR 成功后的交付动作决定。
      using (Bitmap crop = desktopBitmap.Clone(selection, PixelFormat.Format32bppArgb))
      using (FileStream output = new FileStream(outputPath, FileMode.CreateNew, FileAccess.Write)) {
        crop.Save(output, ImageFormat.Png);
      }
      Completed = true;
    } catch {
      Failed = true;
    }
    Close();
  }
}
"@

try {
  # PowerShell 进程可能已有默认 DPI 模式，优先只调整当前 STA 线程。
  $physicalCoordinates = $false
  try {
    $physicalCoordinates = [WoxScreenshotNative]::SetThreadDpiAwarenessContext([IntPtr](-4)) -ne [IntPtr]::Zero
    if (-not $physicalCoordinates) {
      [WoxScreenshotNative]::SetProcessDPIAware() | Out-Null
    }
  } catch {
    [WoxScreenshotNative]::SetProcessDPIAware() | Out-Null
  }

  [System.Windows.Forms.Application]::EnableVisualStyles()
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $desktop = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
  try {
    $graphics = [System.Drawing.Graphics]::FromImage($desktop)
    try {
      $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bounds.Size)
    } finally {
      $graphics.Dispose()
    }

    $form = [WoxSnipOverlayForm]::new($bounds, $desktop, $OutputPath, $SkipConfirm.IsPresent)
    try {
      [System.Windows.Forms.Application]::Run($form)
      if ($form.Failed) {
        @{ status = "error" } | ConvertTo-Json -Compress
      } elseif ($form.Completed) {
        $result = @{ status = "ok"; path = $OutputPath }
        # 原图按整个虚拟桌面复制。只有确认物理像素时才能把裁剪框还原成桌面坐标。
        if ($physicalCoordinates) {
          $rect = $form.CaptureRect
          $result.desktopRect = @(($bounds.Left + $rect.X), ($bounds.Top + $rect.Y), $rect.Width, $rect.Height)
        }
        $result | ConvertTo-Json -Compress
      } else {
        @{ status = "cancelled" } | ConvertTo-Json -Compress
      }
    } finally {
      $form.Dispose()
    }
  } finally {
    $desktop.Dispose()
  }
} catch {
  @{ status = "error" } | ConvertTo-Json -Compress
  exit 1
}

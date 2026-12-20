param(
  [Parameter(Mandatory = $true)]
  [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $image = [System.Windows.Forms.Clipboard]::GetImage()
  if ($null -eq $image) {
    @{ status = "empty" } | ConvertTo-Json -Compress
    exit 0
  }
  try {
    $stream = [System.IO.File]::Open($OutputPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
    try {
      $image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $stream.Dispose()
    }
  } finally {
    $image.Dispose()
  }
  @{ status = "ok"; path = $OutputPath } | ConvertTo-Json -Compress
} catch {
  @{ status = "error" } | ConvertTo-Json -Compress
  exit 1
}

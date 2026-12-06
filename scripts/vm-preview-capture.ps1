param(
  [string]$OutFile = (Join-Path $PSScriptRoot '..\dashboard\vm-preview.png'),
  [int]$Width = 1024,
  [int]$Height = 768,
  [int]$IntervalMs = 2000
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$ns = 'root\virtualization\v2'
$OutFile = [IO.Path]::GetFullPath($OutFile)
$tmp = "$OutFile.tmp"
while ($true) {
  try {
    $vmms = Get-WmiObject -Namespace $ns -Class Msvm_VirtualSystemManagementService
    $vm = Get-WmiObject -Namespace $ns -Class Msvm_ComputerSystem -Filter "ElementName='Multi-Worker-01'"
    if ($vm -and $vm.EnabledState -eq 2) {
      $settings = @($vm.GetRelated('Msvm_VirtualSystemSettingData') | Where-Object { $_.VirtualSystemType -eq 'Microsoft:Hyper-V:System:Realized' })[0]
      $thumb = $vmms.GetVirtualSystemThumbnailImage($settings, $Width, $Height)
      $data = $thumb.ImageData
      $bmp = New-Object System.Drawing.Bitmap($Width, $Height)
      for ($y = 0; $y -lt $Height; $y++) {
        for ($x = 0; $x -lt $Width; $x++) {
          $i = ($y * $Width + $x) * 2
          if ($i + 1 -ge $data.Length) { continue }
          $v = [int]$data[$i] -bor ([int]$data[$i + 1] -shl 8)
          $r = [int]((($v -shr 11) -band 0x1F) * 255 / 31)
          $g = [int]((($v -shr 5) -band 0x3F) * 255 / 63)
          $b = [int](($v -band 0x1F) * 255 / 31)
          $bmp.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($r, $g, $b))
        }
      }
      $bmp.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
      $bmp.Dispose()
      Move-Item -Force $tmp $OutFile
    }
  } catch {
    try { Remove-Item $tmp -Force -ErrorAction SilentlyContinue } catch { }
  }
  Start-Sleep -Milliseconds $IntervalMs
}

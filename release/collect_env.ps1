# Read-only: collects the versions A0 needs
Get-Date -Format s
(Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version | Format-List | Out-String).Trim()
py -3 --version
node --version
npm --version
$id = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
foreach ($p in "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id",
               "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$id",
               "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$id") {
  $v = (Get-ItemProperty -Path $p -Name pv -ErrorAction SilentlyContinue).pv
  if ($v) { "WebView2 $v ($p)" }
}

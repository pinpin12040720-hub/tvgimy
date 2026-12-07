# PowerShell 2.0 port scan (win7): open TCP ports of the TV in a range, async connects in batches
param($ip = '192.168.50.25', $from = 30000, $to = 65535, $batch = 3000, $wait = 400)
$open = @()
for ($p = $from; $p -le $to; $p += $batch) {
  $socks = @()
  for ($q = $p; $q -lt [Math]::Min($p + $batch, $to + 1); $q++) {
    $s = New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork, [System.Net.Sockets.SocketType]::Stream, [System.Net.Sockets.ProtocolType]::Tcp)
    $r = $s.BeginConnect($ip, $q, $null, $null)
    $socks += ,@($s, $r, $q)
  }
  Start-Sleep -Milliseconds $wait
  foreach ($x in $socks) { if ($x[0].Connected) { $open += $x[2] }; $x[0].Close() }
}
$open -join ' '

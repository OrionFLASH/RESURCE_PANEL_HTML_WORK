param(
    [ValidateSet('Node','Python')][string]$Engine = 'Node',
    [switch]$Background,
    [ValidateRange(1024,65535)][int]$Port = 8765,
    [string]$Python = 'C:\Program Files\anaconda3\python.exe'
)
$ErrorActionPreference = 'Stop'
if ($Engine -eq 'Python') {
    if (!(Test-Path -LiteralPath $Python -PathType Leaf)) { throw "Python not found: $Python" }
    $exe = $Python
    $script = Join-Path $PSScriptRoot 'server.py'
} else {
    $exe = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $script = Join-Path $PSScriptRoot 'server.cjs'
}
if (!(Test-Path -LiteralPath $script -PathType Leaf)) { throw "Missing server: $script" }
$url = "http://127.0.0.1:$Port/"
if (!$Background) {
    Write-Host "Starting $Engine at $url. Stop with Ctrl+C."
    & $exe $script $Port
    exit $LASTEXITCODE
}
$data = Join-Path $PSScriptRoot 'navigator-data'
$logs = $data
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot '.navigator-data')) { $logs = $PSScriptRoot }
else { New-Item -ItemType Directory -Path $logs -Force | Out-Null }
$stamp = [Guid]::NewGuid().ToString('N')
$out = Join-Path $logs ".navigator-launch-$stamp.stdout.log"
$err = Join-Path $logs ".navigator-launch-$stamp.stderr.log"
$process = Start-Process -FilePath $exe -ArgumentList ('"{0}" {1}' -f $script,$Port) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
$runtime = Join-Path $data 'runtime.json'
for ($i = 0; $i -lt 40; $i++) {
    if ($process.HasExited) { throw "Server exited. See $out and $err" }
    try {
        $instance = Get-Content -LiteralPath $runtime -Raw | ConvertFrom-Json
        if ($instance.pid -eq $process.Id -and $instance.port -eq $Port) {
            $query = [System.Net.HttpWebRequest]::Create($url + '__navigator/status')
            $query.Proxy = $null
            $query.Timeout = 1500
            $response = $query.GetResponse()
            try { $status = (New-Object System.IO.StreamReader($response.GetResponseStream())).ReadToEnd() | ConvertFrom-Json }
            finally { $response.Dispose() }
            if ($status.pid -eq $process.Id) { Write-Host "OPEN $url"; Write-Host "Stop: .\stop-server.cmd"; exit 0 }
        }
    } catch { }
    Start-Sleep -Milliseconds 250
}
throw "Server readiness could not be confirmed. See $out and $err; check .\stop-server.cmd before retrying."

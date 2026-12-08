$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot 'navigator-data\runtime.json'
if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'navigator-data') -PathType Container)) {
    $runtime = Join-Path $PSScriptRoot '.navigator-data\runtime.json'
}
if (!(Test-Path -LiteralPath $runtime -PathType Leaf)) { Write-Host 'No server runtime file.'; exit 0 }
$instance = Get-Content -LiteralPath $runtime -Raw | ConvertFrom-Json
$port = 0
if (![int]::TryParse([string]$instance.port, [ref]$port) -or $port -lt 1 -or $port -gt 65535 -or !$instance.token) { throw 'Invalid runtime file; no process was stopped.' }
$url = "http://127.0.0.1:$port"
$request = [System.Net.HttpWebRequest]::Create("$url/__navigator/stop")
$request.Proxy = $null
$request.AllowAutoRedirect = $false
$request.Method = 'POST'
$request.Timeout = 4000
$request.ContentLength = 0
$request.Headers['Origin'] = $url
$request.Headers['X-Navigator-Token'] = [string]$instance.token
try {
    $response = $request.GetResponse()
    try { Write-Host "Stop accepted for $url" } finally { $response.Dispose() }
} catch {
    throw 'Stop was not confirmed. The server may already be stopped. No process was killed.'
}

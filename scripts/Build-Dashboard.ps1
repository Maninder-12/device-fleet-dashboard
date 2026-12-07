#Requires -Version 7.4
[CmdletBinding()]
param(
    [string] $SnapshotPath,
    [string] $OutputDirectory = (Join-Path $PSScriptRoot '../_site')
)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot '../src'
$template = Get-Content -LiteralPath (Join-Path $source 'index.html') -Raw
$css = (Get-Content -LiteralPath (Join-Path $source 'dashboard.css') -Raw).Replace("`r`n", "`n")
$scriptParts = foreach ($file in 'fleet.js', 'sample.js', 'dashboard.js') {
    $content = Get-Content -LiteralPath (Join-Path $source $file) -Raw
    $content = $content -creplace '(?m)^import .*?\r?\n', ''
    $content.Replace("`r`n", "`n")
}
$script = $scriptParts -join "`n"

if ($script -match '</script\b' -or $css -match '</style\b') {
    throw 'Dashboard code contains an HTML closing tag that cannot be embedded.'
}

function Get-ContentHash([string] $Content) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($Content)
    [Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData($bytes))
}

$snapshot = 'null'
if ($SnapshotPath) {
    $data = Get-Content -LiteralPath $SnapshotPath -Raw | ConvertFrom-Json
    if ($data.csv -isnot [string] -or [string]::IsNullOrWhiteSpace($data.csv) -or -not $data.fetchedAt) {
        throw 'The Intune snapshot must contain a CSV and refresh timestamp.'
    }
    $snapshot = @{
        csv = $data.csv
        fetchedAt = ([DateTimeOffset] $data.fetchedAt).ToString('o')
    } | ConvertTo-Json -Compress -EscapeHandling EscapeHtml
}

$scriptHash = Get-ContentHash $script
$styleHash = Get-ContentHash $css
$template = $template.Replace("style-src 'self'; script-src 'self';",
    "style-src 'sha256-$styleHash'; script-src 'sha256-$scriptHash';")
$template = $template.Replace('<link rel="stylesheet" href="./dashboard.css">', "<style>${css}</style>")
$template = $template.Replace('<script type="application/json" id="dashboard-snapshot">null</script>',
    '<script type="application/json" id="dashboard-snapshot">' + $snapshot + '</script>')
$template = $template.Replace('<script type="module" src="./dashboard.js"></script>',
    '<script type="module">' + $script + '</script>')

[void] [IO.Directory]::CreateDirectory($OutputDirectory)
Set-Content -LiteralPath (Join-Path $OutputDirectory 'index.html') -Value $template -Encoding utf8NoBOM
Write-Host 'Built the standalone dashboard.'

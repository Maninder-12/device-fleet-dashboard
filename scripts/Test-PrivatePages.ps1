#Requires -Version 7.4
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
if (-not $env:GH_TOKEN -or $env:GITHUB_REPOSITORY -notmatch '^[\w.-]+/[\w.-]+$') {
    throw 'Run the privacy check in GitHub Actions with the workflow token.'
}

$headers = @{
    Accept = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
    'User-Agent' = 'Intune-Fleet-Compliance'
}
$token = ConvertTo-SecureString $env:GH_TOKEN -AsPlainText -Force
$repoUrl = "https://api.github.com/repos/$env:GITHUB_REPOSITORY"
try {
    $repo = Invoke-RestMethod -Uri $repoUrl -Headers $headers -Authentication Bearer -Token $token `
        -MaximumRedirection 0 -TimeoutSec 30
    $pages = Invoke-RestMethod -Uri "$repoUrl/pages" -Headers $headers -Authentication Bearer -Token $token `
        -MaximumRedirection 0 -TimeoutSec 30
} catch {
    throw 'GitHub Pages visibility could not be verified. Enable private GitHub Pages with GitHub Actions as the source.'
}
if ($repo.visibility -cne 'private' -or $pages.public -isnot [bool] -or $pages.public) {
    throw 'A private repository and private Pages site are required to publish Intune data.'
}
if (-not $repo.default_branch -or $env:GITHUB_REF -cne "refs/heads/$($repo.default_branch)") {
    throw 'Run the dashboard workflow from the repository default branch.'
}
if ($pages.build_type -and $pages.build_type -cne 'workflow') {
    throw 'Set the Pages build source to GitHub Actions.'
}
Write-Host 'Confirmed private repository and private GitHub Pages.'

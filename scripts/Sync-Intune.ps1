#Requires -Version 7.4
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $OutputPath,
    [string] $ConfigPath = (Join-Path $PSScriptRoot '../fleet-config.json')
)

$ErrorActionPreference = 'Stop'

function Get-GraphToken {
    foreach ($name in 'ENTRA_TENANT_ID', 'ENTRA_CLIENT_ID') {
        $id = [guid]::Empty
        if (-not [guid]::TryParse([Environment]::GetEnvironmentVariable($name), [ref] $id) -or $id -eq [guid]::Empty) {
            throw "Set the repository variable $name to its Microsoft Entra GUID."
        }
    }
    if (-not $env:ACTIONS_ID_TOKEN_REQUEST_URL -or -not $env:ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
        throw 'GitHub Actions did not provide its OIDC token settings.'
    }

    $oidcUri = [uri] $env:ACTIONS_ID_TOKEN_REQUEST_URL
    if ($oidcUri.Scheme -cne 'https' -or -not $oidcUri.IsDefaultPort -or $oidcUri.UserInfo -or
        ($oidcUri.Host -cne 'actions.githubusercontent.com' -and $oidcUri.Host -notlike '*.actions.githubusercontent.com')) {
        throw 'GitHub Actions supplied an unexpected OIDC token endpoint.'
    }
    $audience = [uri]::EscapeDataString('api://AzureADTokenExchange')
    $separator = if ($oidcUri.Query) { '&' } else { '?' }
    try {
        $githubIdentity = Invoke-RestMethod -Uri ($oidcUri.AbsoluteUri + $separator + 'audience=' + $audience) `
            -Authentication Bearer -Token (ConvertTo-SecureString $env:ACTIONS_ID_TOKEN_REQUEST_TOKEN -AsPlainText -Force) `
            -MaximumRedirection 0 -TimeoutSec 30

        $form = @{
            client_id = $env:ENTRA_CLIENT_ID
            grant_type = 'client_credentials'
            scope = 'https://graph.microsoft.com/.default'
            client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
            client_assertion = $githubIdentity.value
        }
        $entra = Invoke-RestMethod -Method Post `
            -Uri "https://login.microsoftonline.com/$env:ENTRA_TENANT_ID/oauth2/v2.0/token" `
            -ContentType 'application/x-www-form-urlencoded' -Body $form -MaximumRedirection 0 -TimeoutSec 30
    } catch {
        throw 'Microsoft Graph sign-in failed. Verify the Entra IDs and the GitHub federated credential.'
    }
    if (-not $entra.access_token) {
        throw 'Microsoft Entra returned no Graph access token.'
    }
    ConvertTo-SecureString $entra.access_token -AsPlainText -Force
}

function Get-GraphCollection([string] $Url, [securestring] $Token) {
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    while ($Url) {
        $uri = [uri] $Url
        if ($uri.Scheme -cne 'https' -or $uri.Host -cne 'graph.microsoft.com' -or -not $uri.IsDefaultPort `
            -or $uri.UserInfo -or -not $uri.AbsolutePath.StartsWith('/v1.0/')) {
            throw 'Microsoft Graph returned an unexpected pagination URL.'
        }
        if (-not $seen.Add($uri.AbsoluteUri)) {
            throw 'Microsoft Graph returned a repeated pagination URL.'
        }

        try {
            $page = Invoke-RestMethod -Uri $uri -Authentication Bearer -Token $Token -TimeoutSec 45 `
                -MaximumRedirection 0 -MaximumRetryCount 3 -RetryIntervalSec 3
        } catch {
            $status = $_.Exception.Response.StatusCode
            throw "Microsoft Graph read failed for $($uri.AbsolutePath) ($status). Check the granted application permissions."
        }
        if ($page.value -isnot [array]) {
            throw 'Microsoft Graph returned an unexpected response instead of a device collection.'
        }
        foreach ($item in $page.value) {
            $item
        }
        $Url = $page.'@odata.nextLink'
    }
}

function Test-Ipad($Device) {
    $platform = $Device.model + ' ' + $Device.operatingSystem
    if ($platform -match '\b(?:iPad|iPadOS)(?:\b|(?=\d))') {
        return $true
    }
    if ($platform -match '\b(?:iPhone|iPod|Android|macOS|MacBook|Windows|Linux|ChromeOS)(?:\b|(?=\d))') {
        return $false
    }
    ($Device.deviceName + ' ' + $Device.managedDeviceName) -match '\biPad(?:\b|(?=\d))|^Pad\s*[-–—]\s*UG\s*\d'
}

function Format-SnapshotDate([object] $Value) {
    if (-not $Value) { return '' }
    $date = [DateTimeOffset] $Value
    if ($date.Year -le 1900 -or $date.Year -ge 9999) { return '' }
    $date.ToUniversalTime().ToString("yyyy-MM-dd HH:mm 'UTC'", [cultureinfo]::InvariantCulture)
}

$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$groupIds = [Collections.Generic.HashSet[guid]]::new()
foreach ($group in $config.deviceGroups) {
    $id = [guid]::Empty
    if (-not [guid]::TryParse($group.id, [ref] $id) -or $id -eq [guid]::Empty -or -not $groupIds.Add($id) `
        -or [string]::IsNullOrWhiteSpace($group.label) -or $group.label -match '[;|\r\n]') {
        throw 'Add unique Entra group object IDs and plain display labels in fleet-config.json.'
    }
}

$token = Get-GraphToken
$graph = 'https://graph.microsoft.com/v1.0'
$properties = 'id,deviceName,managedDeviceName,serialNumber,azureADDeviceId,operatingSystem,model,' +
    'managedDeviceOwnerType,complianceState,lastSyncDateTime,complianceGracePeriodExpirationDateTime,deviceCategoryDisplayName'
$devices = @(Get-GraphCollection -Url "$graph/deviceManagement/managedDevices?`$select=$properties" -Token $token |
    Where-Object { Test-Ipad $_ })

$groupByDevice = @{}
foreach ($group in $config.deviceGroups) {
    $id = [guid] $group.id
    $members = @(Get-GraphCollection -Url "$graph/groups/$id/members?`$select=deviceId" -Token $token)
    foreach ($member in $members) {
        if ($member.'@odata.type' -ne '#microsoft.graph.device') { continue }
        if (-not $member.deviceId) {
            throw 'Microsoft Graph omitted an Entra device ID. Check the Device.Read.All permission.'
        }
        if (-not $groupByDevice.ContainsKey($member.deviceId)) {
            $groupByDevice[$member.deviceId] = [Collections.Generic.List[string]]::new()
        }
        $groupByDevice[$member.deviceId].Add($group.label.Trim())
    }
}

$rows = foreach ($device in $devices) {
    $groupLabels = if ($device.azureADDeviceId -and $groupByDevice.ContainsKey($device.azureADDeviceId)) {
        $groupByDevice[$device.azureADDeviceId] -join '; '
    } else { '' }
    $name = $device.deviceName
    if (-not $name) { $name = $device.managedDeviceName }
    if (-not $name) { $name = 'iPad' }
    [pscustomobject][ordered] @{
        'Device Name' = $name
        'Managed Device Name' = $device.managedDeviceName
        'Serial Number' = $device.serialNumber
        'Device ID' = $device.id
        'Model' = $device.model
        'OS' = $device.operatingSystem
        'Ownership' = $device.managedDeviceOwnerType
        'Compliance State' = $device.complianceState
        'Device Group' = $groupLabels
        'Device Category' = $device.deviceCategoryDisplayName
        'Last Check-in' = Format-SnapshotDate $device.lastSyncDateTime
        'In Grace Period Until' = if ($device.complianceState -eq 'inGracePeriod') {
            Format-SnapshotDate $device.complianceGracePeriodExpirationDateTime
        } else { '' }
    }
}
$csv = if ($devices.Count) {
    ($rows | ConvertTo-Csv -NoTypeInformation) -join "`r`n"
} else {
    'Device Name,Compliance State'
}

$snapshot = @{
    fetchedAt = [DateTimeOffset]::UtcNow.ToString('o')
    csv = $csv
} | ConvertTo-Json -Compress
Set-Content -LiteralPath $OutputPath -Value $snapshot -Encoding utf8NoBOM
Write-Host "Prepared an Intune snapshot with $($devices.Count) iPads."

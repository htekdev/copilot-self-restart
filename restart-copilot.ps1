param(
    [Parameter(Mandatory = $true)]
    [string]$Folder,

    [string]$SessionId
)

$resolvedFolder = (Resolve-Path -LiteralPath $Folder).Path
$configHome = if ($env:COPILOT_HOME) { $env:COPILOT_HOME } else { Join-Path $HOME '.copilot' }
$configPath = Join-Path $configHome 'config.json'

if (-not (Test-Path -LiteralPath $configHome)) {
    New-Item -ItemType Directory -Path $configHome -Force | Out-Null
}

$config = @{}
if (Test-Path -LiteralPath $configPath) {
    $config = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json -AsHashtable
    if ($null -eq $config) {
        $config = @{}
    }
}

$trustedFolders = @($config.trustedFolders)
if ($trustedFolders -notcontains $resolvedFolder) {
    $trustedFolders += $resolvedFolder
}
$config.trustedFolders = $trustedFolders
$config | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $configPath -Encoding utf8

$escapedFolder = $resolvedFolder.Replace("'", "''")
$resumeArg = if ([string]::IsNullOrWhiteSpace($SessionId)) {
    '' # No resume arg = new session
} else {
    "--resume=$SessionId"
}

# Wait is no longer needed here — the caller already killed the old session and waited
$command = "Set-Location -LiteralPath '$escapedFolder'; copilot --add-dir '$escapedFolder' --yolo --autopilot $resumeArg".Trim()

Start-Process -FilePath 'pwsh' -ArgumentList @('-NoExit', '-Command', $command) -WorkingDirectory $resolvedFolder | Out-Null

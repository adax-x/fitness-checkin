param(
    [string]$Message = ('Backup ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')),
    [switch]$LocalOnly
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try {
    $branch = git symbolic-ref --quiet --short HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Detached HEAD: switch to a working branch first.' }
    git add --all
    if ($LASTEXITCODE -ne 0) { throw 'Failed to stage changes.' }
    git diff --cached --quiet
    $diffCode = $LASTEXITCODE
    if ($diffCode -eq 1) {
        git commit -m $Message
        if ($LASTEXITCODE -ne 0) { throw 'Commit failed. Check the Git user configuration.' }
    } elseif ($diffCode -ne 0) {
        throw 'Failed to inspect staged changes.'
    } else {
        Write-Host 'No new changes to commit.'
    }
    if (-not $LocalOnly) {
        git push --set-upstream origin $branch
        if ($LASTEXITCODE -ne 0) { throw 'Local commit preserved; push failed. Check GitHub login and network, then run this script again.' }
    }
    git log -1 --oneline
    if ($LASTEXITCODE -ne 0) { throw 'Failed to read the latest commit.' }
} finally {
    Pop-Location
}

@echo off & cd /d "%~dp0" & powershell -NoProfile -ExecutionPolicy Bypass -Command "$src = Get-Content -LiteralPath '%~f0' -Raw; $marker = '#___PS' + 'BODY___'; $idx = $src.IndexOf($marker); & ([ScriptBlock]::Create($src.Substring($idx + $marker.Length)))" & exit /b
#___PSBODY___

$ErrorActionPreference = 'Continue'

function Invoke-Git {
    param(
        [Parameter(Mandatory = $true)][string[]]$GitArgs,
        [switch]$Quiet
    )
    if ($Quiet) {
        & git @GitArgs *> $null
    } else {
        & git @GitArgs 2>&1 | ForEach-Object { Write-Host "$_" }
    }
    return [int]$LASTEXITCODE
}

try {
    Write-Host ""
    Write-Host "====================================================================" -ForegroundColor Cyan
    Write-Host "  Explainee - Milestone Release Script (gemini-dev -> main)" -ForegroundColor Cyan
    Write-Host "====================================================================" -ForegroundColor Cyan
    Write-Host ""

    # 1. Verify git is installed
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        Write-Host "[ERROR] Git is not installed or not on your PATH." -ForegroundColor Red
        Write-Host "        Please install Git and try again."
        return
    }

    # 2. Verify current directory is the repository root
    if (-not (Test-Path ".git")) {
        Write-Host "[ERROR] This script must be run from the Explainee repository root." -ForegroundColor Red
        Write-Host "        Current directory: $(Get-Location)"
        return
    }

    # 3. Verify local gemini-dev branch exists
    if ((Invoke-Git -GitArgs @("show-ref", "--verify", "--quiet", "refs/heads/gemini-dev") -Quiet) -ne 0) {
        Write-Host "[ERROR] Local branch 'gemini-dev' does not exist." -ForegroundColor Red
        return
    }

    # 4. Check for uncommitted tracked/unignored changes
    $statusLines = & git status --porcelain
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Failed to inspect git status." -ForegroundColor Red
        return
    }
    if ($statusLines) {
        Write-Host "[WARNING] Uncommitted tracked or untracked changes detected:" -ForegroundColor Yellow
        Write-Host ""
        & git status --short
        Write-Host ""
        Write-Host "Aborting safely without switching branches." -ForegroundColor Yellow
        Write-Host "Please commit or stash your changes on gemini-dev first."
        return
    }

    # 5. Load prepared milestone commit message & Cargo.toml version automatically
    $milestoneMsg = ""
    if (Test-Path ".milestone-message") {
        $firstLine = Get-Content -LiteralPath ".milestone-message" -ErrorAction SilentlyContinue | Where-Object { $_.Trim() -ne "" } | Select-Object -First 1
        if ($firstLine) { $milestoneMsg = $firstLine.Trim() }
    }
    if (-not $milestoneMsg) {
        $lastSubject = (& git log -1 --pretty=%s gemini-dev 2>$null | Select-Object -First 1)
        if ($lastSubject) { $milestoneMsg = $lastSubject.Trim() }
    }
    if (-not $milestoneMsg) {
        $milestoneMsg = "Milestone release ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))"
    }

    $detectedVersion = ""
    if (Test-Path "src-tauri/Cargo.toml") {
        $cargoContent = Get-Content -LiteralPath "src-tauri/Cargo.toml" -Raw -ErrorAction SilentlyContinue
        if ($cargoContent -match '(?m)^version\s*=\s*"([0-9]+\.[0-9]+\.[0-9]+)"') {
            $detectedVersion = "v$($Matches[1])"
        }
    }

    Write-Host "Prepared milestone commit message:" -ForegroundColor White
    Write-Host "  $milestoneMsg" -ForegroundColor Green
    if ($detectedVersion) {
        Write-Host "Detected release version (from src-tauri/Cargo.toml):" -ForegroundColor White
        Write-Host "  $detectedVersion" -ForegroundColor Cyan
    }
    Write-Host ""

    # [1/6] Fetch origin
    Write-Host "[1/6] Fetching origin..." -ForegroundColor Cyan
    if ((Invoke-Git -GitArgs @("fetch", "origin")) -ne 0) {
        Write-Host "[ERROR] Failed to fetch from origin. Check your network or Git credentials." -ForegroundColor Red
        return
    }

    # [2/6] Ensure on gemini-dev and pushed to origin/gemini-dev
    Write-Host ""
    Write-Host "[2/6] Verifying gemini-dev is pushed to origin/gemini-dev..." -ForegroundColor Cyan
    if ((Invoke-Git -GitArgs @("checkout", "gemini-dev")) -ne 0) {
        Write-Host "[ERROR] Could not switch to gemini-dev." -ForegroundColor Red
        return
    }

    $trackedCount = (& git ls-files | Measure-Object).Count
    Write-Host "  Tracked files on gemini-dev: $trackedCount" -ForegroundColor DarkGray

    $hasRemoteDev = (Invoke-Git -GitArgs @("rev-parse", "--verify", "--quiet", "origin/gemini-dev") -Quiet) -eq 0
    if (-not $hasRemoteDev) {
        Write-Host "  origin/gemini-dev does not exist yet. Pushing gemini-dev to origin..."
        if ((Invoke-Git -GitArgs @("push", "-u", "origin", "gemini-dev")) -ne 0) {
            Write-Host "[ERROR] Failed to push gemini-dev to origin." -ForegroundColor Red
            return
        }
    } else {
        $localDev = (& git rev-parse gemini-dev).Trim()
        $remoteDev = (& git rev-parse origin/gemini-dev).Trim()
        if ($localDev -ne $remoteDev) {
            Write-Host "  Pushing latest gemini-dev commits to origin/gemini-dev..."
            if ((Invoke-Git -GitArgs @("push", "origin", "gemini-dev")) -ne 0) {
                Write-Host "[ERROR] Failed to push gemini-dev to origin/gemini-dev." -ForegroundColor Red
                return
            }
        } else {
            Write-Host "  gemini-dev is already up to date with origin/gemini-dev."
        }
    }

    # [3/6] Checkout main and fast-forward pull from origin/main
    Write-Host ""
    Write-Host "[3/6] Checking out main and fast-forwarding from origin/main..." -ForegroundColor Cyan
    if ((Invoke-Git -GitArgs @("checkout", "main")) -ne 0) {
        Write-Host "[ERROR] Could not switch to main. Returning to gemini-dev..." -ForegroundColor Red
        Invoke-Git -GitArgs @("checkout", "gemini-dev") -Quiet | Out-Null
        return
    }

    if ((Invoke-Git -GitArgs @("pull", "origin", "main", "--ff-only")) -ne 0) {
        Write-Host "[ERROR] Could not fast-forward main from origin/main." -ForegroundColor Red
        Write-Host "        Switching safely back to gemini-dev..."
        Invoke-Git -GitArgs @("checkout", "gemini-dev") -Quiet | Out-Null
        return
    }

    # [4/6] Merge gemini-dev into main (--no-ff)
    Write-Host ""
    Write-Host "[4/6] Merging gemini-dev into main (--no-ff)..." -ForegroundColor Cyan
    if ((Invoke-Git -GitArgs @("merge", "--no-ff", "gemini-dev", "-m", $milestoneMsg)) -ne 0) {
        Write-Host ""
        Write-Host "====================================================================" -ForegroundColor Red
        Write-Host "  [CONFLICT] A merge conflict occurred while merging into main." -ForegroundColor Red
        Write-Host "====================================================================" -ForegroundColor Red
        Write-Host ""
        Write-Host "Aborting merge and returning safely to gemini-dev..."
        Invoke-Git -GitArgs @("merge", "--abort") | Out-Null
        Invoke-Git -GitArgs @("checkout", "gemini-dev") | Out-Null
        Write-Host ""
        Write-Host "Recovery instructions:"
        Write-Host "  1. Run: git checkout gemini-dev"
        Write-Host "  2. Run: git merge origin/main"
        Write-Host "  3. Resolve any conflict markers in your editor and commit."
        Write-Host "  4. Run: git push origin gemini-dev"
        Write-Host "  5. Re-run merge-milestone.cmd"
        return
    }

    # [5/6] Push main to origin
    Write-Host ""
    Write-Host "[5/6] Pushing main to origin..." -ForegroundColor Cyan
    if ((Invoke-Git -GitArgs @("push", "origin", "main")) -ne 0) {
        Write-Host "[ERROR] Failed to push main to origin. Returning to gemini-dev..." -ForegroundColor Red
        Invoke-Git -GitArgs @("checkout", "gemini-dev") -Quiet | Out-Null
        return
    }

    # Automatic version tagging from src-tauri/Cargo.toml (with safe duplicate check)
    $versionTag = ""
    if ($detectedVersion) {
        $tagExists = (Invoke-Git -GitArgs @("rev-parse", "--verify", "--quiet", "refs/tags/$detectedVersion") -Quiet) -eq 0
        if ($tagExists) {
            Write-Host ""
            Write-Host "[NOTE] Tag '$detectedVersion' already exists. Enter a new tag (e.g. v0.5.1) or press Enter to skip:" -ForegroundColor Yellow
            $versionTag = (Read-Host ">").Trim()
        } else {
            Write-Host ""
            Write-Host "Automatically tagging release as '$detectedVersion' (from src-tauri/Cargo.toml)..." -ForegroundColor Cyan
            $versionTag = $detectedVersion
        }
    } else {
        Write-Host ""
        Write-Host "Optional: Enter a version tag to create and push (e.g. v0.5.0), or press Enter to skip:"
        $versionTag = (Read-Host ">").Trim()
    }
    if ($versionTag) {
        if ((Invoke-Git -GitArgs @("tag", "-a", $versionTag, "-m", $milestoneMsg)) -ne 0) {
            Write-Host "[WARNING] Could not create tag '$versionTag'. Continuing..." -ForegroundColor Yellow
        } else {
            if ((Invoke-Git -GitArgs @("push", "origin", $versionTag)) -ne 0) {
                Write-Host "[WARNING] Tag '$versionTag' created locally but failed to push to origin." -ForegroundColor Yellow
            } else {
                Write-Host "  Created and pushed tag '$versionTag'." -ForegroundColor Green
            }
        }
    }

    # [6/6] Switch cleanly back to gemini-dev
    Write-Host ""
    Write-Host "[6/6] Switching cleanly back to gemini-dev..." -ForegroundColor Cyan
    if ((Invoke-Git -GitArgs @("checkout", "gemini-dev")) -ne 0) {
        Write-Host "[WARNING] Could not switch back to gemini-dev automatically." -ForegroundColor Yellow
    }

    Write-Host ""
    Write-Host "====================================================================" -ForegroundColor Green
    Write-Host "  SUCCESS: Merged gemini-dev into main and pushed to origin/main!" -ForegroundColor Green
    Write-Host "  Milestone : $milestoneMsg" -ForegroundColor Green
    if ($versionTag) {
        Write-Host "  Tag       : $versionTag" -ForegroundColor Green
    }
    Write-Host "  Branch    : gemini-dev (ready for next milestone)" -ForegroundColor Green
    Write-Host "====================================================================" -ForegroundColor Green
}
catch {
    Write-Host ""
    Write-Host "[ERROR] Unexpected error: $($_.Exception.Message)" -ForegroundColor Red
    Invoke-Git -GitArgs @("checkout", "gemini-dev") -Quiet | Out-Null
}
finally {
    Write-Host ""
    Write-Host "Press Enter to close..." -NoNewline -ForegroundColor Gray
    [void](Read-Host)
}

@echo off
setlocal enabledelayedexpansion

echo.
echo ====================================================================
echo   Explainee — Milestone Release Script (gemini-dev -^> main)
echo ====================================================================
echo.

:: 1. Verify git is installed
where git >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Git is not installed or not on your PATH.
    echo         Please install Git and try again.
    echo.
    pause
    exit /b 1
)

:: 2. Verify current directory is the repository root
if not exist ".git" (
    echo [ERROR] This script must be run from the Explainee repository root.
    echo         Current directory: %CD%
    echo.
    pause
    exit /b 1
)

:: 3. Check for uncommitted tracked/unignored changes
set "DIRTY="
for /f "delims=" %%i in ('git status --porcelain') do set "DIRTY=%%i"
if defined DIRTY (
    echo [WARNING] Uncommitted tracked or untracked changes detected:
    echo.
    git status --short
    echo.
    echo Aborting safely without switching branches.
    echo Please commit or stash your changes on gemini-dev first.
    echo.
    pause
    exit /b 1
)

:: Confirm gemini-dev branch exists locally
git show-ref --verify --quiet refs/heads/gemini-dev
if errorlevel 1 (
    echo [ERROR] Local branch "gemini-dev" does not exist.
    echo.
    pause
    exit /b 1
)

:: 4. Load the prepared milestone commit message automatically (no user typing needed)
set "MILESTONE_MSG="
if exist ".milestone-message" (
    for /f "usebackq delims=" %%m in (".milestone-message") do (
        if not defined MILESTONE_MSG set "MILESTONE_MSG=%%m"
    )
)
if not defined MILESTONE_MSG (
    for /f "delims=" %%s in ('git log -1 --pretty^=%%s gemini-dev') do set "MILESTONE_MSG=%%s"
)
if not defined MILESTONE_MSG (
    for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm"') do set "DEFAULT_TS=%%t"
    set "MILESTONE_MSG=Milestone release (!DEFAULT_TS!)"
)

echo Prepared milestone commit message:
echo   !MILESTONE_MSG!
echo.

echo [1/6] Fetching origin...
git fetch origin
if errorlevel 1 (
    echo [ERROR] Failed to fetch from origin. Check your network/credentials.
    echo.
    pause
    exit /b 1
)

echo.
echo [2/6] Verifying gemini-dev is pushed to origin/gemini-dev...
git checkout gemini-dev
if errorlevel 1 (
    echo [ERROR] Could not switch to gemini-dev.
    echo.
    pause
    exit /b 1
)

git rev-parse --verify --quiet origin/gemini-dev >nul 2>&1
if errorlevel 1 (
    echo   origin/gemini-dev does not exist yet. Pushing gemini-dev to origin...
    git push -u origin gemini-dev
    if errorlevel 1 (
        echo [ERROR] Failed to push gemini-dev to origin.
        echo.
        pause
        exit /b 1
    )
) else (
    for /f %%a in ('git rev-parse gemini-dev') do set "LOCAL_DEV=%%a"
    for /f %%b in ('git rev-parse origin/gemini-dev') do set "REMOTE_DEV=%%b"
    if not "!LOCAL_DEV!"=="!REMOTE_DEV!" (
        echo   Local gemini-dev differs from origin/gemini-dev. Pushing gemini-dev...
        git push origin gemini-dev
        if errorlevel 1 (
            echo [ERROR] Failed to push gemini-dev to origin/gemini-dev.
            echo.
            pause
            exit /b 1
        )
    ) else (
        echo   gemini-dev is up to date with origin/gemini-dev.
    )
)

echo.
echo [3/6] Checking out main and fast-forwarding from origin/main...
git checkout main
if errorlevel 1 (
    echo [ERROR] Could not switch to main. Switching back to gemini-dev...
    git checkout gemini-dev >nul 2>&1
    echo.
    pause
    exit /b 1
)

git pull origin main --ff-only
if errorlevel 1 (
    echo [ERROR] Could not fast-forward main from origin/main.
    echo         Switching safely back to gemini-dev...
    git checkout gemini-dev >nul 2>&1
    echo.
    pause
    exit /b 1
)

echo.
echo [4/6] Merging gemini-dev into main (--no-ff)...
git merge --no-ff gemini-dev -m "!MILESTONE_MSG!"
if errorlevel 1 (
    echo.
    echo ====================================================================
    echo   [CONFLICT] A merge conflict occurred while merging into main.
    echo ====================================================================
    echo.
    echo Aborting merge and returning safely to gemini-dev...
    git merge --abort
    git checkout gemini-dev
    echo.
    echo Recovery instructions:
    echo   1. Run: git checkout gemini-dev
    echo   2. Run: git merge origin/main
    echo   3. Resolve any conflict markers in your editor and commit.
    echo   4. Run: git push origin gemini-dev
    echo   5. Re-run merge-milestone.cmd
    echo.
    pause
    exit /b 1
)

echo.
echo [5/6] Pushing main to origin...
git push origin main
if errorlevel 1 (
    echo [ERROR] Failed to push main to origin.
    echo         Switching back to gemini-dev...
    git checkout gemini-dev >nul 2>&1
    echo.
    pause
    exit /b 1
)

echo.
echo Optional: Enter a version tag to create and push (e.g. v0.1.0),
echo or press Enter to skip tagging:
set "VERSION_TAG="
set /p "VERSION_TAG=> "
if not "%VERSION_TAG%"=="" (
    git tag -a "%VERSION_TAG%" -m "!MILESTONE_MSG!"
    if errorlevel 1 (
        echo [WARNING] Could not create tag "%VERSION_TAG%". Continuing...
    ) else (
        git push origin "%VERSION_TAG%"
        if errorlevel 1 (
            echo [WARNING] Tag created locally but failed to push to origin.
        ) else (
            echo   Created and pushed tag "%VERSION_TAG%".
        )
    )
)

echo.
echo [6/6] Switching cleanly back to gemini-dev...
git checkout gemini-dev
if errorlevel 1 (
    echo [WARNING] Could not switch back to gemini-dev automatically.
)

echo.
echo ====================================================================
echo   SUCCESS: Merged gemini-dev into main and pushed to origin/main!
echo   Milestone : !MILESTONE_MSG!
if not "%VERSION_TAG%"=="" echo   Tag       : %VERSION_TAG%
echo   Branch    : gemini-dev (ready for next milestone)
echo ====================================================================
echo.
pause
exit /b 0

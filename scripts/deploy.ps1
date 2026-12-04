$ErrorActionPreference = "Stop"

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$WebDir = Join-Path $RepoRoot "web"
$ServerDir = Join-Path $RepoRoot "server"
$StagingRoot = Join-Path $RepoRoot "dist-staging"
$StagingApp = Join-Path $StagingRoot "family-dashboard"

Write-Host "==> 1. Building frontend (web/dist)..." -ForegroundColor Cyan
Push-Location $WebDir
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) {
        throw "Frontend build failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

Write-Host "==> 2. Preparing clean staging folder at $StagingApp..." -ForegroundColor Cyan
if (Test-Path $StagingApp) {
    Remove-Item -Recurse -Force $StagingApp
}
$StagingServer = Join-Path $StagingApp "server"
$StagingWebDist = Join-Path $StagingApp "web\dist"
New-Item -ItemType Directory -Force -Path $StagingServer | Out-Null
New-Item -ItemType Directory -Force -Path $StagingWebDist | Out-Null

# Copy server files excluding node_modules, .env, users.json, and tests
$ServerFiles = @("index.js", "config.js", "package.json", "package-lock.json", ".env.example")
foreach ($file in $ServerFiles) {
    $src = Join-Path $ServerDir $file
    if (Test-Path $src) {
        Copy-Item $src -Destination (Join-Path $StagingServer $file) -Force
    }
}

$ServerDirs = @("routes", "middleware", "utils", "scripts")
foreach ($dir in $ServerDirs) {
    $srcDir = Join-Path $ServerDir $dir
    if (Test-Path $srcDir) {
        Copy-Item $srcDir -Destination (Join-Path $StagingServer $dir) -Recurse -Force
    }
}

# Copy built frontend dist
$BuiltDist = Join-Path $WebDir "dist"
Copy-Item (Join-Path $BuiltDist "*") -Destination $StagingWebDist -Recurse -Force

Write-Host "==> 3. Checking ADB device connection..." -ForegroundColor Cyan
$adbCmd = Get-Command adb -ErrorAction SilentlyContinue
if (-not $adbCmd) {
    throw "adb command not found in PATH. Install Android Platform Tools or add adb.exe to PATH."
}

$devicesOutput = & adb devices
$connected = $devicesOutput | Select-String -Pattern "\tdevice$"
if (-not $connected) {
    throw "No authorized ADB device found. Connect phone via USB and enable USB debugging."
}

Write-Host "==> 4. Pushing staging bundle to /sdcard/family-dashboard..." -ForegroundColor Cyan
& adb shell rm -rf /sdcard/family-dashboard
if ($LASTEXITCODE -ne 0) { throw "Failed to clean /sdcard/family-dashboard on device" }

& adb push $StagingApp /sdcard/family-dashboard
if ($LASTEXITCODE -ne 0) { throw "adb push failed" }

Write-Host ""
Write-Host "Deploy bundle pushed to /sdcard/family-dashboard!" -ForegroundColor Green
Write-Host "Next steps inside Termux on your Android phone:"
Write-Host "  rm -rf ~/family-dashboard && cp -r ~/storage/shared/family-dashboard ~/family-dashboard"
Write-Host "  cd ~/family-dashboard/server && npm install --omit=dev"
Write-Host "  cp .env.example .env   # then edit HOST=100.126.139.91, MEDIA_ROOT, SESSION_SECRET"
Write-Host "  node scripts/add-user.js <nama> admin"
Write-Host "  termux-wake-lock && tmux new -s media 'HOST=100.126.139.91 node index.js'"

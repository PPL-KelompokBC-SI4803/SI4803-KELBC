# ==============================================================================
#   VaxChain ID - Eksekusi Otomasi Pengujian Katalon Studio PowerShell
#   SI4803 Kelompok B-C
# ==============================================================================

param (
    [string]$Mode = "gui", # "gui", "console", "headless"
    [string]$TestSuite = "Test Suites/TS_Sprint1_Regression"
)

$katalonHome = "C:\Users\Aron Siregar\.katalon\packages\KS-11.1.2"
$katalonExe  = Join-Path $katalonHome "katalon.exe"
$kataloncExe = Join-Path $katalonHome "katalonc.exe"
$projectPrj  = Join-Path $PSScriptRoot "katalon\VaxChain-Testing.prj"
$reportDir   = Join-Path $PSScriptRoot "katalon\Reports"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "   VaxChain ID - Katalon Studio Automation Runner" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Target Proyek : $projectPrj" -ForegroundColor Yellow

if (-not (Test-Path $projectPrj)) {
    Write-Error "File proyek Katalon tidak ditemukan di: $projectPrj"
    exit 1
}

switch ($Mode.ToLower()) {
    "gui" {
        Write-Host "[INFO] Membuka Katalon Studio GUI..." -ForegroundColor Green
        if (Test-Path $katalonExe) {
            Start-Process -FilePath $katalonExe
            Write-Host "Katalon Studio telah dibuka. Di Katalon Studio:" -ForegroundColor Yellow
            Write-Host "1. Klik 'File' > 'Open Project'" -ForegroundColor Yellow
            Write-Host "2. Pilih file: $projectPrj" -ForegroundColor Yellow
        } else {
            Write-Warning "Binary katalon.exe tidak ditemukan di $katalonExe"
        }
    }
    "headless" {
        Write-Host "[INFO] Menjalankan Test Suite '$TestSuite' dalam mode Headless..." -ForegroundColor Green
        if (Test-Path $kataloncExe) {
            & $kataloncExe -noSplash -runMode=console -projectPath="$projectPrj" -retry=0 -testSuitePath="$TestSuite" -browserType="Chrome (headless)" -reportFolder="$reportDir"
        } else {
            Write-Warning "Binary katalonc.exe tidak ditemukan di $kataloncExe"
        }
    }
    "console" {
        Write-Host "[INFO] Menjalankan Test Suite '$TestSuite' dalam browser Chrome..." -ForegroundColor Green
        if (Test-Path $kataloncExe) {
            & $kataloncExe -noSplash -runMode=console -projectPath="$projectPrj" -retry=0 -testSuitePath="$TestSuite" -browserType="Chrome" -reportFolder="$reportDir"
        } else {
            Write-Warning "Binary katalonc.exe tidak ditemukan di $kataloncExe"
        }
    }
    default {
        Write-Host "Mode tidak dikenal. Gunakan: -Mode [gui | console | headless]" -ForegroundColor Red
    }
}

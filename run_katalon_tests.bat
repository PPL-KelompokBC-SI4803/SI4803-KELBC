@echo off
setlocal enabledelayedexpansion

echo ==============================================================================
echo   VaxChain ID - Eksekusi Otomasi Pengujian Katalon Studio CLI
echo   SI4803 Kelompok B-C (Proyek Perangkat Lunak)
echo ==============================================================================
echo.

set "KATALONC_PATH=C:\Users\Aron Siregar\.katalon\packages\KS-11.1.2\katalonc.exe"
set "KATALON_GUI_PATH=C:\Users\Aron Siregar\.katalon\packages\KS-11.1.2\katalon.exe"
set "PROJECT_DIR=%~dp0katalon"
set "PROJECT_FILE=%PROJECT_DIR%\VaxChain-Testing.prj"
set "REPORT_DIR=%PROJECT_DIR%\Reports"

if not exist "!PROJECT_FILE!" (
    echo [ERROR] File proyek Katalon tidak ditemukan di: !PROJECT_FILE!
    pause
    exit /b 1
)

echo [INFO] Path Proyek : !PROJECT_FILE!
echo.
echo Pilih Mode Eksekusi:
echo   [1] Jalankan Test Suite Sprint 1 (Headless Chrome via katalonc CLI)
echo   [2] Jalankan Test Suite Sprint 1 (Chrome Browser Terbuka via CLI)
echo   [3] Buka Katalon Studio GUI (Buka Workspace Proyek)
echo   [4] Keluar
echo.
set /p CHOICE="Pilihan Anda (1/2/3/4) [default: 1]: "

if "%CHOICE%"=="" set CHOICE=1

if "%CHOICE%"=="1" (
    echo.
    echo [INFO] Menjalankan Test Suite Sprint 1 (Headless)...
    if not exist "!KATALONC_PATH!" (
        echo [WARN] katalonc.exe tidak ditemukan di: !KATALONC_PATH!
        echo Pastikan path terpasang atau buka via Katalon GUI (Pilihan 3).
        pause
        exit /b 1
    )
    "!KATALONC_PATH!" -noSplash -runMode=console -projectPath="!PROJECT_FILE!" -retry=0 -testSuitePath="Test Suites/TS_Sprint1_Regression" -browserType="Chrome (headless)" -reportFolder="!REPORT_DIR!"
) else if "%CHOICE%"=="2" (
    echo.
    echo [INFO] Menjalankan Test Suite Sprint 1 (Chrome Terbuka)...
    if not exist "!KATALONC_PATH!" (
        echo [WARN] katalonc.exe tidak ditemukan di: !KATALONC_PATH!
        pause
        exit /b 1
    )
    "!KATALONC_PATH!" -noSplash -runMode=console -projectPath="!PROJECT_FILE!" -retry=0 -testSuitePath="Test Suites/TS_Sprint1_Regression" -browserType="Chrome" -reportFolder="!REPORT_DIR!"
) else if "%CHOICE%"=="3" (
    echo.
    echo [INFO] Membuka Katalon Studio GUI...
    if not exist "!KATALON_GUI_PATH!" (
        echo [WARN] katalon.exe tidak ditemukan di: !KATALON_GUI_PATH!
        pause
        exit /b 1
    )
    start "" "!KATALON_GUI_PATH!"
    echo Katalon Studio sedang dibuka. Silakan pilih menu File ^> Open Project dan buka:
    echo !PROJECT_FILE!
) else (
    echo Selesai.
)

endlocal

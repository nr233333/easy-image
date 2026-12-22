@echo off
setlocal
set "PYTHONUTF8=1"
set "HIP_VISIBLE_DEVICES=1"
cd /d "%~dp0"

set "PY="
set "PY_ARGS="
set "PY_DIR=%~dp0python"

if exist "%~dp0ComfyUI\.venv\Scripts\python.exe" set "PY=%~dp0ComfyUI\.venv\Scripts\python.exe"
if defined PY goto have_python
if exist "%PY_DIR%\python.exe" set "PY=%PY_DIR%\python.exe"
if defined PY goto have_python

python -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if not errorlevel 1 (
  set "PY=python"
  goto have_python
)
py -3 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if not errorlevel 1 (
  set "PY=py"
  set "PY_ARGS=-3"
  goto have_python
)

echo [Easy Image] 未找到可用的 Python 3 环境。
set "ANS="
set /p "ANS=是否下载便携版 Python 3.12 到本目录 python\ ？[y/N] "
if /i not "%ANS%"=="y" (
  echo 已取消。可手动安装 Python 3.10+：https://www.python.org/downloads/
  pause
  exit /b 1
)
call :install_portable
if errorlevel 1 (
  pause
  exit /b 1
)
set "PY=%PY_DIR%\python.exe"
set "PY_ARGS="

:have_python
if not exist "%~dp0ComfyUI\main.py" (
  echo [Easy Image] 未检测到 ComfyUI（ComfyUI\main.py 不存在），将以离线模式启动面板。
  goto start_panel
)
if not exist "%~dp0ComfyUI\.venv\Scripts\python.exe" (
  echo [Easy Image] 检测到 ComfyUI，但缺少 ComfyUI\.venv\Scripts\python.exe，无法自动启动，面板将以离线模式启动。
  goto start_panel
)
netstat -ano -p TCP | findstr /R /C:":8188 .*LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo [Easy Image] ComfyUI 已在运行：http://127.0.0.1:8188
  goto start_panel
)
echo [Easy Image] 正在启动 ComfyUI（首次加载可能需要一些时间）...
start "ComfyUI" /min /d "%~dp0ComfyUI" "%~dp0ComfyUI\.venv\Scripts\python.exe" main.py
call :wait_port 8188 180
if errorlevel 1 (
  echo [Easy Image] ComfyUI 启动失败或超时，请查看最小化的 ComfyUI 窗口；面板仍会启动。
  goto start_panel
)
echo [Easy Image] ComfyUI 启动成功：http://127.0.0.1:8188

:start_panel
echo [Easy Image] 正在启动面板...
"%PY%" %PY_ARGS% "%~dp0panel\server.py" --open %*
if errorlevel 1 echo [Easy Image] 面板启动失败或异常退出，请查看上面的错误信息。
pause
exit /b 0

:wait_port
set "WAIT_PORT=%~1"
set "WAIT_SEC=%~2"
:wait_port_loop
netstat -ano -p TCP | findstr /R /C:":%WAIT_PORT% .*LISTENING" >nul 2>&1
if not errorlevel 1 exit /b 0
if %WAIT_SEC% LEQ 0 exit /b 1
set /a WAIT_SEC-=1
ping -n 2 127.0.0.1 >nul
goto wait_port_loop

:install_portable
echo [Easy Image] 正在下载便携版 Python 3.12 到 python\ ...
set "PY_URL=https://mirrors.huaweicloud.com/python/3.12.10/python-3.12.10-embed-amd64.zip"
set "PY_URL_BACKUP=https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip"
set "PY_ZIP=%~dp0temp\python-3.12.10-embed-amd64.zip"
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "CURL=%SystemRoot%\System32\curl.exe"
if not exist "%~dp0temp" mkdir "%~dp0temp"
if exist "%PY_ZIP%" del /q "%PY_ZIP%"
if exist "%CURL%" goto install_portable_curl
"%PS%" -NoProfile -Command "try { Invoke-WebRequest -Uri '%PY_URL%' -OutFile '%PY_ZIP%' -UseBasicParsing } catch { Invoke-WebRequest -Uri '%PY_URL_BACKUP%' -OutFile '%PY_ZIP%' -UseBasicParsing }"
if errorlevel 1 goto install_portable_fail
goto install_portable_extract
:install_portable_curl
"%CURL%" -fL --retry 2 --connect-timeout 20 --max-time 300 -o "%PY_ZIP%" "%PY_URL%"
if errorlevel 1 "%CURL%" -fL --retry 2 --connect-timeout 20 --max-time 300 -o "%PY_ZIP%" "%PY_URL_BACKUP%"
if errorlevel 1 goto install_portable_fail
:install_portable_extract
if exist "%PY_DIR%" rmdir /s /q "%PY_DIR%"
mkdir "%PY_DIR%"
"%PS%" -NoProfile -Command "Expand-Archive -LiteralPath '%PY_ZIP%' -DestinationPath '%PY_DIR%' -Force"
if not exist "%PY_DIR%\python.exe" goto install_portable_fail
del /q "%PY_ZIP%"
echo [Easy Image] 便携版 Python 安装成功：python\python.exe
exit /b 0
:install_portable_fail
if exist "%PY_ZIP%" del /q "%PY_ZIP%"
echo [Easy Image] 便携版 Python 下载或解压失败，请检查网络后重试。
echo 也可以手动安装 Python 3.10+：https://www.python.org/downloads/
exit /b 1

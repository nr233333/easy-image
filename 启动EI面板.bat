@echo off
setlocal
set "PYTHONUTF8=1"
set "HIP_VISIBLE_DEVICES=1"
cd /d "%~dp0"

set "PY="
set "PY_ARGS="
if exist "%~dp0ComfyUI\.venv\Scripts\python.exe" set "PY=%~dp0ComfyUI\.venv\Scripts\python.exe"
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
echo 请先安装 ComfyUI（自带 .venv），或安装 Python 3.10+：https://www.python.org/downloads/
pause
exit /b 1

:have_python
rem ComfyUI 的 .venv 存在且 8188 未监听时，先在最小化窗口启动它
if not exist "%~dp0ComfyUI\.venv\Scripts\python.exe" goto start_panel
netstat -ano -p TCP | findstr /R /C:":8188 .*LISTENING" >nul 2>&1
if errorlevel 1 start "ComfyUI" /min /d "%~dp0ComfyUI" "%~dp0ComfyUI\.venv\Scripts\python.exe" main.py

:start_panel
"%PY%" %PY_ARGS% "%~dp0panel\server.py" --open %*
pause

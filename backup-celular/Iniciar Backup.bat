@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Backup Celular
set "PYEXE="
set "PYARG="
py -3 --version >nul 2>&1 && (set "PYEXE=py" & set "PYARG=-3")
if not defined PYEXE (python --version >nul 2>&1 && set "PYEXE=python")
if not defined PYEXE call :achar_python
if not defined PYEXE (
  echo Python nao encontrado. Instalando automaticamente, aguarde...
  winget install -e --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements
  call :achar_python
)
if not defined PYEXE (
  echo.
  echo Nao consegui instalar o Python sozinho.
  echo Instale em https://www.python.org/downloads/ marcando "Add Python to PATH"
  echo e depois abra este arquivo de novo.
  pause
  exit /b 1
)
"%PYEXE%" %PYARG% backup_celular.py %*
pause
exit /b 0

:achar_python
for %%V in (313 312 311 310) do (
  if not defined PYEXE if exist "%LOCALAPPDATA%\Programs\Python\Python%%V\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python%%V\python.exe"
)
exit /b 0

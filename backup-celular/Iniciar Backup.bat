@echo off
chcp 65001 >nul
cd /d "%~dp0"
python backup_celular.py %*
if errorlevel 9009 echo Python nao encontrado. Instale em https://www.python.org/downloads/ marcando "Add Python to PATH".
pause

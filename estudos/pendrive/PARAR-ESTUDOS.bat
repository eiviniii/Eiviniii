@echo off
rem Desliga o sistema antes de tirar o pendrive (evita corromper o banco de dados)
taskkill /im estudos.exe /f >nul 2>&1
echo Sistema desligado. Agora pode remover o pendrive com seguranca.
timeout /t 3 >nul

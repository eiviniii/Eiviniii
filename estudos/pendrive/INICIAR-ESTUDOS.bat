@echo off
title Estudos Pendrive
cd /d "%~dp0"
if not exist "%~dp0dados" mkdir "%~dp0dados"
start "Estudos Pendrive" /min "%~dp0programa\estudos.exe" -dados "%~dp0dados"

@echo off
rem Copia a extensao para o computador (o navegador perde a extensao se ela ficar so no pendrive)
set DEST=%LOCALAPPDATA%\EstudosPendrive\extensao
if not exist "%DEST%" mkdir "%DEST%"
xcopy "%~dp0extensao\*" "%DEST%\" /E /Y /Q >nul
echo.
echo  Extensao copiada para:
echo    %DEST%
echo.
echo  Agora, no navegador:
echo   CHROME: abra  chrome://extensions
echo   OPERA:  abra  opera://extensions
echo   1. Ligue o "Modo do desenvolvedor" (canto superior direito)
echo   2. Clique em "Carregar sem compactacao" / "Load unpacked"
echo   3. Escolha a pasta acima (ela ja foi aberta para voce)
echo.
echo  Para ATUALIZAR depois: rode este arquivo de novo e clique no botao
echo  de recarregar (seta circular) da extensao.
echo.
explorer "%DEST%"
echo %DEST%| clip
echo  (o caminho da pasta ja foi copiado - e so colar com Ctrl+V)
pause

# Vigia: a cada 4 segundos procura um pendrive com o sistema de estudos e o inicia.
while ($true) {
  try {
    $rodando = Get-Process -Name estudos -ErrorAction SilentlyContinue
    if (-not $rodando) {
      foreach ($d in Get-PSDrive -PSProvider FileSystem) {
        $marca = Join-Path $d.Root 'ESTUDOS-PENDRIVE.marca'
        $raiz = $d.Root
        if (-not (Test-Path $marca)) {
          # o sistema pode estar numa subpasta do pendrive
          $sub = Get-ChildItem -Path $d.Root -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'ESTUDOS-PENDRIVE.marca') } | Select-Object -First 1
          if ($sub) { $raiz = $sub.FullName } else { continue }
        }
        $exe = Join-Path $raiz 'programa\estudos.exe'
        if (Test-Path $exe) {
          Start-Process -FilePath $exe -ArgumentList @('-dados', "`"$(Join-Path $raiz 'dados')`"") -WindowStyle Minimized
          Start-Sleep -Seconds 10
          break
        }
      }
    }
  } catch {}
  Start-Sleep -Seconds 4
}

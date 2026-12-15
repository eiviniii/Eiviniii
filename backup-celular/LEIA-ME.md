# Backup Celular

Backup **local** do seu celular Android para um **pendrive** ou HD externo, feito pelo computador.
Sem nuvem e sem mensalidade. Depois de restaurar o celular de fábrica, você conecta de novo e ele
devolve tudo.

## 1. Instalar (só uma vez)

1. Baixe o programa:
   https://github.com/eiviniii/Eiviniii/archive/refs/heads/claude/optimistic-rubin-cfw5fc.zip
2. Extraia o ZIP e copie a pasta **`backup-celular`** para o **pendrive**.
   (Use um pendrive formatado em **exFAT**: no FAT32, vídeos acima de 4 GB não cabem.)
3. Pronto. Na primeira vez que abrir, ele **instala sozinho** o que precisa:
   o Python (pelo `winget` do Windows), os componentes de leitura de fotos e o `adb` do Google.
   Precisa de internet só nessa primeira vez.

## 2. No celular (Samsung S23 Ultra / One UI)

1. *Configurações > Sobre o telefone > Informações de software* e toque **7 vezes** em
   **Número de compilação** (libera as "Opções do desenvolvedor").
2. *Configurações > Opções do desenvolvedor* > ative **Depuração USB**.
3. Conecte o cabo, desbloqueie a tela e toque em **Permitir** em "Permitir depuração USB?"
   (marque "Sempre permitir neste computador").
4. Deixe a tela desbloqueada durante o processo.

## 3. Usar

Dê dois cliques em **`Iniciar Backup.bat`** (Mac/Linux: `python3 backup_celular.py`). Aparece o menu:

| Opção | O que faz |
|---|---|
| **1) Fazer backup** | Mostra quanto vai copiar e o **tempo estimado**, depois copia tudo com barra de progresso. Da 2ª vez em diante só copia o que é novo. Se o cabo soltar, rode de novo que ele continua. |
| **2) Restaurar** | Com o celular zerado: recadastra o Wi-Fi, reinstala os apps e devolve fotos e arquivos para os lugares originais, com a data certa. |
| **3) Assistente de senhas Wi-Fi** | Abre a tela de Wi-Fi do celular; para cada rede você mostra a senha (toque no olho + digital) **ou** o "Código QR" da rede, e o programa lê sozinho da tela. Só precisa fazer uma vez. |
| **4) Liberar espaço no celular** | Apaga do celular fotos/vídeos mais antigos que X meses **que já estão conferidos no backup**. Eles continuam no pendrive. |
| **5) Verificar backup** | Confere se nenhum arquivo do pendrive sumiu ou corrompeu; os com problema são copiados de novo no próximo backup. |
| **6) Galeria** | Abre `galeria.html` no navegador: todas as fotos por ano e mês, com miniaturas e 📍 link do mapa de onde foram tiradas. |
| **7) Modo automático** | Deixe aberto (ou use `Backup Automatico.bat`): **toda vez que conectar o celular, o backup começa sozinho**, sem perguntas. |

## O que fica salvo no pendrive

```
Backups/samsung SM-S918B (serial)/
  Fotos e Videos/2024/05 - Maio/2024-05-12 14.30.22 - IMG_....jpg   <- em ordem de data
  Arquivos/          Download, Documents, WhatsApp, áudios... (mesmas pastas do celular)
  Apps/              instaladores dos aplicativos
  Contatos/          contatos.vcf
  Mensagens e Chamadas/  chamadas.csv e sms.csv (se o celular permitir)
  Wi-Fi/             redes_wifi.csv (nomes e senhas das redes)
  Sistema/           configurações para consulta
  galeria.html       galeria de fotos para abrir no navegador
  indice_fotos.csv   planilha: data, câmera, latitude/longitude, link do mapa
  duplicadas.csv     fotos/vídeos repetidos (ex.: a mesma foto salva 2x no WhatsApp)
  logs/              o que deu errado em cada execução
```

- A data de cada foto é lida de **dentro dela** (EXIF), dos metadados do vídeo, ou do nome do arquivo.
  Por isso, mesmo depois de copiar e restaurar, a ordem continua certa.
- O histórico de chamadas/SMS e a lista antiga de contatos **acumulam**: se você fizer backup de um
  celular recém-zerado, nada do que já estava salvo é perdido.
- Nada é apagado do pendrive automaticamente: se você apagar uma foto do celular, ela continua no
  backup. Na restauração ele pergunta se você quer essas de volta.

## Ordem recomendada para restaurar

1. Celular zerado: faça a configuração inicial e entre na conta Google/Samsung.
2. Ative a depuração USB e rode **2) Restaurar**.
3. Ao terminar, **reinicie o celular** (a galeria reorganiza as fotos).
4. Só então abra o WhatsApp e escolha restaurar as conversas (ele acha o backup local que foi devolvido).
5. Importe os contatos: app Contatos > Gerenciar contatos > Importar > `contatos_backup.vcf` (pasta Download).

## Limites do Android (valem para qualquer programa)

- **Senhas de Wi-Fi:** o Android não entrega as senhas para o computador. Por isso existe o
  **assistente (opção 3)**, que lê a senha quando você a mostra na tela com a digital.
- **Senhas de sites e apps:** não dá para tirar do celular. Use o Samsung Pass ou o Gerenciador de
  Senhas do Google (gratuitos) — elas voltam ao entrar na conta.
- **Dados de dentro dos apps** (logins, progresso de jogos): os apps são reinstalados, mas deslogados.
- **SMS/chamadas:** o programa salva uma cópia quando o celular permite, mas não consegue devolver.

### Dica para Samsung: use junto o Smart Switch (gratuito)

O **Samsung Smart Switch para PC** (samsung.com/br/apps/smart-switch) também faz backup local, no
computador, e consegue o que o Android bloqueia para outros programas: **mensagens, histórico de
chamadas, configurações e tela inicial** (e, em geral, as redes Wi-Fi). A combinação ideal é:

- **Smart Switch** → configurações, mensagens e Wi-Fi;
- **Este programa** → fotos e vídeos **organizados por data**, galeria, arquivos, apps, liberar espaço.

## Opções avançadas

```
python backup_celular.py backup --destino "E:\OutraPasta"   # guardar em outro lugar
python backup_celular.py backup --sem-apps                   # não copiar aplicativos
```

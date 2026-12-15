# Backup Celular

Backup **local** do seu celular Android para um **pendrive** ou HD externo, feito pelo computador.
Sem nuvem e sem mensalidade. Depois de restaurar o celular de fábrica, você conecta de novo e ele
devolve tudo.

## O que ele salva

| Item | Backup | Restauração |
|---|---|---|
| **Fotos e vídeos** | Organizados em `Fotos e Videos/ANO/MÊS/`, com a data no nome do arquivo e a data do arquivo corrigida para quando a foto foi tirada. Gera `indice_fotos.csv` com data, câmera e localização (com link do mapa). | Voltam para as pastas originais (Câmera, Screenshots, WhatsApp...) com a data certa, então a galeria fica em ordem. |
| **Outros arquivos** (Download, Documentos, músicas, áudios, arquivos do WhatsApp...) | Pasta `Arquivos/`, mesma estrutura do celular, datas originais. | Voltam para o mesmo lugar. |
| **Conversas do WhatsApp** | O backup local do WhatsApp (`Databases/msgstore...`) é copiado junto. | Devolvido antes de você abrir o WhatsApp, que oferece restaurar as conversas. |
| **Aplicativos** | Os instaladores (APK) dos apps que você instalou. | Reinstalados automaticamente. *Logins de dentro dos apps não voltam.* |
| **Contatos** | `Contatos/contatos.vcf` | Colocado na pasta Download para você importar com 2 toques. |
| **Redes Wi-Fi** | Nomes das redes salvas em `Wi-Fi/redes_wifi.csv` | Redes recadastradas automaticamente (Android 11 ou mais novo). |
| **Configurações** | Cópia para consulta em `Sistema/` | Não são aplicadas (aplicar à força pode travar o celular). |

O backup é **incremental**: na primeira vez demora; nas próximas só copia o que é novo ou mudou.
Antes de começar ele mostra quanto vai copiar e o **tempo estimado**, e durante a cópia mostra o
progresso com o tempo que falta. Se você interromper (ou o cabo soltar), é só rodar de novo que ele
continua de onde parou.

## Limitações (impostas pelo Android, não pelo programa)

- **Senhas de Wi-Fi:** sem *root*, o Android não entrega as senhas para o computador. O programa salva
  os nomes das redes e você preenche a coluna `senha` da planilha `Wi-Fi/redes_wifi.csv` **uma única vez**
  (dá para abrir no Excel). As senhas ficam guardadas nos próximos backups. Para descobrir a senha de
  uma rede salva: *Configurações > Wi-Fi > toque na rede > Compartilhar* (mostra a senha / QR code).
- **Senhas de sites e apps:** nenhum programa consegue tirar isso do celular. Use o Gerenciador de
  Senhas do Google (é gratuito e não ocupa o espaço da conta) ou exporte em
  `passwords.google.com > Configurações > Exportar` e guarde o arquivo no pendrive
  *(atenção: esse arquivo tem as senhas em texto aberto)*.
- **Dados internos dos apps** (login, progresso de jogos, etc.) o Android não deixa copiar.
- **SMS:** instale um app como "SMS Backup & Restore" e configure para salvar na pasta Download do
  celular — o programa copia esse arquivo junto.
- Se o pendrive estiver formatado em **FAT32**, vídeos maiores que 4 GB não cabem. Formate em **exFAT**.

## Como instalar (uma vez só)

1. Instale o **Python 3** (https://www.python.org/downloads/). No Windows, marque
   **"Add Python to PATH"** na instalação.
2. Copie esta pasta `backup-celular` para o **pendrive**.
3. Baixe o **SDK Platform-Tools** do Google
   (https://developer.android.com/tools/releases/platform-tools), extraia e coloque a pasta
   `platform-tools` **dentro** da pasta `backup-celular`.
4. (Recomendado) Abra o terminal e rode `pip install -r requirements.txt` — serve para ler a data,
   câmera e GPS de dentro das fotos (inclusive .HEIC).

## No celular (toda vez que restaurar de fábrica)

1. *Configurações > Sobre o telefone > Informações do software* e toque 7 vezes em
   **Número de compilação** (ativa o modo desenvolvedor).
2. *Configurações > Opções do desenvolvedor* > ative **Depuração USB**.
3. Conecte o cabo e toque em **Permitir** quando aparecer "Permitir depuração USB?"
   (marque "Sempre permitir neste computador").
4. Deixe a tela desbloqueada durante o processo.

## Como usar

- **Windows:** dê dois cliques em `Iniciar Backup.bat`.
- **Mac/Linux:** `python3 backup_celular.py`

Aparece um menu: `1) Fazer backup` ou `2) Restaurar backup`.

Os backups ficam em `Backups/<Marca Modelo (serial)>/` ao lado do programa, ou seja, no próprio
pendrive. Para usar outro lugar: `python backup_celular.py backup --destino "E:\MeuBackup"`.
Para não copiar aplicativos: `--sem-apps`.

### Ordem recomendada para restaurar
1. Celular zerado: faça a configuração inicial **sem** restaurar nada da nuvem, entre na conta Google.
2. Ative a depuração USB (acima) e rode **Restaurar**.
3. Ao terminar, **reinicie o celular** (a galeria reorganiza as fotos).
4. Só então abra o WhatsApp e escolha restaurar as conversas.
5. Importe os contatos pelo arquivo `contatos_backup.vcf` da pasta Download.

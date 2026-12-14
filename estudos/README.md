# Estudos Pendrive

Sistema de estudos que roda direto do pendrive, alimentado por uma extensão do navegador (Chrome e Opera) que lê a plataforma de cursos (Pro 10 Concursos).

**Para usar:** baixe o repositório (Code → Download ZIP), copie a pasta `estudos/pendrive` para o pendrive e siga o `LEIA-ME.txt` que está dentro dela.

## O que faz

| Parte | Onde | O que faz |
|---|---|---|
| Programa | `pendrive/programa/estudos.exe` | Servidor local (http://localhost:8765) com banco SQLite em `pendrive/dados/`. Sem instalação. |
| Interface | abre no navegador | Painel (tempo hoje/total, sequência, questões, acertos/erros, % por matéria, tópicos com mais erros), Cursos (cronograma por semana e dia), Matérias, Pesquisa por conteúdo dos PDFs, Diário (o que estudou em cada dia), Vídeos offline, Professor IA (Gemini). |
| Extensão | `pendrive/extensao/` | Captura painel e cronograma, baixa apresentação/exercícios/mapa mental de cada aula, grava a videoaula da aba enquanto você assiste. |

## Como a extensão lê a plataforma

Não depende do HTML exato do site: procura rótulos ("Tempo de estudo", "Semana 1", "Segunda-feira", "Aula 01", "Prof.", "Materiais complementares"...). Quando algo não é reconhecido, o modo **Ensinar** grava o seletor do elemento clicado por site.

## Desenvolvimento

- Servidor: Go puro (`servidor/`), SQLite via `modernc.org/sqlite` (FTS5 para busca sem acentos), texto de PDF via `ledongthuc/pdf`. A interface (`servidor/web/`) vai embutida no executável.
- Compilar: `./compilar.sh` (Windows) ou `./compilar.sh todos` (também Linux/macOS).
- Extensão: Manifest V3, sem build. Gravação: `tabCapture` + documento offscreen + `MediaRecorder` (WebM enviado em pedaços ao servidor; a duração é gravada no cabeçalho ao final para o vídeo poder ser avançado).

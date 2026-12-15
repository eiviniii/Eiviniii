# Estudos Pendrive

Sistema de estudos que roda direto do pendrive, alimentado por uma extensão do navegador (Chrome e Opera) que lê a plataforma de cursos (Prodez Concursos — areadoaluno.prodezconcursos.com.br).

**Para usar:** baixe o repositório (Code → Download ZIP), copie a pasta `estudos/pendrive` para o pendrive e siga o `LEIA-ME.txt` que está dentro dela.

## O que faz

| Parte | Onde | O que faz |
|---|---|---|
| Programa | `pendrive/programa/estudos.exe` | Servidor local (http://localhost:8765) com banco SQLite em `pendrive/dados/`. Sem instalação. |
| Interface | abre no navegador | Painel (tempo hoje/total, sequência, questões, acertos/erros, % por matéria, tópicos com mais erros), Cursos (cronograma por semana e dia, % concluído, aulas acumuladas quando você pula um dia, horas que faltam na semana e no curso, previsão de término), Matérias, Pesquisa por conteúdo dos PDFs, Diário (o que estudou em cada dia), Vídeos offline, Professor IA (Gemini), **Questões** (listas de exercícios viram banco de questões com gabarito e tempo por questão), **Juntar matéria** (PDF único / texto para IA) **Edital** (análise com datas, vagas, etapas, TAF, salário destrinchado e **resumo em PDF** com as imagens do TAF tiradas do edital), **Resumos no meu estilo** (o aluno sobe modelos do jeito que gosta de estudar e a IA — Gemini grátis ou Claude pela API da Anthropic — recria os PDFs nesse estilo, em fila, com opção automática para os PDFs novos), **Meus materiais** (seus PDFs/Word/PowerPoint de fora do Prodez, com busca no conteúdo), **Anotações** (caderno por matéria com IA para organizar/resumir), **Flashcards** com repetição espaçada, **Revisões** de 1/7/30 dias das aulas e **revisão inteligente** (lembretes periódicos de assuntos antigos ou com muitos erros), **cronômetro Pomodoro** com meta diária, **Simulado** no formato do edital, **Evolução** (mapa de constância, nível/XP, conquistas), **Agenda** com exportação para o Google Agenda (.ics e links) e **sincronização automática** com o Google Agenda (OAuth: edital, aulas do dia com duração real e revisões), **tema personalizável** (cores, claro/escuro, fundo com imagem, cor por curso), **leitura automática do edital sem IA**, troca automática de modelo do Gemini, apagar/renomear matérias, cursos e aulas, e **backup** em .zip. |
| Extensão | `pendrive/extensao/` | Captura painel e cronograma, baixa apresentação/exercícios/mapa mental de cada aula (guarda os bytes que o visualizador do site carrega: fetch/XHR, `blob:`, PDF em base64 no JSON, abas de visualizador), importa os flashcards da plataforma, **modo análise** (anota cada flashcard estudado no site, a resposta e se acertou), abre cada aula do cronograma para ler a **duração real do vídeo** e baixar os PDFs ligados à aula, anotação rápida, resumo do dia grava a videoaula da aba enquanto você assiste e tem aba **Hoje** (saudação, aulas do dia, busca), **Foco** (Pomodoro que conta no estudo do dia e bloqueia sites que distraem), **Ajustes** (nome, cores, claro/escuro, avisos), menu do botão direito (anotar, flashcards e explicação com IA) e atalhos de teclado. |

## Como a extensão lê a plataforma

Não depende do HTML exato do site: procura rótulos ("Tempo de estudo", "Semana 1", "Segunda-feira", "Aula 01", "Prof.", "Materiais complementares"...). Quando algo não é reconhecido, o modo **Ensinar** grava o seletor do elemento clicado por site.

## Desenvolvimento

- Servidor: Go puro (`servidor/`), SQLite via `modernc.org/sqlite` (FTS5 para busca sem acentos), texto de PDF via `ledongthuc/pdf`. A interface (`servidor/web/`) vai embutida no executável.
- Texto dos PDFs: lido no navegador com pdf.js (embutido em `servidor/web/pdfjs`, licença Apache-2.0), muito melhor que a leitura em Go, que fica só como reserva imediata.
- Juntar PDFs: `pdfcpu`.
- Compilar: `./compilar.sh` (Windows) ou `./compilar.sh todos` (também Linux/macOS).
- Extensão: Manifest V3, sem build. Gravação: `tabCapture` + documento offscreen + `MediaRecorder` (WebM enviado em pedaços ao servidor; a duração é gravada no cabeçalho ao final para o vídeo poder ser avançado).

package main

// Funções extras: materiais próprios, anotações, flashcards com repetição espaçada,
// revisões das aulas (1, 7 e 30 dias), cronômetro de estudo e backup.

import (
	"archive/zip"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func registrarMeus(m *http.ServeMux) {
	m.HandleFunc("POST /api/arquivos/{id}", postEditarArquivo)

	m.HandleFunc("GET /api/notas", getNotas)
	m.HandleFunc("POST /api/notas", postNota)
	m.HandleFunc("DELETE /api/notas/{id}", delNota)
	m.HandleFunc("GET /api/notas/exportar", getExportarNotas)
	m.HandleFunc("POST /api/notas/ia", postNotaIA)

	m.HandleFunc("GET /api/flashcards", getFlashcards)
	m.HandleFunc("GET /api/flashcards/resumo", getResumoFlashcards)
	m.HandleFunc("POST /api/flashcards", postFlashcard)
	m.HandleFunc("DELETE /api/flashcards/{id}", delFlashcard)
	m.HandleFunc("POST /api/flashcards/{id}/revisar", postRevisarFlashcard)
	m.HandleFunc("POST /api/flashcards/gerar", postGerarFlashcards)

	m.HandleFunc("GET /api/revisoes", getRevisoes)
	m.HandleFunc("POST /api/revisoes", postRevisao)

	m.HandleFunc("POST /api/sessoes", postSessao)
	m.HandleFunc("GET /api/sessoes/resumo", getResumoSessoes)

	m.HandleFunc("GET /api/hoje", getHoje)
	m.HandleFunc("GET /api/backup", getBackup)
}

// ==================== MATERIAIS PRÓPRIOS ====================

// postEditarArquivo troca matéria, tipo, nome exibido e etiquetas de um arquivo (o arquivo no pendrive não muda de lugar).
func postEditarArquivo(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Materia string `json:"materia"`
		Tipo    string `json:"tipo"`
		Nome    string `json:"nome"`
		Tags    string `json:"tags"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	id := r.PathValue("id")
	var materia, tipo, nome string
	if err := db.QueryRow(`SELECT materia,tipo,nome FROM arquivos WHERE id=?`, id).Scan(&materia, &tipo, &nome); err != nil {
		falha(w, fmt.Errorf("arquivo não encontrado"), 404)
		return
	}
	if s := strings.TrimSpace(b.Materia); s != "" {
		materia = s
	}
	if s := strings.TrimSpace(b.Tipo); s != "" {
		tipo = s
	}
	if s := strings.TrimSpace(b.Nome); s != "" {
		nome = s
	}
	db.Exec(`UPDATE arquivos SET materia=?,tipo=?,nome=?,tags=? WHERE id=?`, materia, tipo, nome, strings.TrimSpace(b.Tags), id)
	db.Exec(`UPDATE arquivos_fts SET materia=?,nome=? WHERE rowid=?`, materia, nome, id)
	db.Exec(`UPDATE questoes SET materia=? WHERE arquivo_id=?`, materia, id)
	nq := 0
	if tipo == "Exercícios" {
		var tem int
		db.QueryRow(`SELECT COUNT(*) FROM questoes WHERE arquivo_id=?`, id).Scan(&tem)
		if tem == 0 {
			n, _ := strconv.ParseInt(id, 10, 64)
			nq, _ = extrairDoArquivo(n, false)
		}
	}
	responder(w, map[string]any{"ok": true, "questoes": nq})
}

// ==================== ANOTAÇÕES ====================

func getNotas(w http.ResponseWriter, r *http.Request) {
	q := `SELECT n.id, COALESCE(n.titulo,'') AS titulo, n.texto, COALESCE(n.materia,a.materia,'') AS materia,
		n.aula_id, a.titulo AS aula, COALESCE(n.fixada,0) AS fixada, n.criado_em,
		COALESCE(n.atualizado_em,n.criado_em) AS atualizado_em
		FROM anotacoes n LEFT JOIN aulas a ON a.id=n.aula_id WHERE 1=1`
	var args []any
	if m := r.URL.Query().Get("materia"); m != "" {
		q += ` AND COALESCE(n.materia,a.materia,'')=?`
		args = append(args, m)
	}
	if t := strings.TrimSpace(r.URL.Query().Get("q")); t != "" {
		q += ` AND (n.texto LIKE ? OR n.titulo LIKE ?)`
		args = append(args, "%"+t+"%", "%"+t+"%")
	}
	q += ` ORDER BY fixada DESC, atualizado_em DESC LIMIT 1000`
	l, err := linhas(db.Query(q, args...))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func postNota(w http.ResponseWriter, r *http.Request) {
	var b struct {
		ID      int64  `json:"id"`
		Titulo  string `json:"titulo"`
		Materia string `json:"materia"`
		Texto   string `json:"texto"`
		Fixada  bool   `json:"fixada"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	if strings.TrimSpace(b.Texto) == "" && strings.TrimSpace(b.Titulo) == "" {
		falha(w, fmt.Errorf("anotação vazia"), 400)
		return
	}
	fix := 0
	if b.Fixada {
		fix = 1
	}
	agora := time.Now().Format("2006-01-02 15:04:05")
	mat := strings.TrimSpace(b.Materia)
	if b.ID > 0 {
		_, err := db.Exec(`UPDATE anotacoes SET titulo=?,materia=NULLIF(?,''),texto=?,fixada=?,atualizado_em=? WHERE id=?`,
			strings.TrimSpace(b.Titulo), mat, b.Texto, fix, agora, b.ID)
		if err != nil {
			falha(w, err, 500)
			return
		}
		responder(w, map[string]any{"ok": true, "id": b.ID})
		return
	}
	res, err := db.Exec(`INSERT INTO anotacoes(titulo,materia,texto,fixada,criado_em,atualizado_em) VALUES(?,NULLIF(?,''),?,?,?,?)`,
		strings.TrimSpace(b.Titulo), mat, b.Texto, fix, agora, agora)
	if err != nil {
		falha(w, err, 500)
		return
	}
	id, _ := res.LastInsertId()
	responder(w, map[string]any{"ok": true, "id": id})
}

func delNota(w http.ResponseWriter, r *http.Request) {
	db.Exec(`DELETE FROM anotacoes WHERE id=?`, r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

// getExportarNotas baixa as anotações (de uma matéria ou todas) num .md, pronto para mandar para uma IA.
func getExportarNotas(w http.ResponseWriter, r *http.Request) {
	materia := r.URL.Query().Get("materia")
	q := `SELECT COALESCE(n.titulo,''), n.texto, COALESCE(n.materia,a.materia,'Sem matéria'), COALESCE(a.titulo,''), COALESCE(n.atualizado_em,n.criado_em)
		FROM anotacoes n LEFT JOIN aulas a ON a.id=n.aula_id`
	var args []any
	if materia != "" {
		q += ` WHERE COALESCE(n.materia,a.materia,'Sem matéria')=?`
		args = append(args, materia)
	}
	rows, err := db.Query(q+` ORDER BY 3, 5`, args...)
	if err != nil {
		falha(w, err, 500)
		return
	}
	defer rows.Close()
	var out strings.Builder
	titulo := "Minhas anotações"
	if materia != "" {
		titulo += " — " + materia
	}
	out.WriteString("# " + titulo + "\n\n")
	ultima := ""
	for rows.Next() {
		var t, texto, mat, aula, quando string
		rows.Scan(&t, &texto, &mat, &aula, &quando)
		if materia == "" && mat != ultima {
			out.WriteString("\n# " + mat + "\n\n")
			ultima = mat
		}
		cab := t
		if cab == "" {
			cab = aula
		}
		if cab == "" {
			cab = "Anotação"
		}
		out.WriteString("## " + cab + "\n")
		info := quando
		if aula != "" && aula != cab {
			info = "Aula: " + aula + " · " + quando
		}
		out.WriteString("_" + info + "_\n\n" + strings.TrimSpace(texto) + "\n\n")
	}
	nome := "anotacoes"
	if materia != "" {
		nome += " - " + nomeSeguro(materia)
	}
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	definirNomeDownload(w, nome+".md")
	io.WriteString(w, out.String())
}

var instrucoesNota = map[string]string{
	"organizar": `Reorganize as anotações de estudo abaixo (concurso público, Brasil) em Markdown limpo: títulos, tópicos curtos,
destaque em **negrito** as palavras-chave e as "pegadinhas" de prova. Corrija erros de português. Não invente conteúdo novo;
se algo estiver errado do ponto de vista técnico, marque com ⚠️ e explique em uma linha. Responda só com a anotação.`,
	"resumir": `Faça um resumo de revisão rápida (no máximo 15 tópicos) das anotações abaixo, em Markdown, para ler em 2 minutos antes da prova.
Destaque em **negrito** o que mais cai. Responda só com o resumo.`,
	"completar": `As anotações abaixo são de um estudante de concurso. Complete-as com o que estiver faltando de importante sobre o assunto
(conceitos, exceções, jurisprudência/lei quando couber), em Markdown, mantendo o texto original e marcando o que você acrescentou com ➕.`,
	"mnemonico": `Crie mnemônicos, macetes e associações fáceis de lembrar para o conteúdo abaixo (concurso público). Em Markdown, curto e direto.`,
}

func postNotaIA(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Texto string `json:"texto"`
		Acao  string `json:"acao"`
	}
	if err := lerJSON(r, &b); err != nil || strings.TrimSpace(b.Texto) == "" {
		falha(w, fmt.Errorf("escreva algo na anotação primeiro"), 400)
		return
	}
	inst, ok := instrucoesNota[b.Acao]
	if !ok {
		falha(w, fmt.Errorf("ação inválida"), 400)
		return
	}
	resp, err := chamarGemini(inst, []conteudoIA{{"user", []parteIA{{Text: cortar(b.Texto, 200000)}}}}, false, 120*time.Second)
	if err != nil {
		falha(w, err, 502)
		return
	}
	responder(w, map[string]any{"texto": strings.TrimSpace(resp)})
}

// ==================== FLASHCARDS (repetição espaçada) ====================

func getFlashcards(w http.ResponseWriter, r *http.Request) {
	q := `SELECT id,materia,frente,verso,origem,intervalo,repeticoes,proxima,acertos,erros FROM flashcards WHERE 1=1`
	var args []any
	if m := r.URL.Query().Get("materia"); m != "" {
		q += ` AND materia=?`
		args = append(args, m)
	}
	if r.URL.Query().Get("modo") == "hoje" {
		q += ` AND proxima<=date('now','localtime') ORDER BY proxima, random() LIMIT 300`
	} else {
		q += ` ORDER BY materia, criado_em DESC LIMIT 3000`
	}
	l, err := linhas(db.Query(q, args...))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func getResumoFlashcards(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT COALESCE(materia,'Sem matéria') AS materia, COUNT(*) AS total,
		SUM(proxima<=date('now','localtime')) AS hoje, SUM(repeticoes=0) AS novos,
		SUM(intervalo>=21) AS dominados FROM flashcards GROUP BY 1 ORDER BY 1`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func postFlashcard(w http.ResponseWriter, r *http.Request) {
	var b struct {
		ID      int64  `json:"id"`
		Materia string `json:"materia"`
		Frente  string `json:"frente"`
		Verso   string `json:"verso"`
		Origem  string `json:"origem"`
	}
	if err := lerJSON(r, &b); err != nil || strings.TrimSpace(b.Frente) == "" || strings.TrimSpace(b.Verso) == "" {
		falha(w, fmt.Errorf("preencha a frente e o verso"), 400)
		return
	}
	mat := strings.TrimSpace(b.Materia)
	if mat == "" {
		mat = "Sem matéria"
	}
	if b.ID > 0 {
		db.Exec(`UPDATE flashcards SET materia=?,frente=?,verso=? WHERE id=?`, mat, b.Frente, b.Verso, b.ID)
		responder(w, map[string]any{"ok": true, "id": b.ID})
		return
	}
	if b.Origem == "" {
		b.Origem = "manual"
	}
	var existe int64
	if db.QueryRow(`SELECT id FROM flashcards WHERE frente=? AND materia=?`, b.Frente, mat).Scan(&existe) == nil {
		responder(w, map[string]any{"ok": true, "id": existe, "duplicado": true})
		return
	}
	res, err := db.Exec(`INSERT INTO flashcards(materia,frente,verso,origem) VALUES(?,?,?,?)`, mat, b.Frente, b.Verso, b.Origem)
	if err != nil {
		falha(w, err, 500)
		return
	}
	id, _ := res.LastInsertId()
	responder(w, map[string]any{"ok": true, "id": id})
}

func delFlashcard(w http.ResponseWriter, r *http.Request) {
	db.Exec(`DELETE FROM flashcards WHERE id=?`, r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

// agendar aplica uma versão simplificada do SM-2 (o algoritmo do Anki).
// nota: 0 = errei, 1 = difícil, 2 = bom, 3 = fácil. Devolve o novo intervalo em dias.
func agendar(intervalo, repeticoes int, facilidade float64, nota int) (int, int, float64) {
	switch nota {
	case 0:
		return 0, 0, math.Max(1.3, facilidade-0.2)
	case 1:
		return max(1, int(math.Round(float64(intervalo)*1.2))), repeticoes + 1, math.Max(1.3, facilidade-0.15)
	}
	var novo int
	switch repeticoes {
	case 0:
		novo = 1
	case 1:
		novo = 3
	default:
		novo = int(math.Round(float64(max(intervalo, 1)) * facilidade))
	}
	if nota == 3 {
		facilidade += 0.15
		novo = int(math.Round(float64(novo)*1.3)) + 1
	}
	return min(novo, 365), repeticoes + 1, facilidade
}

func postRevisarFlashcard(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Nota int `json:"nota"`
	}
	lerJSON(r, &b)
	if b.Nota < 0 || b.Nota > 3 {
		falha(w, fmt.Errorf("nota inválida"), 400)
		return
	}
	id := r.PathValue("id")
	var intervalo, reps int
	var fac float64
	if err := db.QueryRow(`SELECT intervalo,repeticoes,facilidade FROM flashcards WHERE id=?`, id).Scan(&intervalo, &reps, &fac); err != nil {
		falha(w, fmt.Errorf("cartão não encontrado"), 404)
		return
	}
	intervalo, reps, fac = agendar(intervalo, reps, fac, b.Nota)
	proxima := time.Now().AddDate(0, 0, intervalo).Format("2006-01-02")
	acerto, erro := 1, 0
	if b.Nota == 0 {
		acerto, erro = 0, 1
	}
	db.Exec(`UPDATE flashcards SET intervalo=?,repeticoes=?,facilidade=?,proxima=?,acertos=acertos+?,erros=erros+? WHERE id=?`,
		intervalo, reps, fac, proxima, acerto, erro, id)
	responder(w, map[string]any{"ok": true, "intervalo": intervalo, "proxima": proxima})
}

const instrucaoFlashcards = `Você cria flashcards para concurso público (Brasil). A partir do material, crie cartões no estilo pergunta/resposta:
- frente: uma pergunta curta e objetiva (ou um conceito para definir, ou uma afirmação "Certo ou errado: ...")
- verso: a resposta direta em 1 a 3 frases; inclua o artigo de lei quando houver
Priorize o que mais cai em prova: conceitos, exceções, prazos, números, competências, pegadinhas.
Não repita cartões. Devolva SOMENTE um JSON: [{"frente":"...","verso":"..."}]`

func postGerarFlashcards(w http.ResponseWriter, r *http.Request) {
	var b struct {
		ArquivoID  int64  `json:"arquivo_id"`
		NotaID     int64  `json:"nota_id"`
		Texto      string `json:"texto"`
		Materia    string `json:"materia"`
		Quantidade int    `json:"quantidade"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	texto, materia, origem := b.Texto, strings.TrimSpace(b.Materia), "ia"
	if b.ArquivoID > 0 {
		var mat string
		db.QueryRow(`SELECT COALESCE(t.texto,''), f.materia FROM arquivos f LEFT JOIN arquivos_fts t ON t.rowid=f.id WHERE f.id=?`, b.ArquivoID).Scan(&texto, &mat)
		if materia == "" {
			materia = mat
		}
		origem = fmt.Sprintf("arquivo:%d", b.ArquivoID)
	} else if b.NotaID > 0 {
		var mat, tit string
		db.QueryRow(`SELECT COALESCE(n.titulo,''), n.texto, COALESCE(n.materia,a.materia,'') FROM anotacoes n LEFT JOIN aulas a ON a.id=n.aula_id WHERE n.id=?`, b.NotaID).Scan(&tit, &texto, &mat)
		texto = tit + "\n" + texto
		if materia == "" {
			materia = mat
		}
		origem = fmt.Sprintf("nota:%d", b.NotaID)
	}
	if strings.TrimSpace(texto) == "" {
		falha(w, fmt.Errorf("não há texto para criar os cartões (o PDF ainda está sendo lido ou é imagem)"), 400)
		return
	}
	if b.Quantidade <= 0 || b.Quantidade > 60 {
		b.Quantidade = 15
	}
	pedido := fmt.Sprintf("Crie %d flashcards.\n\nMATERIAL:\n%s", b.Quantidade, cortar(texto, 250000))
	resp, err := chamarGemini(instrucaoFlashcards, []conteudoIA{{"user", []parteIA{{Text: pedido}}}}, true, 180*time.Second)
	if err != nil {
		falha(w, err, 502)
		return
	}
	var cards []struct {
		Frente string `json:"frente"`
		Verso  string `json:"verso"`
	}
	if err := json.Unmarshal([]byte(limparJSON(resp)), &cards); err != nil {
		falha(w, fmt.Errorf("a IA respondeu num formato inesperado: %v", err), 502)
		return
	}
	if materia == "" {
		materia = "Sem matéria"
	}
	n := 0
	for _, c := range cards {
		if strings.TrimSpace(c.Frente) == "" || strings.TrimSpace(c.Verso) == "" {
			continue
		}
		var existe int
		if db.QueryRow(`SELECT 1 FROM flashcards WHERE frente=? AND materia=?`, c.Frente, materia).Scan(&existe) == nil {
			continue
		}
		if _, err := db.Exec(`INSERT INTO flashcards(materia,frente,verso,origem) VALUES(?,?,?,?)`, materia, c.Frente, c.Verso, origem); err == nil {
			n++
		}
	}
	responder(w, map[string]any{"ok": true, "criados": n, "materia": materia})
}

// ==================== REVISÕES DAS AULAS (1, 7 e 30 dias) ====================

// Para cada aula estudada, mostra só a revisão mais "atrasada" que está vencida;
// fazê-la conta também as etapas anteriores.
const sqlRevisoesVencidas = `SELECT a.id AS aula_id, a.titulo, a.materia, a.professor, a.curso_id, a.semana,
	date(a.estudada_em) AS estudada, MAX(e.etapa) AS etapa
	FROM aulas a, (SELECT 1 AS etapa UNION ALL SELECT 7 UNION ALL SELECT 30) e
	WHERE a.estudada_em IS NOT NULL
	  AND date(a.estudada_em, '+' || e.etapa || ' day') <= date('now','localtime')
	  AND NOT EXISTS (SELECT 1 FROM revisoes r WHERE r.aula_id=a.id AND r.etapa>=e.etapa)
	GROUP BY a.id ORDER BY estudada`

func getRevisoes(w http.ResponseWriter, r *http.Request) {
	vencidas, err := linhas(db.Query(sqlRevisoesVencidas))
	if err != nil {
		falha(w, err, 500)
		return
	}
	proximas, _ := linhas(db.Query(`SELECT date(a.estudada_em, '+' || e.etapa || ' day') AS data, COUNT(*) AS aulas
		FROM aulas a, (SELECT 1 AS etapa UNION ALL SELECT 7 UNION ALL SELECT 30) e
		WHERE a.estudada_em IS NOT NULL
		  AND date(a.estudada_em, '+' || e.etapa || ' day') > date('now','localtime')
		  AND date(a.estudada_em, '+' || e.etapa || ' day') <= date('now','localtime','+14 day')
		  AND NOT EXISTS (SELECT 1 FROM revisoes r WHERE r.aula_id=a.id AND r.etapa>=e.etapa)
		GROUP BY 1 ORDER BY 1`))
	feitas, _ := linhas(db.Query(`SELECT r.etapa, r.feita_em, a.titulo, a.materia FROM revisoes r JOIN aulas a ON a.id=r.aula_id
		ORDER BY r.feita_em DESC LIMIT 20`))
	responder(w, map[string]any{"vencidas": vencidas, "proximas": proximas, "feitas": feitas})
}

func postRevisao(w http.ResponseWriter, r *http.Request) {
	var b struct {
		AulaID int64 `json:"aula_id"`
		Etapa  int   `json:"etapa"`
	}
	if err := lerJSON(r, &b); err != nil || b.AulaID == 0 {
		falha(w, fmt.Errorf("aula inválida"), 400)
		return
	}
	for _, e := range []int{1, 7, 30} {
		if e <= b.Etapa {
			db.Exec(`INSERT OR IGNORE INTO revisoes(aula_id,etapa) VALUES(?,?)`, b.AulaID, e)
		}
	}
	responder(w, map[string]any{"ok": true})
}

// ==================== CRONÔMETRO / POMODORO ====================

func postSessao(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Materia string `json:"materia"`
		Minutos int    `json:"minutos"`
		Inicio  string `json:"inicio"`
		Tipo    string `json:"tipo"`
	}
	if err := lerJSON(r, &b); err != nil || b.Minutos <= 0 || b.Minutos > 24*60 {
		falha(w, fmt.Errorf("sessão inválida"), 400)
		return
	}
	if _, err := time.Parse("2006-01-02 15:04:05", b.Inicio); err != nil {
		b.Inicio = time.Now().Add(-time.Duration(b.Minutos) * time.Minute).Format("2006-01-02 15:04:05")
	}
	if strings.TrimSpace(b.Materia) == "" {
		b.Materia = "Geral"
	}
	if b.Tipo == "" {
		b.Tipo = "foco"
	}
	db.Exec(`INSERT INTO sessoes(materia,minutos,inicio,tipo) VALUES(?,?,?,?)`, strings.TrimSpace(b.Materia), b.Minutos, b.Inicio, b.Tipo)
	responder(w, map[string]any{"ok": true})
}

func getResumoSessoes(w http.ResponseWriter, r *http.Request) {
	dias, _ := linhas(db.Query(`SELECT date(inicio) AS data, SUM(minutos) AS minutos FROM sessoes
		WHERE date(inicio) >= date('now','localtime','-29 day') GROUP BY 1 ORDER BY 1`))
	mats, _ := linhas(db.Query(`SELECT materia, SUM(minutos) AS minutos FROM sessoes
		WHERE date(inicio) >= date('now','localtime','-29 day') GROUP BY 1 ORDER BY 2 DESC`))
	var hojeMin, semana int
	db.QueryRow(`SELECT COALESCE(SUM(minutos),0) FROM sessoes WHERE date(inicio)=date('now','localtime')`).Scan(&hojeMin)
	db.QueryRow(`SELECT COALESCE(SUM(minutos),0) FROM sessoes WHERE date(inicio)>=date('now','localtime','-6 day')`).Scan(&semana)
	responder(w, map[string]any{"dias": dias, "materias": mats, "hoje": hojeMin, "semana": semana, "meta": atoi(getConfig("meta_minutos"))})
}

// ==================== "PARA HOJE" (cartão do painel) ====================

func getHoje(w http.ResponseWriter, r *http.Request) {
	var revisoes, cards, erradas, minutos int
	db.QueryRow(`SELECT COUNT(*) FROM (` + sqlRevisoesVencidas + `)`).Scan(&revisoes)
	db.QueryRow(`SELECT COUNT(*) FROM flashcards WHERE proxima<=date('now','localtime')`).Scan(&cards)
	db.QueryRow(`SELECT COUNT(*) FROM questoes q WHERE (SELECT correta FROM respostas WHERE questao_id=q.id ORDER BY id DESC LIMIT 1)=0`).Scan(&erradas)
	db.QueryRow(`SELECT COALESCE(SUM(minutos),0) FROM sessoes WHERE date(inicio)=date('now','localtime')`).Scan(&minutos)
	// próximas datas dos editais analisados pela IA
	eventos, _ := linhas(db.Query(`SELECT e.id AS edital_id, COALESCE(json_extract(COALESCE(e.analise,e.analise_local),'$.concurso'), e.nome) AS concurso,
		json_extract(j.value,'$.evento') AS evento, json_extract(j.value,'$.data') AS data
		FROM editais e, json_each(CASE WHEN json_valid(COALESCE(e.analise,e.analise_local)) THEN COALESCE(e.analise,e.analise_local) ELSE '{}' END, '$.cronograma') j
		WHERE json_extract(j.value,'$.data') >= date('now','localtime')
		ORDER BY data LIMIT 4`))
	// próximas aulas do cronograma ainda não estudadas
	proximas, _ := linhas(db.Query(`SELECT a.id,a.titulo,a.materia,a.semana,a.dia,a.curso_id FROM aulas a
		WHERE a.estudada_em IS NULL AND COALESCE(a.concluida,0)=0 AND COALESCE(a.semana,0)>0
		ORDER BY a.curso_id, a.semana,
		 CASE a.dia WHEN 'Segunda' THEN 1 WHEN 'Terça' THEN 2 WHEN 'Quarta' THEN 3 WHEN 'Quinta' THEN 4 WHEN 'Sexta' THEN 5 ELSE 6 END,
		 a.ordem LIMIT 5`))
	responder(w, map[string]any{"revisoes": revisoes, "flashcards": cards, "sugestoes": len(calcularSugestoes()), "questoes_erradas": erradas,
		"minutos": minutos, "meta": atoi(getConfig("meta_minutos")), "eventos": eventos, "proximas_aulas": proximas})
}

// ==================== BACKUP ====================

// getBackup gera um .zip com tudo do pendrive (banco + materiais; vídeos só se pedir).
// O banco é copiado com VACUUM INTO, que dá uma cópia íntegra mesmo com o programa aberto.
func getBackup(w http.ResponseWriter, r *http.Request) {
	comVideos := r.URL.Query().Get("videos") == "1"
	copia := filepath.Join(dadosDir, "tmp", fmt.Sprintf("backup-%d.db", time.Now().UnixNano()))
	if _, err := db.Exec(`VACUUM INTO ?`, copia); err != nil {
		falha(w, err, 500)
		return
	}
	defer os.Remove(copia)

	w.Header().Set("Content-Type", "application/zip")
	definirNomeDownload(w, "estudos-backup-"+time.Now().Format("2006-01-02")+".zip")
	z := zip.NewWriter(w)
	defer z.Close()
	adicionar := func(caminho, nome string, comprimir bool) {
		f, err := os.Open(caminho)
		if err != nil {
			return
		}
		defer f.Close()
		st, _ := f.Stat()
		cab := &zip.FileHeader{Name: nome, Method: zip.Store, Modified: st.ModTime()}
		if comprimir {
			cab.Method = zip.Deflate
		}
		dst, err := z.CreateHeader(cab)
		if err != nil {
			return
		}
		io.Copy(dst, f)
	}
	adicionar(copia, "dados/estudos.db", true)
	filepath.WalkDir(dadosDir, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(dadosDir, p)
		rel = filepath.ToSlash(rel)
		if d.IsDir() {
			if rel == "tmp" || (!comVideos && rel == "videos") {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasPrefix(rel, "estudos.db") { // o banco já entrou pela cópia íntegra
			return nil
		}
		ext := strings.ToLower(filepath.Ext(rel))
		comprimir := ext == ".txt" || ext == ".md" || ext == ".json" || ext == ".html" || ext == ".csv"
		adicionar(p, "dados/"+rel, comprimir)
		return nil
	})
}

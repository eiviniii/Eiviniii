package main

// Novidades da versão 1.5:
//   - duração REAL das aulas (a extensão abre cada aula e lê o vídeo) e ligação dos PDFs à aula
//   - modo "análise" dos flashcards do Prodez: você estuda lá, a extensão vai anotando aqui
//   - tema/cores personalizáveis (geral e por curso)

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func registrarV15(m *http.ServeMux) {
	m.HandleFunc("POST /api/aula/duracao", postDuracaoAula)
	m.HandleFunc("GET /api/aulas/visitadas", getAulasVisitadas)
	m.HandleFunc("POST /api/flashcards/observado", postFlashcardObservado)
	m.HandleFunc("GET /api/flashcards/estudo", getEstudoFlashcards)
	m.HandleFunc("GET /api/tema", getTema)
	m.HandleFunc("POST /api/tema", postTema)
	m.HandleFunc("POST /api/cursos/{id}/cor", postCorCurso)
}

const esquemaV15 = `
CREATE TABLE IF NOT EXISTS flashcards_estudo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  flashcard_id INTEGER REFERENCES flashcards(id) ON DELETE SET NULL,
  materia TEXT, assunto TEXT, frente TEXT, escolhida TEXT, correta TEXT,
  acertou INTEGER,            -- 1 acertou, 0 errou, NULL = só viu a resposta
  segundos INTEGER DEFAULT 0,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS flashcards_estudo_data ON flashcards_estudo(criado_em);`

// ==================== duração real das aulas ====================

func postDuracaoAula(w http.ResponseWriter, r *http.Request) {
	var b struct {
		URL          string `json:"url"`
		Titulo       string `json:"titulo"`        // como está no cronograma
		TituloPagina string `json:"titulo_pagina"` // como aparece na página da aula
		Materia      string `json:"materia"`
		CursoURL     string `json:"curso_url"`
		Minutos      int    `json:"minutos"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	id, mat, tit, sem := aulaPorTitulo(b.Titulo, b.CursoURL)
	if id == 0 {
		id, mat, tit, sem = aulaPorURL(b.URL)
	}
	if id == 0 && b.TituloPagina != "" {
		id, mat, tit, sem = aulaPorTitulo(b.TituloPagina, b.CursoURL)
	}
	if id == 0 {
		responder(w, map[string]any{"encontrada": false})
		return
	}
	if m := strings.TrimSpace(b.Materia); m != "" && !strings.EqualFold(m, "Conhecimentos Específicos") {
		mat = m
	}
	if b.Minutos > 0 && b.Minutos <= 600 {
		db.Exec(`UPDATE aulas SET duracao_min=?, duracao_real=1 WHERE id=?`, b.Minutos, id)
	}
	if b.URL != "" {
		db.Exec(`UPDATE aulas SET url=? WHERE id=?`, b.URL, id)
	}
	if mat != "" {
		db.Exec(`UPDATE aulas SET materia=? WHERE id=?`, mat, id)
	}
	db.Exec(`UPDATE aulas SET visitada_em=datetime('now','localtime') WHERE id=?`, id)
	responder(w, map[string]any{"encontrada": true, "id": id, "materia": mat, "titulo": tit, "semana": sem, "minutos": b.Minutos})
}

// aulas já abertas pela extensão (com duração lida): a visita recomeça de onde parou
func getAulasVisitadas(w http.ResponseWriter, r *http.Request) {
	cu := r.URL.Query().Get("curso_url")
	rows, err := db.Query(`SELECT a.titulo, COALESCE(a.duracao_real,0),
		(SELECT COUNT(*) FROM arquivos f WHERE f.aula_id=a.id), COALESCE(a.sem_material,0)
		FROM aulas a JOIN cursos c ON c.id=a.curso_id WHERE (c.url=? OR ?='') AND a.visitada_em IS NOT NULL`, cu, cu)
	if err != nil {
		falha(w, err, 500)
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var t string
		var real, arqs, sem int
		rows.Scan(&t, &real, &arqs, &sem)
		out = append(out, map[string]any{"titulo": t, "real": real == 1, "arquivos": arqs, "sem_material": sem == 1})
	}
	responder(w, out)
}

// ==================== flashcards estudados no Prodez ====================

func postFlashcardObservado(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Materia   string   `json:"materia"`
		Assunto   string   `json:"assunto"`
		Topico    string   `json:"topico"`
		Pergunta  string   `json:"pergunta"`
		Opcoes    []string `json:"opcoes"`
		Escolhida string   `json:"escolhida"`
		Certas    []string `json:"certas"`
		Resposta  string   `json:"resposta"`
		Acertou   *bool    `json:"acertou"`
		Segundos  int      `json:"segundos"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	frente := strings.TrimSpace(b.Pergunta)
	if frente == "" {
		falha(w, fmt.Errorf("cartão sem pergunta"), 400)
		return
	}
	if len(b.Opcoes) > 0 {
		var sb strings.Builder
		sb.WriteString(frente)
		for i, o := range b.Opcoes {
			fmt.Fprintf(&sb, "\n%c) %s", 'A'+rune(i%26), strings.TrimSpace(o))
		}
		frente = sb.String()
	}
	correta := strings.Join(b.Certas, " / ")
	verso := strings.TrimSpace(b.Resposta)
	if correta != "" && !strings.Contains(verso, correta) {
		verso = strings.TrimSpace("✔ " + correta + "\n" + verso)
	}
	mat := strings.TrimSpace(b.Materia)
	if mat == "" {
		mat = strings.TrimSpace(b.Assunto)
	}
	if mat == "" {
		mat = "Sem matéria"
	}
	assunto := strings.TrimSpace(b.Assunto)
	if t := strings.TrimSpace(b.Topico); t != "" && !strings.Contains(strings.ToLower(assunto), strings.ToLower(t)) {
		assunto = strings.Trim(assunto+" · "+t, " ·")
	}

	var id int64
	var versoAntigo string
	err := db.QueryRow(`SELECT id, verso FROM flashcards WHERE frente=? AND materia=?`, frente, mat).Scan(&id, &versoAntigo)
	if err != nil {
		if verso == "" {
			verso = "(veja a resposta no Prodez)"
		}
		res, err := db.Exec(`INSERT INTO flashcards(materia,frente,verso,origem,assunto) VALUES(?,?,?,?,?)`, mat, frente, verso, "prodez-estudo", assunto)
		if err != nil {
			falha(w, err, 500)
			return
		}
		id, _ = res.LastInsertId()
	} else if len(verso) > len(versoAntigo) {
		db.Exec(`UPDATE flashcards SET verso=?, assunto=COALESCE(NULLIF(?,''),assunto) WHERE id=?`, verso, assunto, id)
	}

	var acertou any
	if b.Acertou != nil {
		nota := 2
		if !*b.Acertou {
			nota = 0
		}
		acertou = map[bool]int{true: 1, false: 0}[*b.Acertou]
		var intervalo, reps int
		var fac float64
		if db.QueryRow(`SELECT intervalo,repeticoes,facilidade FROM flashcards WHERE id=?`, id).Scan(&intervalo, &reps, &fac) == nil {
			intervalo, reps, fac = agendar(intervalo, reps, fac, nota)
			proxima := time.Now().AddDate(0, 0, intervalo).Format("2006-01-02")
			db.Exec(`UPDATE flashcards SET intervalo=?,repeticoes=?,facilidade=?,proxima=?,acertos=acertos+?,erros=erros+? WHERE id=?`,
				intervalo, reps, fac, proxima, btoi(nota != 0), btoi(nota == 0), id)
		}
	}
	db.Exec(`INSERT INTO flashcards_estudo(flashcard_id,materia,assunto,frente,escolhida,correta,acertou,segundos) VALUES(?,?,?,?,?,?,?,?)`,
		id, mat, assunto, strings.TrimSpace(b.Pergunta), strings.TrimSpace(b.Escolhida), correta, acertou, max(0, min(b.Segundos, 3600)))
	// conta também no dia de estudo (questões feitas/acertos do painel)
	responder(w, map[string]any{"ok": true, "id": id})
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}

func getEstudoFlashcards(w http.ResponseWriter, r *http.Request) {
	dias, _ := strconv.Atoi(r.URL.Query().Get("dias"))
	if dias <= 0 {
		dias = 30
	}
	desde := time.Now().AddDate(0, 0, -dias).Format("2006-01-02")
	res := map[string]any{}
	var total, certos, errados, vistos int
	db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(acertou=1),0), COALESCE(SUM(acertou=0),0), COALESCE(SUM(acertou IS NULL),0)
		FROM flashcards_estudo WHERE criado_em>=?`, desde).Scan(&total, &certos, &errados, &vistos)
	res["total"], res["acertos"], res["erros"], res["so_vistos"] = total, certos, errados, vistos
	if certos+errados > 0 {
		res["pct"] = certos * 100 / (certos + errados)
	}
	res["hoje"] = 0
	var hoje int
	db.QueryRow(`SELECT COUNT(*) FROM flashcards_estudo WHERE date(criado_em)=date('now','localtime')`).Scan(&hoje)
	res["hoje"] = hoje
	porAssunto, _ := linhas(db.Query(`SELECT materia, COALESCE(NULLIF(assunto,''),materia) AS assunto, COUNT(*) AS total,
		COALESCE(SUM(acertou=1),0) AS acertos, COALESCE(SUM(acertou=0),0) AS erros
		FROM flashcards_estudo WHERE criado_em>=? GROUP BY materia, 2 ORDER BY erros DESC, total DESC LIMIT 30`, desde))
	res["por_assunto"] = porAssunto
	maisErrados, _ := linhas(db.Query(`SELECT f.id, f.materia, f.frente, f.verso, COUNT(*) AS erros
		FROM flashcards_estudo e JOIN flashcards f ON f.id=e.flashcard_id
		WHERE e.acertou=0 AND e.criado_em>=? GROUP BY f.id ORDER BY erros DESC, MAX(e.criado_em) DESC LIMIT 15`, desde))
	res["mais_errados"] = maisErrados
	porDia, _ := linhas(db.Query(`SELECT date(criado_em) AS dia, COUNT(*) AS total, COALESCE(SUM(acertou=1),0) AS acertos
		FROM flashcards_estudo WHERE criado_em>=? GROUP BY 1 ORDER BY 1`, desde))
	res["por_dia"] = porDia
	responder(w, res)
}

// ==================== tema ====================

// o tema fica no servidor (no pendrive): a porta do navegador pode mudar e o localStorage se perde
func getTema(w http.ResponseWriter, r *http.Request) {
	t := getConfig("tema")
	if t == "" {
		t = "{}"
	}
	cores, _ := linhas(db.Query(`SELECT id, nome, COALESCE(cor,'') AS cor FROM cursos ORDER BY nome`))
	cj, _ := jsonTexto(cores)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	fmt.Fprintf(w, `{"tema":%s,"cursos":%s}`, t, cj)
}

func postTema(w http.ResponseWriter, r *http.Request) {
	var b map[string]any
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	j, _ := json.Marshal(b)
	if len(j) > 3<<20 {
		falha(w, fmt.Errorf("imagem de fundo muito grande (use uma de até 2 MB)"), 400)
		return
	}
	setConfig("tema", string(j))
	responder(w, map[string]any{"ok": true})
}

func postCorCurso(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Cor string `json:"cor"`
	}
	lerJSON(r, &b)
	db.Exec(`UPDATE cursos SET cor=? WHERE id=?`, strings.TrimSpace(b.Cor), r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

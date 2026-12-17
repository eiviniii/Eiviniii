package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func registrarRotas(m *http.ServeMux) {
	m.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) {
		responder(w, map[string]any{"ok": true, "app": assinatura, "porta": portaAtual, "dados": dadosDir, "versao": versaoAtual})
	})
	m.HandleFunc("POST /api/painel", postPainel)
	m.HandleFunc("GET /api/painel", getPainel)

	m.HandleFunc("POST /api/cronograma", postCronograma)
	m.HandleFunc("GET /api/cursos", getCursos)
	m.HandleFunc("GET /api/cursos/{id}", getCurso)
	m.HandleFunc("DELETE /api/cursos/{id}", delCurso)
	m.HandleFunc("GET /api/aula", getAulaPorURL)
	m.HandleFunc("POST /api/aula/vincular", postVincularAula)
	m.HandleFunc("POST /api/diagnostico", postDiagnostico)
	m.HandleFunc("POST /api/aulas/{id}/estudada", postEstudada)
	m.HandleFunc("POST /api/aulas/{id}/anotacao", postAnotacao)

	m.HandleFunc("POST /api/arquivos", postArquivo)
	m.HandleFunc("POST /api/arquivos/disco", postArquivoDisco)
	m.HandleFunc("GET /api/arquivos", getArquivos)
	m.HandleFunc("DELETE /api/arquivos/{id}", delArquivo)
	m.HandleFunc("GET /api/materias", getMaterias)
	m.HandleFunc("GET /api/busca", getBusca)
	m.HandleFunc("GET /api/dia", getDia)
	m.HandleFunc("GET /api/calendario", getCalendario)

	m.HandleFunc("POST /api/videos/iniciar", postVideoIniciar)
	m.HandleFunc("POST /api/videos/{id}/parte", postVideoParte)
	m.HandleFunc("POST /api/videos/{id}/fim", postVideoFim)
	m.HandleFunc("GET /api/videos", getVideos)
	m.HandleFunc("DELETE /api/videos/{id}", delVideo)

	m.HandleFunc("GET /api/config", getConfigAPI)
	m.HandleFunc("POST /api/config", postConfigAPI)
	m.HandleFunc("POST /api/desligar", postDesligar)
	m.HandleFunc("POST /api/ia", postIA)
	registrarExtras(m)
	registrarMeus(m)
	registrarSugestoes(m)
	registrarPlano(m)
	registrarNovidades(m)
	registrarV15(m)
	registrarGoogle(m)
	registrarResumos(m)
	registrarVinculos(m)
	registrarDia(m)
	registrarRever(m)
}

func responder(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(v)
}

func falha(w http.ResponseWriter, err error, cod int) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(cod)
	_ = json.NewEncoder(w).Encode(map[string]any{"erro": err.Error()})
}

func lerJSON(r *http.Request, v any) error {
	return json.NewDecoder(io.LimitReader(r.Body, 10<<20)).Decode(v)
}

func hoje() string { return time.Now().Format("2006-01-02") }

// ---------- Painel (tempo, sequência, questões, desempenho) ----------

type painelIn struct {
	TempoHojeMin  *int `json:"tempo_hoje_min"`
	TempoTotalMin *int `json:"tempo_total_min"`
	Sequencia     *int `json:"sequencia"`
	Questoes      *int `json:"questoes"`
	Acertos       *int `json:"acertos"`
	Erros         *int `json:"erros"`
	Materias      []struct {
		Nome       string   `json:"nome"`
		Percentual *float64 `json:"percentual"`
		Acertos    *int     `json:"acertos"`
		Erros      *int     `json:"erros"`
	} `json:"materias"`
	Topicos []struct {
		Materia    string   `json:"materia"`
		Topico     string   `json:"topico"`
		Erros      *int     `json:"erros"`
		Acertos    *int     `json:"acertos"`
		Percentual *float64 `json:"percentual"`
	} `json:"topicos"`
}

func postPainel(w http.ResponseWriter, r *http.Request) {
	var p painelIn
	if err := lerJSON(r, &p); err != nil {
		falha(w, err, 400)
		return
	}
	d := hoje()
	tx, err := db.Begin()
	if err != nil {
		falha(w, err, 500)
		return
	}
	defer tx.Rollback()
	// COALESCE: um campo que a extensão não achou não apaga o valor já lido hoje.
	_, err = tx.Exec(`INSERT INTO painel(data,tempo_hoje_min,tempo_total_min,sequencia,questoes,acertos,erros,capturado_em)
		VALUES(?,?,?,?,?,?,?,datetime('now','localtime'))
		ON CONFLICT(data) DO UPDATE SET
		 tempo_hoje_min=COALESCE(excluded.tempo_hoje_min,tempo_hoje_min),
		 tempo_total_min=COALESCE(excluded.tempo_total_min,tempo_total_min),
		 sequencia=COALESCE(excluded.sequencia,sequencia),
		 questoes=COALESCE(excluded.questoes,questoes),
		 acertos=COALESCE(excluded.acertos,acertos),
		 erros=COALESCE(excluded.erros,erros),
		 capturado_em=excluded.capturado_em`,
		d, p.TempoHojeMin, p.TempoTotalMin, p.Sequencia, p.Questoes, p.Acertos, p.Erros)
	if err != nil {
		falha(w, err, 500)
		return
	}
	if len(p.Materias) > 0 {
		tx.Exec(`DELETE FROM desempenho_materia WHERE data=?`, d)
		for _, m := range p.Materias {
			if strings.TrimSpace(m.Nome) == "" {
				continue
			}
			tx.Exec(`INSERT OR REPLACE INTO desempenho_materia VALUES(?,?,?,?,?)`, d, strings.TrimSpace(m.Nome), m.Percentual, m.Acertos, m.Erros)
		}
	}
	if len(p.Topicos) > 0 {
		tx.Exec(`DELETE FROM topicos_erro WHERE data=?`, d)
		for _, t := range p.Topicos {
			if strings.TrimSpace(t.Topico) == "" {
				continue
			}
			tx.Exec(`INSERT OR REPLACE INTO topicos_erro(data,materia,topico,erros,percentual,acertos) VALUES(?,?,?,?,?,?)`, d, strings.TrimSpace(t.Materia), strings.TrimSpace(t.Topico), t.Erros, t.Percentual, t.Acertos)
		}
	}
	if err := tx.Commit(); err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, map[string]any{"ok": true, "data": d})
}

func getPainel(w http.ResponseWriter, r *http.Request) {
	atual, _ := linhas(db.Query(`SELECT * FROM painel ORDER BY data DESC LIMIT 1`))
	hist, _ := linhas(db.Query(`SELECT data,tempo_hoje_min,questoes,acertos,erros FROM painel ORDER BY data DESC LIMIT 60`))
	mats, _ := linhas(db.Query(`SELECT materia,percentual,acertos,erros FROM desempenho_materia
		WHERE data=(SELECT MAX(data) FROM desempenho_materia) ORDER BY percentual DESC`))
	tops, _ := linhas(db.Query(`SELECT materia,topico,erros,acertos,percentual FROM topicos_erro
		WHERE data=(SELECT MAX(data) FROM topicos_erro) ORDER BY erros DESC, percentual ASC LIMIT 30`))
	var estudadasHoje, arquivos, videos int
	db.QueryRow(`SELECT COUNT(*) FROM aulas WHERE date(estudada_em)=?`, hoje()).Scan(&estudadasHoje)
	db.QueryRow(`SELECT COUNT(*) FROM arquivos`).Scan(&arquivos)
	db.QueryRow(`SELECT COUNT(*) FROM videos WHERE finalizado=1`).Scan(&videos)
	var resp = map[string]any{"historico": hist, "materias": mats, "topicos": tops,
		"aulas_hoje": estudadasHoje, "total_arquivos": arquivos, "total_videos": videos}
	if len(atual) > 0 {
		resp["atual"] = atual[0]
	}
	responder(w, resp)
}

// ---------- Cursos e cronograma ----------

type cronoIn struct {
	Curso struct {
		Nome string `json:"nome"`
		URL  string `json:"url"`
	} `json:"curso"`
	Aulas []struct {
		Semana    int    `json:"semana"`
		Dia       string `json:"dia"`
		Ordem     int    `json:"ordem"`
		Materia   string `json:"materia"`
		Professor string `json:"professor"`
		Titulo    string `json:"titulo"`
		URL       string `json:"url"`
		Concluida bool   `json:"concluida"`
		Duracao   int    `json:"duracao_min"`
	} `json:"aulas"`
}

func postCronograma(w http.ResponseWriter, r *http.Request) {
	var c cronoIn
	if err := lerJSON(r, &c); err != nil {
		falha(w, err, 400)
		return
	}
	if c.Curso.Nome == "" {
		c.Curso.Nome = "Curso sem nome"
	}
	if c.Curso.URL == "" {
		c.Curso.URL = "manual:" + c.Curso.Nome
	}
	tx, err := db.Begin()
	if err != nil {
		falha(w, err, 500)
		return
	}
	defer tx.Rollback()
	tx.Exec(`INSERT INTO cursos(nome,url) VALUES(?,?) ON CONFLICT(url) DO UPDATE SET nome=excluded.nome`, c.Curso.Nome, c.Curso.URL)
	var id int64
	tx.QueryRow(`SELECT id FROM cursos WHERE url=?`, c.Curso.URL).Scan(&id)
	n := 0
	for i, a := range c.Aulas {
		if strings.TrimSpace(a.Titulo) == "" {
			continue
		}
		if a.Ordem == 0 {
			a.Ordem = i + 1
		}
		_, err := tx.Exec(`INSERT INTO aulas(curso_id,semana,dia,ordem,materia,professor,titulo,url,concluida,duracao_min) VALUES(?,?,?,?,?,?,?,?,?,NULLIF(?,0))
			ON CONFLICT(curso_id,semana,dia,titulo) DO UPDATE SET ordem=excluded.ordem, concluida=excluded.concluida,
			 duracao_min=CASE WHEN COALESCE(duracao_real,0)=1 THEN duracao_min ELSE COALESCE(excluded.duracao_min,duracao_min) END,
			 materia=COALESCE(NULLIF(materia,''),NULLIF(excluded.materia,'')),
			 professor=COALESCE(NULLIF(excluded.professor,''),professor),
			 url=COALESCE(NULLIF(excluded.url,''),url)`,
			id, a.Semana, a.Dia, a.Ordem, strings.TrimSpace(a.Materia), strings.TrimSpace(a.Professor), strings.TrimSpace(a.Titulo), a.URL, a.Concluida, a.Duracao)
		if err == nil {
			n++
		}
	}
	if err := tx.Commit(); err != nil {
		falha(w, err, 500)
		return
	}
	go religarOrfaos() // vídeos e PDFs que ficaram sem aula podem achar a aula agora
	responder(w, map[string]any{"ok": true, "curso_id": id, "aulas": n})
}

func getCursos(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT c.id,c.nome,c.url,
		COUNT(a.id) AS aulas, SUM(a.estudada_em IS NOT NULL OR a.concluida=1) AS estudadas, MAX(a.semana) AS semanas
		FROM cursos c LEFT JOIN aulas a ON a.curso_id=c.id GROUP BY c.id ORDER BY c.nome`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func getCurso(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	curso, _ := linhas(db.Query(`SELECT * FROM cursos WHERE id=?`, id))
	if len(curso) == 0 {
		falha(w, fmt.Errorf("curso não encontrado"), 404)
		return
	}
	aulas, _ := linhas(db.Query(`SELECT a.*,
		(SELECT COUNT(*) FROM arquivos f WHERE f.aula_id=a.id) AS arquivos,
		(SELECT COUNT(*) FROM videos v WHERE v.aula_id=a.id AND v.finalizado=1) AS videos
		FROM aulas a WHERE curso_id=? ORDER BY semana, CASE dia
		 WHEN 'Segunda' THEN 1 WHEN 'Terça' THEN 2 WHEN 'Quarta' THEN 3 WHEN 'Quinta' THEN 4
		 WHEN 'Sexta' THEN 5 WHEN 'Sábado' THEN 6 WHEN 'Domingo' THEN 7 ELSE 8 END, ordem`, id))
	responder(w, map[string]any{"curso": curso[0], "aulas": aulas})
}

func delCurso(w http.ResponseWriter, r *http.Request) {
	_, err := db.Exec(`DELETE FROM cursos WHERE id=?`, r.PathValue("id"))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, map[string]any{"ok": true})
}

func aulaPorURL(u string) (id int64, materia, titulo string, semana int) {
	if u == "" {
		return
	}
	db.QueryRow(`SELECT id,COALESCE(materia,''),COALESCE(titulo,''),COALESCE(semana,0) FROM aulas WHERE url=? ORDER BY id DESC LIMIT 1`, u).
		Scan(&id, &materia, &titulo, &semana)
	return
}

func postVincularAula(w http.ResponseWriter, r *http.Request) {
	var b struct {
		URL      string   `json:"url"`
		Titulo   string   `json:"titulo"`
		Titulos  []string `json:"titulos"` // outros títulos achados na página (acima do vídeo, cabeçalho, aba)
		Materia  string   `json:"materia"`
		CursoURL string   `json:"curso_url"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	id, mat, tit, sem := aulaPorURL(b.URL)
	for _, t := range append([]string{b.Titulo}, b.Titulos...) {
		if id != 0 {
			break
		}
		if strings.TrimSpace(t) != "" {
			id, mat, tit, sem = aulaPorTitulo(t, b.CursoURL)
		}
	}
	if id == 0 && b.Materia != "" {
		// "Matéria | Título" como está no cronograma
		for _, t := range append([]string{b.Titulo}, b.Titulos...) {
			if id == 0 && strings.TrimSpace(t) != "" {
				id, mat, tit, sem = aulaPorTitulo(b.Materia+" | "+t, b.CursoURL)
			}
		}
	}
	if id == 0 {
		// mais tolerante quando a matéria bate (ex.: "Aula 01 - Organização" x "Organização Administrativa | Parte 1")
		for _, t := range append([]string{b.Titulo}, b.Titulos...) {
			if s := sugerirAulas(t, b.Materia, 1); len(s) > 0 && s[0].Nota >= 0.7 && s[0].MesmaMateria {
				id, mat, tit, sem = s[0].ID, s[0].Materia, s[0].Titulo, s[0].Semana
				break
			}
		}
	}
	if id == 0 {
		registrarVinculoFalho(b.URL, b.Materia, append([]string{b.Titulo}, b.Titulos...))
		responder(w, map[string]any{"encontrada": false})
		return
	}
	// a página da aula mostra a matéria de verdade ("Direito Penal" em vez de "Conhecimentos Específicos")
	if m := strings.TrimSpace(b.Materia); m != "" {
		mat = m
	}
	db.Exec(`UPDATE aulas SET url=?, materia=? WHERE id=?`, b.URL, mat, id)
	responder(w, map[string]any{"encontrada": true, "id": id, "materia": mat, "titulo": tit, "semana": sem})
}

func postDiagnostico(w http.ResponseWriter, r *http.Request) {
	var b map[string]any
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	pasta := filepath.Join(dadosDir, "diagnostico")
	os.MkdirAll(pasta, 0o755)
	nome := time.Now().Format("2006-01-02_15h04m05s") + ".txt"
	var sb strings.Builder
	fmt.Fprintf(&sb, "URL: %v\nTítulo: %v\nData: %v\n\n== ARQUIVOS QUE A PÁGINA CARREGOU ==\n", b["url"], b["titulo"], b["quando"])
	for _, k := range []string{"capturados", "recursos"} {
		if l, ok := b[k].([]any); ok {
			for _, u := range l {
				fmt.Fprintln(&sb, u)
			}
		}
	}
	fmt.Fprintf(&sb, "\n== ESTRUTURA DA PÁGINA ==\n%v\n", b["arvore"])
	if err := os.WriteFile(filepath.Join(pasta, nome), []byte(sb.String()), 0o644); err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, map[string]any{"ok": true, "arquivo": filepath.Join(pasta, nome)})
}

func getAulaPorURL(w http.ResponseWriter, r *http.Request) {
	id, mat, tit, sem := aulaPorURL(r.URL.Query().Get("url"))
	if id == 0 {
		id, mat, tit, sem = aulaPorTitulo(r.URL.Query().Get("titulo"), "")
	}
	if id == 0 {
		responder(w, map[string]any{"encontrada": false})
		return
	}
	responder(w, map[string]any{"encontrada": true, "id": id, "materia": mat, "titulo": tit, "semana": sem})
}

func postEstudada(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Estudada bool `json:"estudada"`
	}
	lerJSON(r, &b)
	var err error
	if b.Estudada {
		_, err = db.Exec(`UPDATE aulas SET estudada_em=datetime('now','localtime') WHERE id=?`, r.PathValue("id"))
	} else {
		_, err = db.Exec(`UPDATE aulas SET estudada_em=NULL WHERE id=?`, r.PathValue("id"))
	}
	if err != nil {
		falha(w, err, 500)
		return
	}
	res := map[string]any{"ok": true}
	if b.Estudada {
		res["dia_completo"] = diaCompleto()
	}
	responder(w, res)
}

func postAnotacao(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Texto string `json:"texto"`
	}
	if err := lerJSON(r, &b); err != nil || strings.TrimSpace(b.Texto) == "" {
		falha(w, fmt.Errorf("texto vazio"), 400)
		return
	}
	db.Exec(`INSERT INTO anotacoes(aula_id,texto) VALUES(?,?)`, r.PathValue("id"), b.Texto)
	responder(w, map[string]any{"ok": true})
}

// ---------- Arquivos (apresentação, exercícios, mapa mental) ----------

func postArquivo(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		falha(w, err, 400)
		return
	}
	f, cab, err := r.FormFile("arquivo")
	if err != nil {
		falha(w, err, 400)
		return
	}
	defer f.Close()
	materia := strings.TrimSpace(r.FormValue("materia"))
	tipo := strings.TrimSpace(r.FormValue("tipo"))
	nome := r.FormValue("nome")
	if nome == "" {
		nome = cab.Filename
	}
	var aulaID int64
	var matAula string
	var semana int
	if id, _ := strconv.ParseInt(r.FormValue("aula_id"), 10, 64); id > 0 {
		db.QueryRow(`SELECT id,COALESCE(materia,''),COALESCE(semana,0) FROM aulas WHERE id=?`, id).Scan(&aulaID, &matAula, &semana)
	}
	if aulaID == 0 {
		aulaID, matAula, _, semana = aulaPorURL(r.FormValue("aula_url"))
	}
	if aulaID == 0 {
		aulaID, matAula, _, semana = aulaPorTitulo(r.FormValue("aula_titulo"), "")
	}
	if materia == "" {
		materia = matAula
	}
	if materia == "" {
		materia = "Sem matéria"
	}
	if tipo == "" {
		tipo = "Outros"
	}

	// grava num temporário calculando o hash (evita arquivo duplicado)
	tmp, err := os.CreateTemp(filepath.Join(dadosDir, "tmp"), "up-*")
	if err != nil {
		falha(w, err, 500)
		return
	}
	h := sha256.New()
	tam, err := io.Copy(io.MultiWriter(tmp, h), f)
	tmp.Close()
	if err != nil {
		os.Remove(tmp.Name())
		falha(w, err, 500)
		return
	}
	extNome := filepath.Ext(nome)
	if extNome == "" {
		extNome = ".pdf"
	}
	if err := recusaDoSite(cabecalhoArquivo(tmp.Name()), extNome); err != nil {
		os.Remove(tmp.Name())
		falha(w, err, 400)
		return
	}
	hash := hex.EncodeToString(h.Sum(nil))
	var existente int64
	if db.QueryRow(`SELECT id FROM arquivos WHERE sha256=?`, hash).Scan(&existente) == nil {
		os.Remove(tmp.Name())
		if aulaID != 0 {
			db.Exec(`UPDATE arquivos SET aula_id=COALESCE(aula_id,?) WHERE id=?`, aulaID, existente)
		}
		responder(w, map[string]any{"ok": true, "id": existente, "duplicado": true})
		return
	}

	origem := r.FormValue("origem")
	if origem != "meu" {
		origem = "prodez"
	}
	pastaRel := filepath.Join("materias", nomeSeguro(materia))
	if origem == "meu" {
		pastaRel = filepath.Join(pastaRel, "Meus materiais")
	} else if semana > 0 {
		pastaRel = filepath.Join(pastaRel, fmt.Sprintf("Semana %02d", semana))
	}
	pastaRel = filepath.Join(pastaRel, nomeSeguro(tipo))
	os.MkdirAll(filepath.Join(dadosDir, pastaRel), 0o755)
	ext := filepath.Ext(nome)
	base := nomeSeguro(strings.TrimSuffix(nome, ext))
	if ext == "" {
		ext = ".pdf"
	}
	rel := filepath.Join(pastaRel, base+ext)
	for i := 2; ; i++ {
		if _, err := os.Stat(filepath.Join(dadosDir, rel)); os.IsNotExist(err) {
			break
		}
		rel = filepath.Join(pastaRel, fmt.Sprintf("%s (%d)%s", base, i, ext))
	}
	if err := moverArquivo(tmp.Name(), filepath.Join(dadosDir, rel)); err != nil {
		falha(w, err, 500)
		return
	}
	texto := extrairTexto(filepath.Join(dadosDir, rel))
	var aula any
	if aulaID != 0 {
		aula = aulaID
	}
	res, err := db.Exec(`INSERT INTO arquivos(aula_id,materia,tipo,nome,caminho,origem_url,sha256,tamanho,origem,tags) VALUES(?,?,?,?,?,?,?,?,?,?)`,
		aula, materia, tipo, base+ext, filepath.ToSlash(rel), r.FormValue("origem_url"), hash, tam, origem, strings.TrimSpace(r.FormValue("tags")))
	if err != nil {
		falha(w, err, 500)
		return
	}
	id, _ := res.LastInsertId()
	db.Exec(`INSERT INTO arquivos_fts(rowid,nome,materia,texto) VALUES(?,?,?,?)`, id, base+ext, materia, texto)
	if strings.EqualFold(ext, ".pdf") {
		resumoAutomatico(id, tipo, origem)
	}
	nq := 0
	if tipo == "Exercícios" && texto != "" {
		nq, _ = extrairDoArquivo(id, false) // já monta as questões para o banco de questões
	}
	responder(w, map[string]any{"ok": true, "id": id, "caminho": filepath.ToSlash(rel), "caracteres": len(texto), "questoes": nq})
}

// moverArquivo: rename falha entre partições; aí copia.
func moverArquivo(de, para string) error {
	if os.Rename(de, para) == nil {
		return nil
	}
	in, err := os.Open(de)
	if err != nil {
		return err
	}
	out, err := os.Create(para)
	if err != nil {
		in.Close()
		return err
	}
	_, err = io.Copy(out, in)
	in.Close()
	out.Close()
	os.Remove(de)
	return err
}

func getArquivos(w http.ResponseWriter, r *http.Request) {
	q := `SELECT f.id,f.materia,f.tipo,f.nome,f.caminho,f.tamanho,f.criado_em,f.aula_id,f.origem,f.tags,
		a.titulo AS aula, a.semana, a.dia, a.professor
		FROM arquivos f LEFT JOIN aulas a ON a.id=f.aula_id WHERE 1=1`
	var args []any
	if o := r.URL.Query().Get("origem"); o == "meu" {
		q += ` AND f.origem='meu'`
	} else if o == "prodez" {
		q += ` AND COALESCE(f.origem,'prodez')<>'meu'`
	}
	if t := r.URL.Query().Get("tipo"); t != "" {
		q += ` AND f.tipo=?`
		args = append(args, t)
	}
	if m := r.URL.Query().Get("materia"); m != "" {
		q += ` AND f.materia=?`
		args = append(args, m)
	}
	if a := r.URL.Query().Get("aula"); a != "" {
		q += ` AND f.aula_id=?`
		args = append(args, a)
	}
	q += ` ORDER BY a.semana, f.criado_em DESC LIMIT 2000`
	l, err := linhas(db.Query(q, args...))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func delArquivo(w http.ResponseWriter, r *http.Request) {
	var caminho string
	id := r.PathValue("id")
	if err := db.QueryRow(`SELECT caminho FROM arquivos WHERE id=?`, id).Scan(&caminho); err != nil {
		falha(w, err, 404)
		return
	}
	os.Remove(filepath.Join(dadosDir, filepath.FromSlash(caminho)))
	db.Exec(`DELETE FROM arquivos WHERE id=?`, id)
	db.Exec(`DELETE FROM arquivos_fts WHERE rowid=?`, id)
	responder(w, map[string]any{"ok": true})
}

func getMaterias(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT materia,
		SUM(arquivos) AS arquivos, SUM(videos) AS videos, SUM(aulas) AS aulas, SUM(estudadas) AS estudadas,
		SUM(meus) AS meus, SUM(notas) AS notas, SUM(cards) AS flashcards FROM (
		  SELECT materia, COUNT(*) arquivos, 0 videos, 0 aulas, 0 estudadas, SUM(origem='meu') meus, 0 notas, 0 cards FROM arquivos GROUP BY materia
		  UNION ALL SELECT materia, 0, COUNT(*), 0, 0, 0, 0, 0 FROM videos WHERE finalizado=1 GROUP BY materia
		  UNION ALL SELECT materia, 0, 0, COUNT(*), SUM(estudada_em IS NOT NULL OR concluida=1), 0, 0, 0 FROM aulas WHERE materia<>'' GROUP BY materia
		  UNION ALL SELECT n.materia, 0, 0, 0, 0, 0, COUNT(*), 0 FROM anotacoes n WHERE COALESCE(n.materia,'')<>'' GROUP BY n.materia
		  UNION ALL SELECT materia, 0, 0, 0, 0, 0, 0, COUNT(*) FROM flashcards WHERE materia<>'Sem matéria' GROUP BY materia
		) WHERE materia IS NOT NULL GROUP BY materia ORDER BY materia`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

// consultaFTS transforma o texto digitado numa consulta FTS5 segura: cada palavra vira prefixo.
func consultaFTS(s string) string {
	var partes []string
	for _, p := range strings.Fields(s) {
		p = strings.Trim(strings.ReplaceAll(p, `"`, ""), ".,;:!?()[]{}*^")
		if len([]rune(p)) < 2 {
			continue
		}
		partes = append(partes, `"`+p+`"*`)
	}
	return strings.Join(partes, " ")
}

func buscar(texto string, limite int) ([]map[string]any, error) {
	q := consultaFTS(texto)
	if q == "" {
		return []map[string]any{}, nil
	}
	return linhas(db.Query(`SELECT f.id,f.materia,f.tipo,f.nome,f.caminho,f.criado_em,a.titulo AS aula,a.semana,a.dia,
		snippet(arquivos_fts,2,'<mark>','</mark>',' … ',24) AS trecho
		FROM arquivos_fts JOIN arquivos f ON f.id=arquivos_fts.rowid LEFT JOIN aulas a ON a.id=f.aula_id
		WHERE arquivos_fts MATCH ? ORDER BY bm25(arquivos_fts, 5.0, 3.0, 1.0) LIMIT ?`, q, limite))
}

func getBusca(w http.ResponseWriter, r *http.Request) {
	termo := r.URL.Query().Get("q")
	arqs, err := buscar(termo, 50)
	if err != nil {
		falha(w, err, 500)
		return
	}
	like := "%" + termo + "%"
	aulas, _ := linhas(db.Query(`SELECT a.id,a.titulo,a.materia,a.professor,a.semana,a.dia,a.estudada_em,c.nome AS curso,a.curso_id
		FROM aulas a JOIN cursos c ON c.id=a.curso_id
		WHERE a.titulo LIKE ? OR a.materia LIKE ? OR a.professor LIKE ? LIMIT 50`, like, like, like))
	notas, _ := linhas(db.Query(`SELECT n.id,n.titulo,n.texto,COALESCE(n.materia,a.materia) AS materia,n.criado_em,a.titulo AS aula FROM anotacoes n LEFT JOIN aulas a ON a.id=n.aula_id
		WHERE n.texto LIKE ? OR n.titulo LIKE ? ORDER BY COALESCE(n.atualizado_em,n.criado_em) DESC LIMIT 30`, like, like))
	cards, _ := linhas(db.Query(`SELECT id,materia,frente,verso FROM flashcards WHERE frente LIKE ? OR verso LIKE ? LIMIT 30`, like, like))
	responder(w, map[string]any{"arquivos": arqs, "aulas": aulas, "anotacoes": notas, "flashcards": cards})
}

func getDia(w http.ResponseWriter, r *http.Request) {
	d := r.URL.Query().Get("data")
	if d == "" {
		d = hoje()
	}
	painel, _ := linhas(db.Query(`SELECT * FROM painel WHERE data=?`, d))
	aulas, _ := linhas(db.Query(`SELECT a.id,a.titulo,a.materia,a.professor,a.semana,a.dia,a.estudada_em,c.nome AS curso
		FROM aulas a JOIN cursos c ON c.id=a.curso_id WHERE date(a.estudada_em)=? ORDER BY a.estudada_em`, d))
	arqs, _ := linhas(db.Query(`SELECT id,materia,tipo,nome,caminho,criado_em FROM arquivos WHERE date(criado_em)=? ORDER BY criado_em`, d))
	vids, _ := linhas(db.Query(`SELECT id,materia,titulo,caminho,criado_em FROM videos WHERE finalizado=1 AND date(criado_em)=?`, d))
	notas, _ := linhas(db.Query(`SELECT n.id,n.titulo,n.texto,n.criado_em,a.titulo AS aula FROM anotacoes n LEFT JOIN aulas a ON a.id=n.aula_id
		WHERE date(n.criado_em)=? OR date(n.atualizado_em)=?`, d, d))
	sess, _ := linhas(db.Query(`SELECT materia, SUM(minutos) AS minutos, COUNT(*) AS sessoes FROM sessoes WHERE date(inicio)=? GROUP BY materia ORDER BY 2 DESC`, d))
	revs, _ := linhas(db.Query(`SELECT r.etapa,a.titulo,a.materia FROM revisoes r JOIN aulas a ON a.id=r.aula_id WHERE date(r.feita_em)=?`, d))
	resp := map[string]any{"data": d, "aulas": aulas, "arquivos": arqs, "videos": vids, "anotacoes": notas, "sessoes": sess, "revisoes": revs}
	if len(painel) > 0 {
		resp["painel"] = painel[0]
	}
	responder(w, resp)
}

func getCalendario(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT data, SUM(n) AS atividades, MAX(minutos) AS minutos FROM (
		SELECT date(estudada_em) data, COUNT(*) n, 0 minutos FROM aulas WHERE estudada_em IS NOT NULL GROUP BY 1
		UNION ALL SELECT date(criado_em), COUNT(*), 0 FROM arquivos GROUP BY 1
		UNION ALL SELECT date(criado_em), COUNT(*), 0 FROM videos WHERE finalizado=1 GROUP BY 1
		UNION ALL SELECT data, 0, COALESCE(tempo_hoje_min,0) FROM painel
		UNION ALL SELECT date(inicio), 0, SUM(minutos) FROM sessoes GROUP BY 1
		UNION ALL SELECT date(COALESCE(atualizado_em,criado_em)), COUNT(*), 0 FROM anotacoes GROUP BY 1
		) GROUP BY data ORDER BY data DESC LIMIT 400`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

// ---------- Vídeos gravados ----------

func postVideoIniciar(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Materia  string `json:"materia"`
		Titulo   string `json:"titulo"`
		AulaURL  string `json:"aula_url"`
		Ext      string `json:"ext"`
		AulaID   int64  `json:"aula_id"`
		CursoURL string `json:"curso_url"`
	}
	lerJSON(r, &b)
	aulaID, mat, tit, _ := acharAula(b.AulaID, b.AulaURL, b.Titulo, b.CursoURL)
	if b.Materia == "" {
		b.Materia = mat
	}
	if b.Materia == "" {
		b.Materia = "Sem matéria"
	}
	if b.Titulo == "" {
		b.Titulo = tit
	}
	if b.Titulo == "" {
		b.Titulo = "Aula"
	}
	if b.Ext != ".mp4" {
		b.Ext = ".webm"
	}
	pasta := filepath.Join("videos", nomeSeguro(b.Materia))
	os.MkdirAll(filepath.Join(dadosDir, pasta), 0o755)
	rel := filepath.Join(pasta, time.Now().Format("2006-01-02 15h04 ")+nomeSeguro(b.Titulo)+b.Ext)
	f, err := os.Create(filepath.Join(dadosDir, rel))
	if err != nil {
		falha(w, err, 500)
		return
	}
	f.Close()
	var aula any
	if aulaID != 0 {
		aula = aulaID
	}
	res, err := db.Exec(`INSERT INTO videos(aula_id,materia,titulo,caminho) VALUES(?,?,?,?)`, aula, b.Materia, b.Titulo, filepath.ToSlash(rel))
	if err != nil {
		falha(w, err, 500)
		return
	}
	id, _ := res.LastInsertId()
	responder(w, map[string]any{"ok": true, "id": id, "caminho": filepath.ToSlash(rel), "aula_id": aula, "materia": b.Materia, "titulo": b.Titulo})
}

func caminhoVideo(id string) (string, error) {
	var c string
	err := db.QueryRow(`SELECT caminho FROM videos WHERE id=?`, id).Scan(&c)
	if err == sql.ErrNoRows {
		return "", fmt.Errorf("vídeo não encontrado")
	}
	return filepath.Join(dadosDir, filepath.FromSlash(c)), err
}

func postVideoParte(w http.ResponseWriter, r *http.Request) {
	c, err := caminhoVideo(r.PathValue("id"))
	if err != nil {
		falha(w, err, 404)
		return
	}
	f, err := os.OpenFile(c, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		falha(w, err, 500)
		return
	}
	n, err := io.Copy(f, r.Body)
	f.Close()
	if err != nil {
		falha(w, err, 500)
		return
	}
	db.Exec(`UPDATE videos SET tamanho=tamanho+? WHERE id=?`, n, r.PathValue("id"))
	responder(w, map[string]any{"ok": true, "bytes": n})
}

func postVideoFim(w http.ResponseWriter, r *http.Request) {
	var b struct {
		DuracaoMs float64 `json:"duracao_ms"`
		Offset    int64   `json:"offset"`
	}
	lerJSON(r, &b)
	// grava a duração no cabeçalho WebM (lugar reservado pela extensão) para o vídeo poder ser avançado
	if c, err := caminhoVideo(r.PathValue("id")); err == nil && b.Offset > 0 && b.DuracaoMs > 0 {
		if f, err := os.OpenFile(c, os.O_WRONLY, 0o644); err == nil {
			var buf [8]byte
			binary.BigEndian.PutUint64(buf[:], math.Float64bits(b.DuracaoMs))
			f.WriteAt(buf[:], b.Offset)
			f.Close()
		}
	}
	db.Exec(`UPDATE videos SET finalizado=1 WHERE id=?`, r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

func getVideos(w http.ResponseWriter, r *http.Request) {
	q := `SELECT v.*, a.semana, a.dia, a.professor, a.titulo AS aula FROM videos v LEFT JOIN aulas a ON a.id=v.aula_id WHERE v.finalizado=1`
	var args []any
	if m := r.URL.Query().Get("materia"); m != "" {
		q += ` AND v.materia=?`
		args = append(args, m)
	}
	if a := r.URL.Query().Get("aula"); a != "" {
		q += ` AND v.aula_id=?`
		args = append(args, a)
	}
	l, err := linhas(db.Query(q+` ORDER BY v.criado_em DESC`, args...))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func delVideo(w http.ResponseWriter, r *http.Request) {
	c, err := caminhoVideo(r.PathValue("id"))
	if err != nil {
		falha(w, err, 404)
		return
	}
	os.Remove(c)
	db.Exec(`DELETE FROM videos WHERE id=?`, r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

// ---------- Configuração ----------

func getConfigAPI(w http.ResponseWriter, r *http.Request) {
	chave := getConfig("gemini_chave")
	mascara := ""
	if len(chave) > 6 {
		mascara = chave[:4] + strings.Repeat("•", 8) + chave[len(chave)-2:]
	}
	modelo := getConfig("gemini_modelo")
	if modelo == "" {
		modelo = modeloPadrao
	}
	responder(w, map[string]any{"gemini_configurado": chave != "", "gemini_chave": mascara, "gemini_modelo": modelo,
		"meta_minutos": atoi(getConfig("meta_minutos")), "lembrete_min": intervaloLembrete(), "antigo_dias": diasAntigo(), "tempo_alvo_questao": tempoAlvoQuestao(), "nome": getConfig("nome")})
}

func postConfigAPI(w http.ResponseWriter, r *http.Request) {
	var b map[string]string
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	if v, ok := b["gemini_chave"]; ok && !strings.Contains(v, "•") {
		setConfig("gemini_chave", strings.TrimSpace(v))
	}
	if v, ok := b["gemini_modelo"]; ok && v != "" {
		setConfig("gemini_modelo", strings.TrimSpace(v))
	}
	if v, ok := b["tempo_alvo_questao"]; ok {
		if n := atoi(strings.TrimSpace(v)); n >= 10 && n <= 3600 {
			setConfig("tempo_alvo_questao", strconv.Itoa(n))
		}
	}
	if v, ok := b["antigo_dias"]; ok {
		if n := atoi(strings.TrimSpace(v)); n >= 3 && n <= 365 {
			setConfig("antigo_dias", strconv.Itoa(n))
		}
	}
	if v, ok := b["lembrete_min"]; ok {
		if n := atoi(strings.TrimSpace(v)); n >= 0 && n <= 1440 {
			setConfig("lembrete_min", strconv.Itoa(n))
		}
	}
	if v, ok := b["nome"]; ok {
		v = strings.TrimSpace(v)
		if len([]rune(v)) > 40 {
			v = string([]rune(v)[:40])
		}
		setConfig("nome", v)
	}
	if v, ok := b["meta_minutos"]; ok {
		if n := atoi(strings.TrimSpace(v)); n >= 0 && n <= 1440 {
			setConfig("meta_minutos", strconv.Itoa(n))
		}
	}
	responder(w, map[string]any{"ok": true})
}

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }

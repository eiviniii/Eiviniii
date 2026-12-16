package main

// "Rever o que falta": a extensão abre de novo só as aulas sem a duração real do vídeo ou sem
// PDF. Uma aula que, aberta, não tinha material nenhum fica marcada (sem_material) e não é
// aberta de novo por causa de PDF.

import (
	"net/http"
	"strconv"
	"strings"
)

func registrarRever(m *http.ServeMux) {
	m.HandleFunc("GET /api/aulas/faltando", getAulasFaltando)
	m.HandleFunc("POST /api/aula/sem-material", postSemMaterial)
}

// cursoPorURL: o curso cujo endereço bate com o da página (o endereço pode ter partes a mais)
func cursoPorURL(u string) int64 {
	var id int64
	u = strings.TrimRight(strings.SplitN(u, "#", 2)[0], "/")
	if u == "" {
		return 0
	}
	db.QueryRow(`SELECT id FROM cursos WHERE rtrim(url,'/')=? OR ? LIKE rtrim(url,'/')||'%' OR url LIKE ?||'%'
		ORDER BY rtrim(url,'/')=? DESC, length(url) DESC LIMIT 1`, u, u, u, u).Scan(&id)
	return id
}

func getAulasFaltando(w http.ResponseWriter, r *http.Request) {
	id := cursoPorURL(r.URL.Query().Get("curso_url"))
	q := `SELECT COALESCE(a.semana,0), COALESCE(a.duracao_real,0)=1,
		(SELECT COUNT(*) FROM arquivos f WHERE f.aula_id=a.id) > 0, COALESCE(a.sem_material,0)=1
		FROM aulas a`
	args := []any{}
	if id > 0 {
		q += ` WHERE a.curso_id=?`
		args = append(args, id)
	}
	rows, err := db.Query(q, args...)
	if err != nil {
		falha(w, err, 500)
		return
	}
	defer rows.Close()
	total, semTempo, semPDF, faltam := 0, 0, 0, 0
	porSemana := map[int]int{}
	for rows.Next() {
		var sem int
		var real, temPDF, semMat bool
		rows.Scan(&sem, &real, &temPDF, &semMat)
		total++
		falta := false
		if !real {
			semTempo++
			falta = true
		}
		if !temPDF && !semMat {
			semPDF++
			falta = true
		}
		if falta {
			faltam++
			porSemana[sem]++
		}
	}
	semanas := map[string]int{}
	for s, n := range porSemana {
		semanas[strconv.Itoa(s)] = n
	}
	responder(w, map[string]any{"curso_id": id, "total": total, "sem_tempo": semTempo, "sem_pdf": semPDF, "faltam": faltam, "por_semana": semanas})
}

func postSemMaterial(w http.ResponseWriter, r *http.Request) {
	var b struct {
		ID  int64 `json:"id"`
		Sem bool  `json:"sem"`
	}
	if err := lerJSON(r, &b); err != nil || b.ID == 0 {
		falha(w, err, 400)
		return
	}
	v := 0
	if b.Sem {
		v = 1
	}
	db.Exec(`UPDATE aulas SET sem_material=? WHERE id=?`, v, b.ID)
	responder(w, map[string]any{"ok": true})
}

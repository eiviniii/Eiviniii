package main

// Ligar vídeos e PDFs às aulas do cronograma: sugestões pelo título, ligação manual (os que
// ficaram "no limbo") e religação automática quando o cronograma é capturado depois.

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

func registrarVinculos(m *http.ServeMux) {
	m.HandleFunc("GET /api/aulas/sugerir", getSugerirAulas)
	m.HandleFunc("POST /api/videos/{id}/aula", postVideoAula)
	m.HandleFunc("POST /api/arquivos/{id}/aula", postArquivoAula)
	m.HandleFunc("POST /api/religar", func(w http.ResponseWriter, r *http.Request) {
		v, a := religarOrfaos()
		responder(w, map[string]any{"videos": v, "arquivos": a})
	})
	go func() {
		time.Sleep(5 * time.Second)
		separarFalsos()
		religarOrfaos()
	}()
}

type sugestaoAula struct {
	ID           int64   `json:"id"`
	Curso        string  `json:"curso"`
	Materia      string  `json:"materia"`
	Titulo       string  `json:"titulo"`
	Semana       int     `json:"semana"`
	Dia          string  `json:"dia"`
	Estudada     bool    `json:"estudada"`
	Videos       int     `json:"videos"`
	Nota         float64 `json:"nota"`
	MesmaMateria bool    `json:"mesma_materia"`
}

func mesmaMateria(a, b string) bool {
	a, b = normTitulo(a), normTitulo(b)
	if a == "" || b == "" {
		return false
	}
	return a == b || strings.Contains(a, b) || strings.Contains(b, a)
}

// sugerirAulas: as aulas mais parecidas com o título (sem nota mínima), da mesma matéria primeiro
func sugerirAulas(titulo, materia string, n int) []sugestaoAula {
	t := strings.TrimSpace(titulo)
	rows, err := db.Query(`SELECT a.id, COALESCE(c.nome,''), COALESCE(a.materia,''), COALESCE(a.titulo,''), COALESCE(a.semana,0), COALESCE(a.dia,''),
		a.estudada_em IS NOT NULL OR COALESCE(a.concluida,0)=1, (SELECT COUNT(*) FROM videos v WHERE v.aula_id=a.id)
		FROM aulas a LEFT JOIN cursos c ON c.id=a.curso_id`)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []sugestaoAula
	for rows.Next() {
		var s sugestaoAula
		rows.Scan(&s.ID, &s.Curso, &s.Materia, &s.Titulo, &s.Semana, &s.Dia, &s.Estudada, &s.Videos)
		if t != "" {
			s.Nota = semelhanca(t, s.Titulo)
			// o título salvo pode ser "Matéria | Título"
			if p := strings.SplitN(s.Titulo, "|", 2); len(p) == 2 {
				if x := semelhanca(t, p[1]); x > s.Nota {
					s.Nota = x
				}
			}
		}
		s.MesmaMateria = mesmaMateria(materia, s.Materia) || (materia != "" && strings.Contains(normTitulo(s.Titulo), normTitulo(materia)))
		if s.MesmaMateria {
			s.Nota += 0.1
		}
		if t == "" && !s.MesmaMateria {
			continue
		}
		out = append(out, s)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Nota != out[j].Nota {
			return out[i].Nota > out[j].Nota
		}
		if out[i].Semana != out[j].Semana {
			return out[i].Semana < out[j].Semana
		}
		return out[i].ID < out[j].ID
	})
	if len(out) > n {
		out = out[:n]
	}
	return out
}

func getSugerirAulas(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	l := sugerirAulas(q.Get("titulo"), q.Get("materia"), 15)
	if l == nil {
		l = []sugestaoAula{}
	}
	responder(w, l)
}

func postVideoAula(w http.ResponseWriter, r *http.Request) {
	var b struct {
		AulaID   int64 `json:"aula_id"`
		Estudada bool  `json:"estudada"`
	}
	if err := lerJSON(r, &b); err != nil || b.AulaID == 0 {
		falha(w, fmt.Errorf("escolha a aula"), 400)
		return
	}
	var mat, tit string
	if db.QueryRow(`SELECT COALESCE(materia,''),COALESCE(titulo,'') FROM aulas WHERE id=?`, b.AulaID).Scan(&mat, &tit) != nil {
		falha(w, fmt.Errorf("aula não encontrada"), 404)
		return
	}
	id := r.PathValue("id")
	if _, err := db.Exec(`UPDATE videos SET aula_id=?, materia=CASE WHEN ?<>'' THEN ? ELSE materia END WHERE id=?`, b.AulaID, mat, mat, id); err != nil {
		falha(w, err, 500)
		return
	}
	if b.Estudada {
		// estudada no dia em que foi gravada
		db.Exec(`UPDATE aulas SET estudada_em=COALESCE(estudada_em,(SELECT criado_em FROM videos WHERE id=?)) WHERE id=?`, id, b.AulaID)
	}
	responder(w, map[string]any{"ok": true, "aula": tit})
}

func postArquivoAula(w http.ResponseWriter, r *http.Request) {
	var b struct {
		AulaID int64 `json:"aula_id"`
	}
	if err := lerJSON(r, &b); err != nil || b.AulaID == 0 {
		falha(w, fmt.Errorf("escolha a aula"), 400)
		return
	}
	if _, err := db.Exec(`UPDATE arquivos SET aula_id=? WHERE id=?`, b.AulaID, r.PathValue("id")); err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, map[string]any{"ok": true})
}

var reTipoNoNome = regexp.MustCompile(`(?i)^(apresenta[cç][aã]o|exerc[ií]cios|mapa mental|outros|v[ií]deo)\s*-\s*`)
var reCopiaNoNome = regexp.MustCompile(`\s*\(\d+\)$`)

// religarOrfaos liga às aulas os vídeos e PDFs do Prodez que ficaram sem aula (só com título bem parecido)
func religarOrfaos() (videos, arquivos int) {
	tentar := func(titulo, materia string) int64 {
		titulo = strings.TrimSpace(titulo)
		if titulo == "" {
			return 0
		}
		if id, _, _, _ := aulaPorTitulo(titulo, ""); id != 0 {
			return id
		}
		if s := sugerirAulas(titulo, materia, 1); len(s) > 0 && s[0].Nota >= 0.75 && s[0].MesmaMateria {
			return s[0].ID
		}
		return 0
	}
	vs, _ := linhas(db.Query(`SELECT id, COALESCE(titulo,'') AS titulo, COALESCE(materia,'') AS materia FROM videos WHERE aula_id IS NULL`))
	for _, v := range vs {
		t, _ := v["titulo"].(string)
		m, _ := v["materia"].(string)
		if a := tentar(t, m); a != 0 {
			db.Exec(`UPDATE videos SET aula_id=? WHERE id=? AND aula_id IS NULL`, a, v["id"])
			videos++
		}
	}
	as, _ := linhas(db.Query(`SELECT id, COALESCE(nome,'') AS nome, COALESCE(materia,'') AS materia FROM arquivos WHERE aula_id IS NULL AND COALESCE(origem,'')<>'meu'`))
	for _, f := range as {
		n, _ := f["nome"].(string)
		m, _ := f["materia"].(string)
		n = strings.TrimSuffix(n, filepath.Ext(n))
		n = reTipoNoNome.ReplaceAllString(n, "")
		n = reCopiaNoNome.ReplaceAllString(n, "")
		if a := tentar(n, m); a != 0 {
			db.Exec(`UPDATE arquivos SET aula_id=? WHERE id=? AND aula_id IS NULL`, a, f["id"])
			arquivos++
		}
	}
	return
}

// registrarVinculoFalho guarda os títulos que não acharam aula (para ajustar o reconhecimento)
func registrarVinculoFalho(url, materia string, titulos []string) {
	pasta := filepath.Join(dadosDir, "diagnostico")
	os.MkdirAll(pasta, 0o755)
	arq := filepath.Join(pasta, "aulas-nao-encontradas.txt")
	if st, err := os.Stat(arq); err == nil && st.Size() > 200<<10 {
		os.Rename(arq, arq+".antigo")
	}
	f, err := os.OpenFile(arq, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	melhor := ""
	for _, t := range titulos {
		if s := sugerirAulas(t, materia, 1); len(s) > 0 {
			melhor = s[0].Titulo + " (nota " + strconv.FormatFloat(s[0].Nota, 'f', 2, 64) + ")"
			break
		}
	}
	fmt.Fprintf(f, "%s\r\n  página: %s\r\n  matéria: %s\r\n  títulos: %s\r\n  mais parecida no cronograma: %s\r\n\r\n",
		time.Now().Format("2006-01-02 15:04"), url, materia, strings.Join(titulos, " || "), melhor)
}

// separarFalsos tira da lista os "PDFs" que na verdade são respostas de erro do site
// (ex.: {"message":"aula_paga","statusCode":403}) salvos por versões antigas. O arquivo vai para
// dados/diagnostico/arquivos-invalidos e a aula volta a contar como "sem PDF" no "Rever o que falta".
func separarFalsos() int {
	rows, err := db.Query(`SELECT id,caminho,COALESCE(aula_id,0) FROM arquivos WHERE origem<>'meu' AND tamanho < 65536`)
	if err != nil {
		return 0
	}
	type item struct {
		id, aula int64
		caminho  string
	}
	var l []item
	for rows.Next() {
		var x item
		if rows.Scan(&x.id, &x.caminho, &x.aula) == nil {
			l = append(l, x)
		}
	}
	rows.Close()
	n := 0
	for _, x := range l {
		abs := filepath.Join(dadosDir, filepath.FromSlash(x.caminho))
		cab := cabecalhoArquivo(abs)
		if len(cab) == 0 {
			continue
		}
		c := strings.TrimSpace(string(cab))
		if !strings.HasPrefix(c, "{") && !strings.HasPrefix(c, "[") && !pareceHTML([]byte(c[:min(len(c), 64)])) {
			continue
		}
		pasta := filepath.Join(dadosDir, "diagnostico", "arquivos-invalidos")
		os.MkdirAll(pasta, 0o755)
		if moverArquivo(abs, filepath.Join(pasta, fmt.Sprintf("%d-%s.txt", x.id, filepath.Base(abs)))) != nil {
			continue
		}
		db.Exec(`DELETE FROM arquivos WHERE id=?`, x.id)
		db.Exec(`DELETE FROM arquivos_fts WHERE rowid=?`, x.id)
		db.Exec(`UPDATE aulas SET sem_material=0 WHERE id=?`, x.aula)
		n++
	}
	return n
}

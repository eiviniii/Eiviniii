package main

// Revisão inteligente: de tempos em tempos o sistema sugere revisar um assunto
// antigo (estudado há muito tempo) ou com dificuldade (muitos erros).

import (
	"fmt"
	"math"
	"math/rand"
	"net/http"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

type sugestao struct {
	Chave   string  `json:"chave"`
	Tipo    string  `json:"tipo"` // "dificuldade" ou "antigo"
	Materia string  `json:"materia"`
	Assunto string  `json:"assunto"`
	Motivo  string  `json:"motivo"`
	Busca   string  `json:"busca"`
	AulaID  int64   `json:"aula_id,omitempty"`
	CursoID int64   `json:"curso_id,omitempty"`
	Pontos  float64 `json:"pontos"`
}

func registrarSugestoes(m *http.ServeMux) {
	m.HandleFunc("GET /api/revisoes/sugestoes", getSugestoes)
	m.HandleFunc("POST /api/revisoes/sugestoes", postSugestao)
	m.HandleFunc("GET /api/revisoes/lembrete", getLembrete)
}

// Depois de revisado, o assunto só volta a ser sugerido após este prazo (se continuar difícil/antigo).
var esperaPorTipo = map[string]int{"dificuldade": 5, "antigo": 7}

// diasAntigo: depois de quantos dias sem rever uma aula ela entra como "antigo" (Configurações; padrão 20).
func diasAntigo() int {
	if n := atoi(getConfig("antigo_dias")); n >= 3 && n <= 365 {
		return n
	}
	return 20
}

func calcularSugestoes() []sugestao {
	var l []sugestao
	add := func(s sugestao) { l = append(l, s) }

	// 1) assuntos com baixo acerto na plataforma (painel do Prodez)
	if rows, err := db.Query(`SELECT COALESCE(materia,''), topico, COALESCE(acertos,0), COALESCE(erros,0), percentual
		FROM topicos_erro WHERE data=(SELECT MAX(data) FROM topicos_erro) AND COALESCE(erros,0)>=2`); err == nil {
		for rows.Next() {
			var mat, top string
			var a, e int
			var pct *float64
			rows.Scan(&mat, &top, &a, &e, &pct)
			p := 0.0
			if pct != nil {
				p = *pct
			} else if a+e > 0 {
				p = float64(a) * 100 / float64(a+e)
			}
			if p >= 70 {
				continue
			}
			add(sugestao{Chave: "topico:" + mat + ":" + top, Tipo: "dificuldade", Materia: mat, Assunto: top, Busca: top,
				Motivo: fmt.Sprintf("Só %.0f%% de acerto neste assunto na plataforma (%d erros).", p, e),
				Pontos: 5 + float64(e)*(1-p/100)*2})
		}
		rows.Close()
	}

	// 2) listas de exercícios do banco de questões com muitos erros (última resposta de cada questão)
	if rows, err := db.Query(`WITH ult AS (SELECT q.arquivo_id, q.materia,
			(SELECT correta FROM respostas WHERE questao_id=q.id ORDER BY id DESC LIMIT 1) AS c FROM questoes q)
		SELECT u.arquivo_id, COALESCE(u.materia,''), COALESCE(a.titulo, f.nome), COALESCE(a.id,0), COALESCE(a.curso_id,0),
			SUM(u.c=0), SUM(u.c IS NOT NULL)
		FROM ult u JOIN arquivos f ON f.id=u.arquivo_id LEFT JOIN aulas a ON a.id=f.aula_id
		GROUP BY u.arquivo_id HAVING SUM(u.c=0)>=2 AND SUM(u.c=0)*1.0/SUM(u.c IS NOT NULL)>=0.4`); err == nil {
		for rows.Next() {
			var arq, aula, curso int64
			var mat, assunto string
			var erradas, resp int
			rows.Scan(&arq, &mat, &assunto, &aula, &curso, &erradas, &resp)
			if aula == 0 {
				assunto = "Lista " + strings.TrimSuffix(assunto, filepath.Ext(assunto))
			}
			add(sugestao{Chave: fmt.Sprintf("questoes:%d", arq), Tipo: "dificuldade", Materia: mat, Assunto: assunto,
				Busca: assunto, AulaID: aula, CursoID: curso,
				Motivo: fmt.Sprintf("Você errou %d de %d questões deste assunto.", erradas, resp),
				Pontos: 4 + float64(erradas)*1.5})
		}
		rows.Close()
	}

	// 3) matérias em que você mais erra os flashcards
	if rows, err := db.Query(`SELECT materia, SUM(erros), SUM(acertos) FROM flashcards GROUP BY materia
		HAVING SUM(erros)>=3 AND SUM(erros)*1.0/(SUM(erros)+SUM(acertos))>=0.35`); err == nil {
		for rows.Next() {
			var mat string
			var e, a int
			rows.Scan(&mat, &e, &a)
			add(sugestao{Chave: "cards:" + mat, Tipo: "dificuldade", Materia: mat, Assunto: "Flashcards de " + mat, Busca: mat,
				Motivo: fmt.Sprintf("Você errou %d de %d respostas nos flashcards desta matéria.", e, e+a),
				Pontos: 3 + float64(e)*0.8})
		}
		rows.Close()
	}

	// 4) aulas estudadas há muito tempo e sem revisão recente
	if rows, err := db.Query(`SELECT a.id, a.curso_id, COALESCE(a.materia,''), a.titulo,
			julianday('now','localtime') - julianday(MAX(a.estudada_em,
				COALESCE((SELECT MAX(feita_em) FROM revisoes r WHERE r.aula_id=a.id), a.estudada_em),
				COALESCE((SELECT feita_em FROM sugestoes_estado s WHERE s.chave='aula:'||a.id), a.estudada_em))) AS dias
		FROM aulas a WHERE a.estudada_em IS NOT NULL AND dias >= ?
		  AND a.id NOT IN (SELECT aula_id FROM (`+sqlRevisoesVencidas+`))`, diasAntigo()); err == nil {
		for rows.Next() {
			var id, curso int64
			var mat, tit string
			var dias float64
			rows.Scan(&id, &curso, &mat, &tit, &dias)
			add(sugestao{Chave: fmt.Sprintf("aula:%d", id), Tipo: "antigo", Materia: mat, Assunto: tit, Busca: tit, AulaID: id, CursoID: curso,
				Motivo: fmt.Sprintf("Você viu esta aula há %d dias e não revisou desde então.", int(dias)),
				Pontos: math.Min(12, 3+dias/10)})
		}
		rows.Close()
	}

	// 5) matérias paradas há mais de 2 semanas
	if rows, err := db.Query(`SELECT materia, julianday('now','localtime') - julianday(MAX(d)) AS dias FROM (
			SELECT materia, estudada_em AS d FROM aulas WHERE estudada_em IS NOT NULL
			UNION ALL SELECT materia, inicio FROM sessoes
			UNION ALL SELECT q.materia, r.em FROM respostas r JOIN questoes q ON q.id=r.questao_id
			UNION ALL SELECT a.materia, r.feita_em FROM revisoes r JOIN aulas a ON a.id=r.aula_id
			UNION ALL SELECT materia, COALESCE(atualizado_em,criado_em) FROM anotacoes
			UNION ALL SELECT substr(chave,9), feita_em FROM sugestoes_estado WHERE chave LIKE 'materia:%' AND feita_em IS NOT NULL
		) WHERE COALESCE(materia,'') NOT IN ('', 'Geral', 'Flashcards', 'Sem matéria')
		GROUP BY materia HAVING dias >= 14`); err == nil {
		for rows.Next() {
			var mat string
			var dias float64
			rows.Scan(&mat, &dias)
			add(sugestao{Chave: "materia:" + mat, Tipo: "antigo", Materia: mat, Assunto: mat, Busca: mat,
				Motivo: fmt.Sprintf("Faz %d dias que você não mexe nesta matéria.", int(dias)),
				Pontos: math.Min(11, 4+dias/7)})
		}
		rows.Close()
	}

	// tira as que já foram revisadas recentemente ou adiadas
	estado := map[string][2]string{}
	if rows, err := db.Query(`SELECT chave, COALESCE(feita_em,''), COALESCE(adiada_ate,'') FROM sugestoes_estado`); err == nil {
		for rows.Next() {
			var c, f, a string
			rows.Scan(&c, &f, &a)
			estado[c] = [2]string{f, a}
		}
		rows.Close()
	}
	agora := time.Now().Format("2006-01-02 15:04:05")
	var fora []sugestao
	for _, s := range l {
		if e, ok := estado[s.Chave]; ok {
			if e[1] != "" && e[1] > agora {
				continue
			}
			limite := time.Now().AddDate(0, 0, -esperaPorTipo[s.Tipo]).Format("2006-01-02 15:04:05")
			if e[0] != "" && e[0] > limite {
				continue
			}
		}
		fora = append(fora, s)
	}
	// "matéria parada" é redundante quando já há uma aula antiga (ou revisão pendente) da mesma matéria
	temAula := map[string]bool{}
	if rows, err := db.Query(`SELECT DISTINCT COALESCE(materia,'') FROM (` + sqlRevisoesVencidas + `)`); err == nil {
		for rows.Next() { // matéria com revisão 1/7/30 pendente já está sendo cobrada
			var m string
			rows.Scan(&m)
			temAula[m] = true
		}
		rows.Close()
	}
	for _, s := range fora {
		if strings.HasPrefix(s.Chave, "aula:") {
			temAula[s.Materia] = true
		}
	}
	unicas := fora[:0]
	for _, s := range fora {
		if strings.HasPrefix(s.Chave, "materia:") && temAula[s.Materia] {
			continue
		}
		s.Pontos = math.Round(s.Pontos*10) / 10
		unicas = append(unicas, s)
	}
	fora = unicas
	sort.SliceStable(fora, func(i, j int) bool { return fora[i].Pontos > fora[j].Pontos })
	if len(fora) > 30 {
		fora = fora[:30]
	}
	return fora
}

func getSugestoes(w http.ResponseWriter, r *http.Request) {
	l := calcularSugestoes()
	if l == nil {
		l = []sugestao{}
	}
	responder(w, map[string]any{"sugestoes": l, "intervalo": intervaloLembrete(), "antigo_dias": diasAntigo()})
}

func postSugestao(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Chave  string `json:"chave"`
		Acao   string `json:"acao"` // "feita" ou "adiar"
		Horas  int    `json:"horas"`
		AulaID int64  `json:"aula_id"`
	}
	if err := lerJSON(r, &b); err != nil || b.Chave == "" {
		falha(w, fmt.Errorf("sugestão inválida"), 400)
		return
	}
	agora := time.Now()
	switch b.Acao {
	case "feita":
		db.Exec(`INSERT INTO sugestoes_estado(chave,feita_em,adiada_ate,vezes) VALUES(?,?,NULL,1)
			ON CONFLICT(chave) DO UPDATE SET feita_em=excluded.feita_em, adiada_ate=NULL, vezes=vezes+1`,
			b.Chave, agora.Format("2006-01-02 15:04:05"))
		if b.AulaID > 0 { // revisar a aula também conta para as revisões 1/7/30
			for _, e := range []int{1, 7, 30} {
				db.Exec(`INSERT OR IGNORE INTO revisoes(aula_id,etapa) SELECT id,? FROM aulas WHERE id=? AND estudada_em IS NOT NULL`, e, b.AulaID)
			}
		}
	case "adiar":
		if b.Horas <= 0 {
			b.Horas = 24
		}
		db.Exec(`INSERT INTO sugestoes_estado(chave,adiada_ate) VALUES(?,?)
			ON CONFLICT(chave) DO UPDATE SET adiada_ate=excluded.adiada_ate`,
			b.Chave, agora.Add(time.Duration(b.Horas)*time.Hour).Format("2006-01-02 15:04:05"))
	default:
		falha(w, fmt.Errorf("ação inválida"), 400)
		return
	}
	responder(w, map[string]any{"ok": true})
}

// intervaloLembrete em minutos (0 = desligado). Padrão: a cada 90 minutos.
func intervaloLembrete() int {
	v := getConfig("lembrete_min")
	if v == "" {
		return 90
	}
	return atoi(v)
}

// getLembrete devolve UMA sugestão quando já passou o intervalo desde o último lembrete.
// Quem perguntar primeiro (a página do sistema ou a extensão) mostra; assim não aparece repetido.
func getLembrete(w http.ResponseWriter, r *http.Request) {
	intervalo := intervaloLembrete()
	if intervalo <= 0 {
		responder(w, map[string]any{})
		return
	}
	ultimo, _ := strconv.ParseInt(getConfig("lembrete_ultimo"), 10, 64)
	agora := time.Now().Unix()
	if agora-ultimo < int64(intervalo)*60 {
		responder(w, map[string]any{})
		return
	}
	l := calcularSugestoes()
	if len(l) == 0 {
		responder(w, map[string]any{})
		return
	}
	// sorteia entre as mais importantes para variar entre antigo e dificuldade
	n := min3(len(l))
	s := l[rand.Intn(n)]
	setConfig("lembrete_ultimo", strconv.FormatInt(agora, 10))
	responder(w, map[string]any{"sugestao": s, "total": len(l)})
}

func min3(n int) int {
	if n > 3 {
		return 3
	}
	return n
}

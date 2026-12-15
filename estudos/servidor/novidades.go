package main

// Novidades: importar flashcards do Prodez, apagar/renomear matérias e aulas,
// exportar datas para o Google Agenda (.ics + links), estatísticas/conquistas e simulados.

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

func registrarNovidades(m *http.ServeMux) {
	m.HandleFunc("POST /api/flashcards/importar", postImportarFlashcards)
	m.HandleFunc("DELETE /api/materias", delMateria)
	m.HandleFunc("POST /api/materias/renomear", postRenomearMateria)
	m.HandleFunc("DELETE /api/aulas/{id}", delAula)
	m.HandleFunc("POST /api/aulas/{id}", postEditarAula)
	m.HandleFunc("GET /api/agenda/eventos", getAgendaEventos)
	m.HandleFunc("GET /api/agenda.ics", getAgendaICS)
	m.HandleFunc("GET /api/estatisticas", getEstatisticas)
	m.HandleFunc("GET /api/simulado", getSimulado)
	m.HandleFunc("POST /api/simulados", postSimulado)
	m.HandleFunc("GET /api/simulados", getSimulados)
	m.HandleFunc("GET /api/ia/modelos", getModelosIA)
	m.HandleFunc("POST /api/ia/testar", postTestarIA)
}

const esquemaNovidades = `
CREATE TABLE IF NOT EXISTS simulados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT, total INTEGER, acertos INTEGER, erros INTEGER, brancos INTEGER,
  nota REAL, nota_max REAL, segundos INTEGER, por_materia TEXT,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);`

// ==================== flashcards vindos do Prodez (ou de qualquer lista) ====================

func postImportarFlashcards(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Origem string `json:"origem"`
		Cartas []struct {
			Materia string `json:"materia"`
			Frente  string `json:"frente"`
			Verso   string `json:"verso"`
		} `json:"cartas"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	if b.Origem == "" {
		b.Origem = "prodez"
	}
	novos, repetidos, invalidos := 0, 0, 0
	tx, err := db.Begin()
	if err != nil {
		falha(w, err, 500)
		return
	}
	for _, c := range b.Cartas {
		f, v := strings.TrimSpace(c.Frente), strings.TrimSpace(c.Verso)
		if f == "" || v == "" {
			invalidos++
			continue
		}
		mat := strings.TrimSpace(c.Materia)
		if mat == "" {
			mat = "Sem matéria"
		}
		var existe int
		if tx.QueryRow(`SELECT 1 FROM flashcards WHERE frente=? AND materia=?`, f, mat).Scan(&existe) == nil {
			repetidos++
			continue
		}
		if _, err := tx.Exec(`INSERT INTO flashcards(materia,frente,verso,origem) VALUES(?,?,?,?)`, mat, f, v, b.Origem); err == nil {
			novos++
		}
	}
	if err := tx.Commit(); err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, map[string]any{"novos": novos, "repetidos": repetidos, "invalidos": invalidos})
}

// ==================== apagar / renomear ====================

// tabelas que guardam o nome da matéria
var tabelasMateria = []string{"arquivos", "videos", "aulas", "questoes", "flashcards", "anotacoes", "sessoes", "desempenho_materia", "topicos_erro"}

func delMateria(w http.ResponseWriter, r *http.Request) {
	nome := strings.TrimSpace(r.URL.Query().Get("nome"))
	if nome == "" {
		falha(w, fmt.Errorf("informe a matéria"), 400)
		return
	}
	cont := map[string]int64{}
	// arquivos e vídeos: apaga também do pendrive
	for _, t := range []string{"arquivos", "videos"} {
		l, _ := linhas(db.Query(`SELECT id, caminho FROM `+t+` WHERE materia=?`, nome))
		for _, x := range l {
			if c, ok := x["caminho"].(string); ok && c != "" {
				os.Remove(filepath.Join(dadosDir, filepath.FromSlash(c)))
			}
			if t == "arquivos" {
				db.Exec(`DELETE FROM arquivos_fts WHERE rowid=?`, x["id"])
			}
		}
	}
	for _, t := range tabelasMateria {
		if t == "aulas" && r.URL.Query().Get("aulas") != "1" {
			continue
		}
		res, err := db.Exec(`DELETE FROM `+t+` WHERE materia=?`, nome)
		if err == nil {
			n, _ := res.RowsAffected()
			cont[t] = n
		}
	}
	// pasta da matéria (só se ficou vazia de arquivos que não conhecemos)
	pasta := filepath.Join(dadosDir, "materias", nomeSeguro(nome))
	removerPastasVazias(pasta)
	responder(w, map[string]any{"ok": true, "apagados": cont})
}

func removerPastasVazias(p string) {
	ents, err := os.ReadDir(p)
	if err != nil {
		return
	}
	for _, e := range ents {
		if e.IsDir() {
			removerPastasVazias(filepath.Join(p, e.Name()))
		}
	}
	if ents, _ = os.ReadDir(p); len(ents) == 0 {
		os.Remove(p)
	}
}

// renomear também serve para JUNTAR duas matérias (ex.: "Português" e "Língua Portuguesa")
func postRenomearMateria(w http.ResponseWriter, r *http.Request) {
	var b struct{ De, Para string }
	if err := lerJSON(r, &b); err != nil || strings.TrimSpace(b.De) == "" || strings.TrimSpace(b.Para) == "" {
		falha(w, fmt.Errorf("informe o nome atual e o novo"), 400)
		return
	}
	de, para := strings.TrimSpace(b.De), strings.TrimSpace(b.Para)
	cont := map[string]int64{}
	for _, t := range tabelasMateria {
		q := `UPDATE ` + t + ` SET materia=? WHERE materia=?`
		if t == "desempenho_materia" || t == "topicos_erro" || t == "flashcards" {
			q = `UPDATE OR IGNORE ` + t + ` SET materia=? WHERE materia=?` // chaves únicas: o que colidir fica no nome antigo
		}
		if res, err := db.Exec(q, para, de); err == nil {
			n, _ := res.RowsAffected()
			cont[t] = n
		}
	}
	db.Exec(`UPDATE arquivos_fts SET materia=? WHERE materia=?`, para, de)
	responder(w, map[string]any{"ok": true, "alterados": cont})
}

func delAula(w http.ResponseWriter, r *http.Request) {
	res, err := db.Exec(`DELETE FROM aulas WHERE id=?`, r.PathValue("id"))
	if err != nil {
		falha(w, err, 500)
		return
	}
	n, _ := res.RowsAffected()
	responder(w, map[string]any{"ok": n > 0})
}

func postEditarAula(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Titulo  *string `json:"titulo"`
		Materia *string `json:"materia"`
		Semana  *int    `json:"semana"`
		Dia     *string `json:"dia"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	id := r.PathValue("id")
	if b.Titulo != nil && strings.TrimSpace(*b.Titulo) != "" {
		db.Exec(`UPDATE aulas SET titulo=? WHERE id=?`, strings.TrimSpace(*b.Titulo), id)
	}
	if b.Materia != nil {
		db.Exec(`UPDATE aulas SET materia=? WHERE id=?`, strings.TrimSpace(*b.Materia), id)
	}
	if b.Semana != nil {
		db.Exec(`UPDATE aulas SET semana=? WHERE id=?`, *b.Semana, id)
	}
	if b.Dia != nil {
		db.Exec(`UPDATE aulas SET dia=? WHERE id=?`, *b.Dia, id)
	}
	responder(w, map[string]any{"ok": true})
}

// ==================== Google Agenda ====================

type eventoAgenda struct {
	Chave     string `json:"chave"`
	Titulo    string `json:"titulo"`
	Data      string `json:"data"` // AAAA-MM-DD
	Descricao string `json:"descricao"`
	Grupo     string `json:"grupo"` // edital, plano, revisao
	Google    string `json:"google"`
	Minutos   int    `json:"minutos,omitempty"` // aulas do dia: soma da duração (real, quando lida)
}

// linkGoogle: abre o Google Agenda já com o evento preenchido (dia inteiro); a pessoa só clica em Salvar.
func linkGoogle(titulo, data, desc string) string {
	t, err := time.Parse("2006-01-02", data)
	if err != nil {
		return ""
	}
	v := url.Values{}
	v.Set("action", "TEMPLATE")
	v.Set("text", titulo)
	v.Set("dates", t.Format("20060102")+"/"+t.AddDate(0, 0, 1).Format("20060102"))
	v.Set("details", desc)
	return "https://calendar.google.com/calendar/render?" + v.Encode()
}

func eventosAgenda(q url.Values) []eventoAgenda {
	var evs []eventoAgenda
	add := func(chave, titulo, data, desc, grupo string) {
		if len(data) < 10 {
			return
		}
		data = data[:10]
		if _, err := time.Parse("2006-01-02", data); err != nil {
			return
		}
		evs = append(evs, eventoAgenda{Chave: chave, Titulo: titulo, Data: data, Descricao: desc, Grupo: grupo, Google: linkGoogle(titulo, data, desc)})
	}
	ed := q.Get("edital")
	if ed != "" && ed != "0" {
		sqlq := `SELECT e.id, COALESCE(json_extract(COALESCE(e.analise,e.analise_local),'$.concurso'), e.nome), j.key,
			COALESCE(json_extract(j.value,'$.evento'),''), COALESCE(json_extract(j.value,'$.data'),''),
			COALESCE(json_extract(j.value,'$.data_texto'),''), COALESCE(json_extract(j.value,'$.observacao'),'')
			FROM editais e, json_each(json_extract(COALESCE(e.analise,e.analise_local),'$.cronograma')) j WHERE json_valid(COALESCE(e.analise,e.analise_local))`
		var args []any
		if ed != "todos" {
			sqlq += ` AND e.id=?`
			args = append(args, ed)
		}
		rows, err := db.Query(sqlq, args...)
		if err == nil {
			for rows.Next() {
				var id, k int64
				var conc, ev, data, dt, obs string
				rows.Scan(&id, &conc, &k, &ev, &data, &dt, &obs)
				desc := strings.TrimSpace(conc + "\n" + dt + "\n" + obs)
				add(fmt.Sprintf("edital-%d-%d", id, k), "📋 "+ev+" — "+conc, data, desc, "edital")
			}
			rows.Close()
		}
	}
	if q.Get("plano") == "1" {
		cursos, _ := linhas(db.Query(`SELECT id, nome FROM cursos`))
		for _, c := range cursos {
			cid, _ := c["id"].(int64)
			p, err := calcularPlano(cid)
			if err != nil {
				continue
			}
			datas, _ := p["datas"].(map[string]string)
			minutos, _ := p["minutos"].(map[string]int)
			aulas, _ := linhas(db.Query(`SELECT id, materia, titulo FROM aulas WHERE curso_id=? AND estudada_em IS NULL AND COALESCE(concluida,0)=0 ORDER BY semana, ordem`, cid))
			// agrupa por dia: um evento por dia com as aulas daquele dia
			porDia := map[string][]string{}
			minDia := map[string]int{}
			for _, a := range aulas {
				id := fmt.Sprint(a["id"])
				d := datas[id]
				if d == "" || d < hoje() {
					continue
				}
				porDia[d] = append(porDia[d], fmt.Sprintf("• %v — %v (%s)", a["materia"], a["titulo"], fmtMin(minutos[id])))
				minDia[d] += minutos[id]
			}
			for d, l := range porDia {
				add(fmt.Sprintf("plano-%d-%s", cid, d), fmt.Sprintf("📚 %d aula(s) · %s — %v", len(l), fmtMin(minDia[d]), c["nome"]), d, strings.Join(l, "\n"), "plano")
				evs[len(evs)-1].Minutos = minDia[d]
			}
		}
	}
	if q.Get("revisoes") == "1" {
		// revisões de 1, 7 e 30 dias que ainda vão vencer (próximos 60 dias): um evento por dia
		rev, _ := linhas(db.Query(`SELECT date(a.estudada_em, '+' || e.etapa || ' day') AS data, e.etapa, a.materia, a.titulo
			FROM aulas a, (SELECT 1 AS etapa UNION ALL SELECT 7 UNION ALL SELECT 30) e
			WHERE a.estudada_em IS NOT NULL
			  AND date(a.estudada_em, '+' || e.etapa || ' day') >= date('now','localtime')
			  AND date(a.estudada_em, '+' || e.etapa || ' day') <= date('now','localtime','+60 day')
			  AND NOT EXISTS (SELECT 1 FROM revisoes r WHERE r.aula_id=a.id AND r.etapa>=e.etapa)
			ORDER BY 1`))
		porDia := map[string][]string{}
		for _, r := range rev {
			d, _ := r["data"].(string)
			porDia[d] = append(porDia[d], fmt.Sprintf("• %v — %v (revisão de %v dia(s))", r["materia"], r["titulo"], r["etapa"]))
		}
		for d, l := range porDia {
			add("revisao-"+d, fmt.Sprintf("🔁 %d revisão(ões)", len(l)), d, strings.Join(l, "\n"), "revisao")
			evs[len(evs)-1].Minutos = min(120, 10*len(l))
		}
	}
	sort.Slice(evs, func(i, j int) bool { return evs[i].Data < evs[j].Data })
	return evs
}

func getAgendaEventos(w http.ResponseWriter, r *http.Request) {
	evs := eventosAgenda(r.URL.Query())
	if evs == nil {
		evs = []eventoAgenda{}
	}
	responder(w, evs)
}

func icsEscapar(s string) string {
	r := strings.NewReplacer(`\`, `\\`, ";", `\;`, ",", `\,`, "\r", "", "\n", `\n`)
	return r.Replace(s)
}

// dobra linhas longas (RFC 5545: até 75 octetos por linha)
func icsLinha(sb *strings.Builder, s string) {
	b := []byte(s)
	for len(b) > 74 {
		corte := 74
		for corte > 0 && b[corte]&0xC0 == 0x80 { // não corta no meio de um caractere UTF-8
			corte--
		}
		sb.Write(b[:corte])
		sb.WriteString("\r\n ")
		b = b[corte:]
	}
	sb.Write(b)
	sb.WriteString("\r\n")
}

func gerarICS(evs []eventoAgenda, lembreteDias int) string {
	var sb strings.Builder
	agora := time.Now().UTC().Format("20060102T150405Z")
	for _, l := range []string{"BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Estudos Pendrive//PT-BR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Estudos — concurso"} {
		icsLinha(&sb, l)
	}
	for _, e := range evs {
		t, _ := time.Parse("2006-01-02", e.Data)
		icsLinha(&sb, "BEGIN:VEVENT")
		icsLinha(&sb, "UID:"+e.Chave+"@estudos-pendrive")
		icsLinha(&sb, "DTSTAMP:"+agora)
		icsLinha(&sb, "DTSTART;VALUE=DATE:"+t.Format("20060102"))
		icsLinha(&sb, "DTEND;VALUE=DATE:"+t.AddDate(0, 0, 1).Format("20060102"))
		icsLinha(&sb, "SUMMARY:"+icsEscapar(e.Titulo))
		if e.Descricao != "" {
			icsLinha(&sb, "DESCRIPTION:"+icsEscapar(e.Descricao))
		}
		icsLinha(&sb, "TRANSP:TRANSPARENT")
		if e.Grupo == "edital" && lembreteDias > 0 {
			icsLinha(&sb, "BEGIN:VALARM")
			icsLinha(&sb, "ACTION:DISPLAY")
			icsLinha(&sb, "DESCRIPTION:"+icsEscapar(e.Titulo))
			icsLinha(&sb, fmt.Sprintf("TRIGGER:-P%dD", lembreteDias))
			icsLinha(&sb, "END:VALARM")
		}
		icsLinha(&sb, "END:VEVENT")
	}
	icsLinha(&sb, "END:VCALENDAR")
	return sb.String()
}

func getAgendaICS(w http.ResponseWriter, r *http.Request) {
	evs := eventosAgenda(r.URL.Query())
	dias := 1
	if d, err := strconv.Atoi(r.URL.Query().Get("lembrete")); err == nil && d >= 0 && d <= 30 {
		dias = d
	}
	w.Header().Set("Content-Type", "text/calendar; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="estudos-agenda.ics"`)
	w.Write([]byte(gerarICS(evs, dias)))
}

// ==================== estatísticas e conquistas ====================

func getEstatisticas(w http.ResponseWriter, r *http.Request) {
	// minutos por dia (último ano): sessões do sistema + o maior "tempo de hoje" lido do Prodez
	porDia := map[string]int{}
	rows, err := db.Query(`SELECT date(inicio), SUM(minutos) FROM sessoes WHERE inicio >= date('now','localtime','-371 day') GROUP BY 1`)
	if err == nil {
		for rows.Next() {
			var d string
			var m int
			rows.Scan(&d, &m)
			porDia[d] += m
		}
		rows.Close()
	}
	rows, err = db.Query(`SELECT data, COALESCE(tempo_hoje_min,0) FROM painel WHERE data >= date('now','localtime','-371 day')`)
	if err == nil {
		for rows.Next() {
			var d string
			var m int
			rows.Scan(&d, &m)
			if m > porDia[d] {
				porDia[d] = m
			}
		}
		rows.Close()
	}
	// dias com qualquer atividade (aula estudada, questão, card) contam para a sequência
	ativos := map[string]bool{}
	for d, m := range porDia {
		if m > 0 {
			ativos[d] = true
		}
	}
	for _, q := range []string{
		`SELECT DISTINCT date(em) FROM respostas`,
		`SELECT DISTINCT date(estudada_em) FROM aulas WHERE estudada_em IS NOT NULL`,
		`SELECT DISTINCT date(feita_em) FROM revisoes`,
	} {
		if rs, err := db.Query(q); err == nil {
			for rs.Next() {
				var d string
				rs.Scan(&d)
				ativos[d] = true
			}
			rs.Close()
		}
	}
	seq, maior, atual := 0, 0, 0
	dia := time.Now()
	if !ativos[dia.Format("2006-01-02")] {
		dia = dia.AddDate(0, 0, -1) // hoje ainda não estudou: não quebra a sequência
	}
	for ativos[dia.Format("2006-01-02")] {
		seq++
		dia = dia.AddDate(0, 0, -1)
	}
	var ds []string
	for d := range ativos {
		ds = append(ds, d)
	}
	sort.Strings(ds)
	var ant time.Time
	for _, d := range ds {
		t, err := time.Parse("2006-01-02", d)
		if err != nil {
			continue
		}
		if !ant.IsZero() && t.Sub(ant) == 24*time.Hour {
			atual++
		} else {
			atual = 1
		}
		if atual > maior {
			maior = atual
		}
		ant = t
	}

	porMateria, _ := linhas(db.Query(`SELECT materia, SUM(minutos) AS minutos FROM sessoes WHERE COALESCE(materia,'')<>'' GROUP BY 1 ORDER BY 2 DESC LIMIT 12`))
	acertoMateria, _ := linhas(db.Query(`SELECT q.materia, COUNT(*) AS total, SUM(r.correta) AS acertos,
		ROUND(100.0*SUM(r.correta)/COUNT(*),0) AS pct FROM respostas r JOIN questoes q ON q.id=r.questao_id
		WHERE r.correta IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 12`))
	semanas, _ := linhas(db.Query(`SELECT strftime('%Y-%W', em) AS semana, MIN(date(em)) AS inicio, COUNT(*) AS total, SUM(correta) AS acertos
		FROM respostas WHERE correta IS NOT NULL AND em >= date('now','localtime','-84 day') GROUP BY 1 ORDER BY 1`))

	var tot struct{ minutos, aulas, questoes, acertos, cards, cardsDominados, notas, arquivos, simulados, revisoes int }
	db.QueryRow(`SELECT COALESCE(SUM(minutos),0) FROM sessoes`).Scan(&tot.minutos)
	var minProdez int
	db.QueryRow(`SELECT COALESCE(MAX(tempo_total_min),0) FROM painel`).Scan(&minProdez)
	if minProdez > tot.minutos {
		tot.minutos = minProdez
	}
	db.QueryRow(`SELECT COUNT(*) FROM aulas WHERE estudada_em IS NOT NULL OR COALESCE(concluida,0)=1`).Scan(&tot.aulas)
	db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(correta),0) FROM respostas`).Scan(&tot.questoes, &tot.acertos)
	db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(intervalo>=21),0) FROM flashcards`).Scan(&tot.cards, &tot.cardsDominados)
	db.QueryRow(`SELECT COUNT(*) FROM anotacoes`).Scan(&tot.notas)
	db.QueryRow(`SELECT COUNT(*) FROM arquivos`).Scan(&tot.arquivos)
	db.QueryRow(`SELECT COUNT(*) FROM simulados`).Scan(&tot.simulados)
	db.QueryRow(`SELECT COUNT(*) FROM revisoes`).Scan(&tot.revisoes)

	// XP: 1 por minuto, 10 por aula, 2 por questão (+3 se acertou), 1 por revisão de card, 15 por revisão de aula, 50 por simulado
	var revCards int
	db.QueryRow(`SELECT COALESCE(SUM(acertos+erros),0) FROM flashcards`).Scan(&revCards)
	xp := tot.minutos + tot.aulas*10 + tot.questoes*2 + tot.acertos*3 + revCards + tot.revisoes*15 + tot.simulados*50
	nivel, base, prox := 1, 0, 200
	for xp >= prox {
		nivel++
		base = prox
		prox += 200 + (nivel-1)*100
	}

	type conquista struct {
		Icone, Nome, Desc string
		Feita             bool
		Progresso         int
	}
	pct := func(v, alvo int) int {
		if v >= alvo {
			return 100
		}
		return v * 100 / alvo
	}
	cq := []conquista{
		{"🌱", "Primeiro passo", "Estude a primeira aula", tot.aulas >= 1, pct(tot.aulas, 1)},
		{"📚", "Maratonista", "50 aulas estudadas", tot.aulas >= 50, pct(tot.aulas, 50)},
		{"🏛️", "Centurião", "200 aulas estudadas", tot.aulas >= 200, pct(tot.aulas, 200)},
		{"🔥", "Uma semana firme", "7 dias seguidos", maior >= 7, pct(maior, 7)},
		{"☄️", "Imparável", "30 dias seguidos", maior >= 30, pct(maior, 30)},
		{"✍️", "Resolvedor", "100 questões", tot.questoes >= 100, pct(tot.questoes, 100)},
		{"🎯", "Mil questões", "1.000 questões", tot.questoes >= 1000, pct(tot.questoes, 1000)},
		{"🃏", "Memória de elefante", "50 flashcards dominados", tot.cardsDominados >= 50, pct(tot.cardsDominados, 50)},
		{"⏱️", "100 horas", "100 h de estudo", tot.minutos >= 6000, pct(tot.minutos, 6000)},
		{"🧪", "Simulado feito", "Faça um simulado", tot.simulados >= 1, pct(tot.simulados, 1)},
		{"🔁", "Revisor", "20 revisões de aula", tot.revisoes >= 20, pct(tot.revisoes, 20)},
		{"📝", "Caderno em dia", "20 anotações", tot.notas >= 20, pct(tot.notas, 20)},
	}
	conq := make([]map[string]any, 0, len(cq))
	for _, c := range cq {
		conq = append(conq, map[string]any{"icone": c.Icone, "nome": c.Nome, "desc": c.Desc, "feita": c.Feita, "progresso": c.Progresso})
	}
	responder(w, map[string]any{
		"dias": porDia, "ativos": len(ativos), "sequencia": seq, "maior_sequencia": maior,
		"por_materia": porMateria, "acerto_materia": acertoMateria, "semanas": semanas,
		"totais": map[string]int{"minutos": tot.minutos, "aulas": tot.aulas, "questoes": tot.questoes, "acertos": tot.acertos,
			"flashcards": tot.cards, "dominados": tot.cardsDominados, "notas": tot.notas, "arquivos": tot.arquivos, "simulados": tot.simulados, "revisoes": tot.revisoes},
		"xp": xp, "nivel": nivel, "nivel_base": base, "nivel_prox": prox, "conquistas": conq,
	})
}

// ==================== simulado ====================

func semAcento(s string) string {
	r := strings.NewReplacer("á", "a", "à", "a", "â", "a", "ã", "a", "é", "e", "ê", "e", "í", "i", "ó", "o", "ô", "o", "õ", "o", "ú", "u", "ç", "c")
	return r.Replace(strings.ToLower(strings.TrimSpace(s)))
}

// parecida: "Língua Portuguesa" ≈ "Português", "Direito Penal" ≈ "Noções de Direito Penal"
func materiaParecida(a, b string) bool {
	a, b = semAcento(a), semAcento(b)
	if a == "" || b == "" {
		return false
	}
	if strings.Contains(a, b) || strings.Contains(b, a) {
		return true
	}
	if strings.HasPrefix(a, "portugu") || strings.HasPrefix(b, "portugu") || strings.Contains(a, "lingua portuguesa") || strings.Contains(b, "lingua portuguesa") {
		return strings.Contains(a, "portugu") && strings.Contains(b, "portugu")
	}
	pal := func(s string) map[string]bool {
		m := map[string]bool{}
		for _, p := range strings.FieldsFunc(s, func(r rune) bool { return r == ' ' || r == ',' || r == '-' || r == '/' }) {
			if len(p) > 3 && p != "nocoes" && p != "direito" && p != "conhecimentos" {
				m[p] = true
			}
		}
		return m
	}
	pa, pb := pal(a), pal(b)
	for p := range pa {
		if pb[p] {
			return true
		}
	}
	return false
}

func getSimulado(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	n, _ := strconv.Atoi(q.Get("n"))
	if n <= 0 || n > 200 {
		n = 30
	}
	todas, err := linhas(db.Query(`SELECT id,materia,numero,tipo,enunciado,alternativas FROM questoes WHERE COALESCE(gabarito,'')<>''`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	porMat := map[string][]map[string]any{}
	for _, x := range todas {
		m, _ := x["materia"].(string)
		porMat[m] = append(porMat[m], x)
	}
	escolher := map[string]bool{}
	if ms := q.Get("materias"); ms != "" {
		for _, m := range strings.Split(ms, "|") {
			escolher[m] = true
		}
	}
	// pesos: pela prova objetiva do edital (nº de questões de cada disciplina), senão igual
	pesos := map[string]float64{}
	if ed := q.Get("edital"); ed != "" {
		rows, err := db.Query(`SELECT COALESCE(json_extract(j.value,'$.nome'),''), COALESCE(json_extract(j.value,'$.questoes'),'')
			FROM editais e, json_each(json_extract(COALESCE(e.analise,e.analise_local),'$.prova_objetiva.disciplinas')) j WHERE e.id=? AND json_valid(COALESCE(e.analise,e.analise_local))`, ed)
		if err == nil {
			for rows.Next() {
				var nome, qs string
				rows.Scan(&nome, &qs)
				v, _ := strconv.ParseFloat(strings.TrimSpace(strings.Fields(qs + " 0")[0]), 64)
				if v <= 0 {
					v = 1
				}
				for m := range porMat {
					if materiaParecida(m, nome) {
						pesos[m] += v
					}
				}
			}
			rows.Close()
		}
	}
	var mats []string
	for m := range porMat {
		if len(escolher) > 0 && !escolher[m] {
			continue
		}
		if len(pesos) > 0 && pesos[m] == 0 && len(escolher) == 0 {
			continue
		}
		mats = append(mats, m)
	}
	sort.Strings(mats)
	if len(mats) == 0 {
		responder(w, map[string]any{"questoes": []any{}, "materias": []any{}})
		return
	}
	soma := 0.0
	for _, m := range mats {
		if pesos[m] == 0 {
			pesos[m] = 1
		}
		soma += pesos[m]
	}
	rnd := rand.New(rand.NewSource(time.Now().UnixNano()))
	var saida []map[string]any
	resto := n
	for i, m := range mats {
		qt := int(float64(n)*pesos[m]/soma + 0.5)
		if i == len(mats)-1 {
			qt = resto
		}
		if qt > len(porMat[m]) {
			qt = len(porMat[m])
		}
		if qt < 0 {
			qt = 0
		}
		l := porMat[m]
		rnd.Shuffle(len(l), func(a, b int) { l[a], l[b] = l[b], l[a] })
		saida = append(saida, l[:qt]...)
		resto -= qt
	}
	// completa com sobras se alguma matéria tinha poucas questões
	if resto > 0 {
		usadas := map[any]bool{}
		for _, x := range saida {
			usadas[x["id"]] = true
		}
		for _, m := range mats {
			for _, x := range porMat[m] {
				if resto == 0 {
					break
				}
				if !usadas[x["id"]] {
					saida = append(saida, x)
					usadas[x["id"]] = true
					resto--
				}
			}
		}
	}
	rnd.Shuffle(len(saida), func(a, b int) { saida[a], saida[b] = saida[b], saida[a] })
	for _, x := range saida {
		if t, ok := x["alternativas"].(string); ok {
			var alts any
			if json.Unmarshal([]byte(t), &alts) == nil {
				x["alternativas"] = alts
			}
		}
	}
	if saida == nil {
		saida = []map[string]any{}
	}
	responder(w, map[string]any{"questoes": saida, "materias": mats, "pesos": pesos})
}

func postSimulado(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Nome       string  `json:"nome"`
		Total      int     `json:"total"`
		Acertos    int     `json:"acertos"`
		Erros      int     `json:"erros"`
		Brancos    int     `json:"brancos"`
		Nota       float64 `json:"nota"`
		NotaMax    float64 `json:"nota_max"`
		Segundos   int     `json:"segundos"`
		PorMateria any     `json:"por_materia"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	pm := "[]"
	if b.PorMateria != nil {
		if j, err := jsonTexto(b.PorMateria); err == nil {
			pm = j
		}
	}
	res, err := db.Exec(`INSERT INTO simulados(nome,total,acertos,erros,brancos,nota,nota_max,segundos,por_materia) VALUES(?,?,?,?,?,?,?,?,?)`,
		b.Nome, b.Total, b.Acertos, b.Erros, b.Brancos, b.Nota, b.NotaMax, b.Segundos, pm)
	if err != nil {
		falha(w, err, 500)
		return
	}
	if b.Segundos > 60 {
		db.Exec(`INSERT INTO sessoes(materia,minutos,inicio,tipo) VALUES('',?,datetime('now','localtime'),'simulado')`, b.Segundos/60)
	}
	id, _ := res.LastInsertId()
	responder(w, map[string]any{"ok": true, "id": id})
}

func getSimulados(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT * FROM simulados ORDER BY id DESC LIMIT 50`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func jsonTexto(v any) (string, error) {
	b, err := json.Marshal(v)
	return string(b), err
}

// ==================== IA: modelos e teste da chave ====================

func getModelosIA(w http.ResponseWriter, r *http.Request) {
	chave := getConfig("gemini_chave")
	if chave == "" {
		responder(w, map[string]any{"modelos": ordemModelos("", nil), "online": false})
		return
	}
	d := modelosDisponiveis(chave)
	responder(w, map[string]any{"modelos": ordemModelos("", d), "online": d != nil, "atual": getConfig("gemini_modelo")})
}

func postTestarIA(w http.ResponseWriter, r *http.Request) {
	ini := time.Now()
	resp, err := chamarGemini("Responda só com a palavra OK.", []conteudoIA{{"user", []parteIA{{Text: "teste"}}}}, false, 40*time.Second)
	if err != nil {
		falha(w, err, 502)
		return
	}
	responder(w, map[string]any{"ok": true, "modelo": getConfig("gemini_modelo"), "resposta": strings.TrimSpace(resp), "ms": time.Since(ini).Milliseconds()})
}

func fmtMin(m int) string {
	if m <= 0 {
		return "?"
	}
	if m < 60 {
		return fmt.Sprintf("%d min", m)
	}
	if m%60 == 0 {
		return fmt.Sprintf("%dh", m/60)
	}
	return fmt.Sprintf("%dh%02d", m/60, m%60)
}

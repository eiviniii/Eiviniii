package main

// Plano do curso: % concluído, aulas acumuladas (o que ficou para trás vai somando para o dia seguinte),
// horas que faltam na semana e no curso, e previsão de término no seu ritmo.

import (
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
)

func registrarPlano(m *http.ServeMux) {
	m.HandleFunc("GET /api/plano", getPlanos)
	m.HandleFunc("GET /api/cursos/{id}/plano", getPlano)
	m.HandleFunc("POST /api/cursos/{id}/plano", postPlano)
}

const minPorAulaPadrao = 30

type aulaPlano struct {
	ID       int64  `json:"id"`
	Semana   int    `json:"semana"`
	Dia      string `json:"dia"`
	Ordem    int    `json:"ordem"`
	Materia  string `json:"materia"`
	Titulo   string `json:"titulo"`
	Data     string `json:"data,omitempty"`
	Minutos  int    `json:"minutos"`
	Atrasada bool   `json:"atrasada,omitempty"`
	Real     bool   `json:"real,omitempty"` // duração lida do vídeo da aula
	URL      string `json:"url,omitempty"`
	feita    bool
	estudada string
}

type resumoPeriodo struct {
	Total     int `json:"total"`
	Feitas    int `json:"feitas"`
	Restantes int `json:"restantes"`
	Minutos   int `json:"minutos_restantes"`
}

// deslocamento do dia dentro da semana (Semana 1 começa na segunda-feira de data_inicio)
func offsetDia(dia string) (int, bool) {
	d := strings.ToLower(strings.TrimSpace(dia))
	d = strings.NewReplacer("ç", "c", "á", "a", "-feira", "", " feira", "").Replace(d)
	for i, nome := range []string{"segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo"} {
		if strings.HasPrefix(d, nome) || (len(d) >= 3 && strings.HasPrefix(nome, d)) {
			return i, true
		}
	}
	// "Dia 3"
	var n int
	if _, err := fmt.Sscanf(d, "dia %d", &n); err == nil && n >= 1 {
		return (n - 1) % 7, true
	}
	return 0, false
}

func segundaDaSemana(t time.Time) time.Time {
	t = time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.Local)
	wd := (int(t.Weekday()) + 6) % 7 // segunda = 0
	return t.AddDate(0, 0, -wd)
}

func dataLocal(s string) (time.Time, bool) {
	if len(s) < 10 {
		return time.Time{}, false
	}
	t, err := time.ParseInLocation("2006-01-02", s[:10], time.Local)
	return t, err == nil
}

func calcularPlano(cursoID int64) (map[string]any, error) {
	var nome, criado string
	var inicioCfg *string
	var minAula *int
	if err := db.QueryRow(`SELECT nome, COALESCE(criado_em,''), data_inicio, min_por_aula FROM cursos WHERE id=?`, cursoID).
		Scan(&nome, &criado, &inicioCfg, &minAula); err != nil {
		return nil, fmt.Errorf("curso não encontrado")
	}
	padrao := minPorAulaPadrao
	if minAula != nil && *minAula > 0 {
		padrao = *minAula
	}
	rows, err := db.Query(`SELECT id, COALESCE(semana,0), COALESCE(dia,''), COALESCE(ordem,0), COALESCE(materia,''), COALESCE(titulo,''),
		COALESCE(estudada_em,''), COALESCE(concluida,0), COALESCE(duracao_min,0), COALESCE(duracao_real,0), COALESCE(url,'') FROM aulas WHERE curso_id=? ORDER BY semana, ordem`, cursoID)
	if err != nil {
		return nil, err
	}
	var aulas []*aulaPlano
	primeiraEstudada := ""
	for rows.Next() {
		a := &aulaPlano{}
		var conc, real int
		rows.Scan(&a.ID, &a.Semana, &a.Dia, &a.Ordem, &a.Materia, &a.Titulo, &a.estudada, &conc, &a.Minutos, &real, &a.URL)
		a.feita = a.estudada != "" || conc == 1
		a.Real = real == 1 && a.Minutos > 0
		if a.estudada != "" && a.Semana > 0 && (primeiraEstudada == "" || a.estudada < primeiraEstudada) {
			primeiraEstudada = a.estudada
		}
		aulas = append(aulas, a)
	}
	rows.Close()
	medidas, estimadas := estimarDuracoes(aulas, padrao, minAula != nil && *minAula > 0)

	// início da Semana 1: o que você configurou; senão, a semana da primeira aula estudada; senão, a semana em que o curso foi capturado
	estimado := true
	var inicio time.Time
	if inicioCfg != nil {
		if t, ok := dataLocal(*inicioCfg); ok {
			inicio, estimado = t, false
		}
	}
	if estimado {
		base := time.Now()
		if t, ok := dataLocal(primeiraEstudada); ok {
			base = t
		} else if t, ok := dataLocal(criado); ok {
			base = t
		}
		inicio = segundaDaSemana(base)
	}
	hoje := segundaDaSemana(time.Now()).AddDate(0, 0, (int(time.Now().Weekday())+6)%7)
	semanaAtual := int(hoje.Sub(inicio).Hours()/24)/7 + 1

	var total, feitas, minRest int
	var fimCrono time.Time
	semana := resumoPeriodo{}
	var paraHoje []*aulaPlano
	minHoje, minAtrasadas, qtdHoje, qtdAtrasadas := 0, 0, 0, 0
	feitas14 := 0
	limite14 := time.Now().AddDate(0, 0, -14).Format("2006-01-02")
	for _, a := range aulas {
		total++
		if a.feita {
			feitas++
			if a.estudada >= limite14 {
				feitas14++
			}
		} else {
			minRest += a.Minutos
		}
		if a.Semana <= 0 {
			continue // extras/bônus: sem dia marcado
		}
		off, _ := offsetDia(a.Dia)
		d := inicio.AddDate(0, 0, (a.Semana-1)*7+off)
		a.Data = d.Format("2006-01-02")
		if d.After(fimCrono) {
			fimCrono = d
		}
		if a.Semana == semanaAtual {
			semana.Total++
			if a.feita {
				semana.Feitas++
			} else {
				semana.Restantes++
				semana.Minutos += a.Minutos
			}
		}
		if a.feita {
			continue
		}
		if d.Before(hoje) {
			a.Atrasada = true
			qtdAtrasadas++
			minAtrasadas += a.Minutos
			paraHoje = append(paraHoje, a)
		} else if d.Equal(hoje) {
			qtdHoje++
			minHoje += a.Minutos
			paraHoje = append(paraHoje, a)
		}
	}
	// atrasadas que são de semanas anteriores também entram nas "horas que faltam da semana"
	semanaComAtraso := semana.Minutos
	for _, a := range paraHoje {
		if a.Atrasada && a.Semana < semanaAtual {
			semanaComAtraso += a.Minutos
		}
	}
	sort.SliceStable(paraHoje, func(i, j int) bool {
		if paraHoje[i].Data != paraHoje[j].Data {
			return paraHoje[i].Data < paraHoje[j].Data
		}
		return paraHoje[i].Ordem < paraHoje[j].Ordem
	})
	pct := 0.0
	if total > 0 {
		pct = math.Round(float64(feitas)*1000/float64(total)) / 10
	}
	restantes := total - feitas
	res := map[string]any{
		"curso_id": cursoID, "nome": nome, "data_inicio": inicio.Format("2006-01-02"), "inicio_estimado": estimado,
		"min_por_aula": padrao, "aulas_medidas": medidas, "aulas_estimadas": estimadas, "total": total, "feitas": feitas, "pct": pct,
		"restantes": restantes, "min_restantes": minRest,
		"semana_atual": semanaAtual, "semana": semana, "semana_min_com_atraso": semanaComAtraso,
		"hoje_qtd": qtdHoje, "hoje_min": minHoje, "atrasadas_qtd": qtdAtrasadas, "atrasadas_min": minAtrasadas,
		"para_hoje": paraHoje, "para_hoje_min": minHoje + minAtrasadas,
	}
	if paraHoje == nil {
		res["para_hoje"] = []*aulaPlano{}
	}
	if !fimCrono.IsZero() {
		res["fim_cronograma"] = fimCrono.Format("2006-01-02")
	}
	// ritmo: aulas feitas por dia desde o início (as concluídas na plataforma não têm data);
	// se o início é recente, usa as aulas marcadas nos últimos 14 dias
	ritmo := float64(feitas14) / 14
	if dec := int(hoje.Sub(inicio).Hours()/24) + 1; dec >= 7 && feitas > 0 {
		ritmo = math.Max(ritmo, float64(feitas)/float64(dec))
	}
	res["ritmo_aulas_dia"] = math.Round(ritmo*10) / 10
	if ritmo > 0 && restantes > 0 {
		dias := int(math.Ceil(float64(restantes) / ritmo))
		res["fim_no_ritmo"] = time.Now().AddDate(0, 0, dias).Format("2006-01-02")
	}
	datas := map[string]string{}
	minutos := map[string]int{}
	for _, a := range aulas {
		if a.Data != "" {
			datas[strconv.FormatInt(a.ID, 10)] = a.Data
		}
		minutos[strconv.FormatInt(a.ID, 10)] = a.Minutos
	}
	res["datas"] = datas
	res["minutos"] = minutos
	return res, nil
}

func getPlano(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	p, err := calcularPlano(id)
	if err != nil {
		falha(w, err, 404)
		return
	}
	responder(w, p)
}

func getPlanos(w http.ResponseWriter, r *http.Request) {
	rows, err := db.Query(`SELECT c.id FROM cursos c WHERE EXISTS (SELECT 1 FROM aulas WHERE curso_id=c.id) ORDER BY c.nome`)
	if err != nil {
		falha(w, err, 500)
		return
	}
	var ids []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	out := []map[string]any{}
	for _, id := range ids {
		if p, err := calcularPlano(id); err == nil {
			delete(p, "datas")
			delete(p, "minutos")
			out = append(out, p)
		}
	}
	responder(w, out)
}

func postPlano(w http.ResponseWriter, r *http.Request) {
	var b struct {
		DataInicio string `json:"data_inicio"`
		MinPorAula int    `json:"min_por_aula"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	id := r.PathValue("id")
	if b.DataInicio != "" {
		t, ok := dataLocal(b.DataInicio)
		if !ok {
			falha(w, fmt.Errorf("data inválida"), 400)
			return
		}
		// a Semana 1 sempre começa numa segunda-feira
		db.Exec(`UPDATE cursos SET data_inicio=? WHERE id=?`, segundaDaSemana(t).Format("2006-01-02"), id)
	}
	if b.MinPorAula > 0 && b.MinPorAula <= 600 {
		db.Exec(`UPDATE cursos SET min_por_aula=? WHERE id=?`, b.MinPorAula, id)
	}
	responder(w, map[string]any{"ok": true})
}

// estimarDuracoes: a aula sem duração usa a média das aulas medidas (vídeo aberto) da mesma matéria;
// sem nenhuma da matéria, a média do curso; sem nada medido, o padrão (ou o que você configurou).
func estimarDuracoes(aulas []*aulaPlano, padrao int, padraoDoUsuario bool) (medidas, estimadas int) {
	soma, qtd := map[string]int{}, map[string]int{}
	somaCurso, qtdCurso := 0, 0
	for _, a := range aulas {
		if a.Minutos > 0 {
			if a.Real {
				medidas++
			}
			m := strings.ToLower(strings.TrimSpace(a.Materia))
			soma[m] += a.Minutos
			qtd[m]++
			somaCurso += a.Minutos
			qtdCurso++
		}
	}
	for _, a := range aulas {
		if a.Minutos > 0 {
			continue
		}
		estimadas++
		m := strings.ToLower(strings.TrimSpace(a.Materia))
		switch {
		case padraoDoUsuario:
			a.Minutos = padrao
		case qtd[m] > 0:
			a.Minutos = int(math.Round(float64(soma[m]) / float64(qtd[m])))
		case qtdCurso > 0:
			a.Minutos = int(math.Round(float64(somaCurso) / float64(qtdCurso)))
		default:
			a.Minutos = padrao
		}
	}
	return
}

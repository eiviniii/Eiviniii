package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// Google de mentira: token + agenda + eventos (guarda em memória)
type googleFalso struct {
	sync.Mutex
	agendas  int
	eventos  map[string]map[string]any
	chamadas []string
}

func (g *googleFalso) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.Lock()
	defer g.Unlock()
	g.chamadas = append(g.chamadas, r.Method+" "+r.URL.Path)
	if r.URL.Path == "/token" {
		r.ParseForm()
		if r.Form.Get("refresh_token") != "ref-ok" {
			w.WriteHeader(400)
			w.Write([]byte(`{"error":"invalid_grant"}`))
			return
		}
		w.Write([]byte(`{"access_token":"acc","expires_in":3600}`))
		return
	}
	if r.Header.Get("Authorization") != "Bearer acc" {
		w.WriteHeader(401)
		return
	}
	p := strings.TrimPrefix(r.URL.Path, "/cal")
	switch {
	case r.Method == "POST" && p == "/calendars":
		g.agendas++
		w.Write([]byte(`{"id":"agenda1@group.calendar.google.com"}`))
	case r.Method == "GET" && strings.HasPrefix(p, "/calendars/"):
		w.Write([]byte(`{}`))
	case strings.Contains(p, "/events"):
		partes := strings.Split(p, "/events")
		id := strings.TrimPrefix(partes[1], "/")
		var corpo map[string]any
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &corpo)
		switch r.Method {
		case "PUT":
			if _, ok := g.eventos[id]; !ok {
				w.WriteHeader(404)
				w.Write([]byte(`{"error":{"message":"Not Found"}}`))
				return
			}
			g.eventos[id] = corpo
		case "POST":
			id, _ = corpo["id"].(string)
			if len(id) < 5 || strings.Trim(id, "0123456789abcdefghijklmnopqrstuv") != "" {
				w.WriteHeader(400)
				w.Write([]byte(`{"error":{"message":"Invalid resource id value."}}`))
				return
			}
			g.eventos[id] = corpo
		case "DELETE":
			delete(g.eventos, id)
			w.WriteHeader(204)
			return
		}
		w.Write([]byte(`{}`))
	default:
		w.WriteHeader(404)
	}
}

func TestSincronizarGoogle(t *testing.T) {
	bancoTeste(t)
	g := &googleFalso{eventos: map[string]map[string]any{}}
	srv := httptest.NewServer(g)
	defer srv.Close()
	googleTokenURL, googleAPI = srv.URL+"/token", srv.URL+"/cal"
	setConfig("google_client_id", "cli")
	setConfig("google_refresh", "ref-ok")
	setConfig("google_opcoes", `{"edital":true,"plano":true,"revisoes":true,"horario":"19:30","lembrete":2}`)

	futuro := time.Now().AddDate(0, 2, 0).Format("2006-01-02")
	db.Exec(`INSERT INTO editais(nome,analise) VALUES('PM', ?)`, `{"concurso":"PM-SC 2027","cronograma":[{"evento":"Prova objetiva","data":"`+futuro+`"},{"evento":"Sem data","data":""}]}`)
	db.Exec(`INSERT INTO cursos(id,nome,url,data_inicio) VALUES(1,'Curso PM','http://x/c',?)`, segundaDaSemana(time.Now()).Format("2006-01-02"))
	// semana que vem (sempre no futuro): duas aulas na segunda, uma com duração real
	sem := 2 // a Semana 1 começa nesta segunda; a 2 é a que vem
	db.Exec(`INSERT INTO aulas(curso_id,semana,dia,ordem,materia,titulo,duracao_min,duracao_real) VALUES(1,?,'Segunda',1,'Penal','Lei penal',50,1),(1,?,'Segunda',2,'Penal','Crimes',NULL,0)`, sem, sem)

	res, err := sincronizarGoogle()
	if err != nil {
		t.Fatal(err)
	}
	if g.agendas != 1 || res.Criados != 2 || res.Erros != 0 {
		t.Fatalf("esperava 1 agenda e 2 eventos (edital + aulas), veio %+v agendas=%d chamadas=%v", res, g.agendas, g.chamadas)
	}
	// o evento das aulas: no horário escolhido, duração = 50 + estimativa (média da matéria = 50)
	var aula map[string]any
	for _, e := range g.eventos {
		if strings.HasPrefix(e["summary"].(string), "📚") {
			aula = e
		}
	}
	if aula == nil {
		t.Fatal("evento das aulas não foi criado")
	}
	ini := aula["start"].(map[string]any)["dateTime"].(string)
	fim := aula["end"].(map[string]any)["dateTime"].(string)
	if !strings.HasSuffix(ini, "T19:30:00") || !strings.HasSuffix(fim, "T21:10:00") {
		t.Fatalf("horário errado: %s → %s (%v)", ini, fim, aula["summary"])
	}
	if !strings.Contains(aula["summary"].(string), "1h40") {
		t.Fatalf("título devia ter a duração: %v", aula["summary"])
	}

	// de novo: nada muda
	res, _ = sincronizarGoogle()
	if res.Iguais != 2 || res.Criados+res.Atualizados != 0 {
		t.Fatalf("segunda vez devia ficar tudo igual: %+v", res)
	}
	// estudou as duas aulas: o evento sai da agenda e entram as revisões
	db.Exec(`UPDATE aulas SET estudada_em=datetime('now','localtime')`)
	res, _ = sincronizarGoogle()
	if res.Apagados != 1 {
		t.Fatalf("devia apagar o evento das aulas: %+v", res)
	}
	revisoes := 0
	for _, e := range g.eventos {
		if strings.HasPrefix(e["summary"].(string), "🔁") {
			revisoes++
		}
	}
	if revisoes != 3 {
		t.Fatalf("esperava 3 dias de revisão (1, 7 e 30 dias), veio %d", revisoes)
	}

	// permissão removida no Google: avisa e pede para conectar de novo
	setConfig("google_refresh", "ref-velho")
	acessoGoogle.token = ""
	if _, err := sincronizarGoogle(); err == nil || !strings.Contains(err.Error(), "conecte de novo") {
		t.Fatalf("esperava pedido para conectar de novo, veio %v", err)
	}
}

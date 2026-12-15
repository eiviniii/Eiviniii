package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func materialTeste(t *testing.T) int64 {
	t.Helper()
	dadosDir = t.TempDir()
	os.MkdirAll(filepath.Join(dadosDir, "materias", "Direito"), 0o755)
	os.WriteFile(filepath.Join(dadosDir, "materias", "Direito", "aula1.pdf"), []byte("%PDF-1.4 falso"), 0o644)
	os.MkdirAll(filepath.Join(dadosDir, "resumos", "modelos"), 0o755)
	os.WriteFile(filepath.Join(dadosDir, "resumos", "modelos", "meu.png"), []byte("PNGfalso"), 0o644)
	db.Exec(`INSERT INTO modelos_estilo(nome,caminho,tamanho) VALUES('meu.png','resumos/modelos/meu.png',8)`)
	res, _ := db.Exec(`INSERT INTO arquivos(materia,tipo,nome,caminho) VALUES('Direito','Aulas','aula1.pdf','materias/Direito/aula1.pdf')`)
	id, _ := res.LastInsertId()
	return id
}

func esperarResumo(t *testing.T, id int64) (status, html, erro, custo string) {
	t.Helper()
	go trabalharResumos()
	avisarFila()
	for i := 0; i < 100; i++ {
		db.QueryRow(`SELECT status,COALESCE(html,''),COALESCE(erro,''),COALESCE(custo,'') FROM resumos WHERE id=?`, id).Scan(&status, &html, &erro, &custo)
		if status == "pronto" || status == "erro" {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("o resumo não terminou: %s", status)
	return
}

func TestResumoGemini(t *testing.T) {
	bancoTeste(t)
	arq := materialTeste(t)
	var corpo map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			w.Write([]byte(`{"models":[{"name":"models/gemini-flash-latest","supportedGenerationMethods":["generateContent"]}]}`))
			return
		}
		json.NewDecoder(r.Body).Decode(&corpo)
		w.Write([]byte("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"```html\\n<html><body><h1>Resumo</h1></body></html>\\n```\"}]}}]}"))
	}))
	defer srv.Close()
	geminiBase = srv.URL
	cacheModelos.lista = nil
	setConfig("gemini_chave", "abc")
	setConfig("estilo_guia", "Use caixas azuis.")
	id, err := enfileirarResumo(arq, "mais curto", false)
	if err != nil {
		t.Fatal(err)
	}
	status, html, erro, _ := esperarResumo(t, id)
	if status != "pronto" || !strings.HasPrefix(html, "<html>") || strings.Contains(html, "```") {
		t.Fatalf("status=%s erro=%s html=%q", status, erro, html)
	}
	b, _ := json.Marshal(corpo)
	s := string(b)
	for _, quer := range []string{`"mime_type":"application/pdf"`, `"mime_type":"image/png"`, "Use caixas azuis.", "mais curto", "MODELO DE ESTILO", `"maxOutputTokens":64000`} {
		if !strings.Contains(s, quer) {
			t.Errorf("o pedido ao Gemini devia conter %s", quer)
		}
	}
	if strings.Contains(s, `"text":""`) {
		t.Error("parte com texto vazio junto do arquivo (o Gemini recusa)")
	}

	// a página do resumo bloqueia scripts da IA e tem a barra para salvar em PDF
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", fmt.Sprintf("/resumo/%d", id), nil)
	req.SetPathValue("id", fmt.Sprint(id))
	paginaResumo(rec, req)
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "script-src 'nonce-") {
		t.Fatalf("CSP: %s", csp)
	}
	if !strings.Contains(rec.Body.String(), "Salvar em PDF") || !strings.Contains(rec.Body.String(), "<h1>Resumo</h1>") {
		t.Fatalf("página: %s", rec.Body.String())
	}
}

func TestResumoClaude(t *testing.T) {
	bancoTeste(t)
	arq := materialTeste(t)
	var corpo map[string]any
	var cab http.Header
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cab = r.Header
		b, _ := io.ReadAll(r.Body)
		json.Unmarshal(b, &corpo)
		w.Header().Set("Content-Type", "text/event-stream")
		ev := func(nome, dados string) { fmt.Fprintf(w, "event: %s\ndata: %s\n\n", nome, dados) }
		ev("message_start", `{"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-5","content":[],"stop_reason":null,"usage":{"input_tokens":100000,"output_tokens":0}}}`)
		ev("content_block_start", `{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`)
		ev("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"<!DOCTYPE html><html><body><h1>Direito"}}`)
		ev("content_block_delta", `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"</h1></body></html>"}}`)
		ev("content_block_stop", `{"type":"content_block_stop","index":0}`)
		ev("message_delta", `{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":20000}}`)
		ev("message_stop", `{"type":"message_stop"}`)
	}))
	defer srv.Close()
	claudeBase = srv.URL
	defer func() { claudeBase = "" }()
	setConfig("resumo_provedor", "claude")
	setConfig("claude_chave", "sk-ant-teste")
	id, _ := enfileirarResumo(arq, "", false)
	status, html, erro, custo := esperarResumo(t, id)
	if status != "pronto" || !strings.Contains(html, "<h1>Direito</h1>") {
		t.Fatalf("status=%s erro=%s html=%q", status, erro, html)
	}
	if custo != "US$ 0.80 (100.000 tokens lidos, 20.000 escritos)" {
		t.Errorf("custo: %s", custo)
	}
	if corpo["model"] != "claude-opus-5-5" || corpo["fallbacks"] != "default" {
		t.Errorf("modelo/fallbacks: %v %v", corpo["model"], corpo["fallbacks"])
	}
	if !strings.Contains(cab.Get("anthropic-beta"), "server-side-fallback-2026-07-01") || !strings.Contains(cab.Get("Authorization")+cab.Get("X-Api-Key"), "sk-ant-teste") {
		t.Errorf("cabeçalhos: %v", cab)
	}
	b, _ := json.Marshal(corpo)
	for _, quer := range []string{`"type":"document"`, `"type":"image"`, `"cache_control"`, `"thinking":{"type":"adaptive"}`, `"effort":"high"`} {
		if !strings.Contains(string(b), quer) {
			t.Errorf("o pedido ao Claude devia conter %s", quer)
		}
	}
}

func TestResumoAutomatico(t *testing.T) {
	bancoTeste(t)
	arq := materialTeste(t)
	resumoAutomatico(arq, "Aulas", "prodez") // desligado: nada
	setConfig("resumo_auto", "teoria")
	resumoAutomatico(arq, "Exercícios", "prodez") // exercício: nada
	resumoAutomatico(arq, "Aulas", "meu")         // material próprio: nada
	resumoAutomatico(arq, "Aulas", "prodez")
	resumoAutomatico(arq, "Aulas", "prodez") // não duplica
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM resumos`).Scan(&n)
	if n != 1 {
		t.Fatalf("esperava 1 resumo automático, veio %d", n)
	}
}

func TestLimparHTML(t *testing.T) {
	if h := limparHTML("Aqui está:\n<!DOCTYPE html><html><body>x</body></html>", "T"); !strings.HasPrefix(h, "<!DOCTYPE") {
		t.Fatal(h)
	}
	if h := limparHTML("<h1>só um pedaço</h1>", "A&B"); !strings.Contains(h, "<title>A&amp;B</title>") {
		t.Fatal(h)
	}
}

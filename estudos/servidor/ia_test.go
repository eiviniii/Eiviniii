package main

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func bancoTeste(t *testing.T) {
	t.Helper()
	d, err := abrirBanco(filepath.Join(t.TempDir(), "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	db = d
	t.Cleanup(func() { d.Close() })
}

func TestOrdemModelos(t *testing.T) {
	disp := []string{"gemini-2.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.5-flash-preview-09", "gemini-3.5-pro", "gemini-3.5-flash-image", "text-embedding-004", "gemini-flash-latest"}
	l := ordemModelos("gemini-2.5-flash-lite", disp)
	if l[0] != "gemini-2.5-flash-lite" || l[1] != "gemini-flash-latest" || l[2] != "gemini-3.5-flash" {
		t.Fatalf("ordem errada: %v", l)
	}
	for _, m := range l {
		if strings.Contains(m, "image") || strings.Contains(m, "embedding") || strings.Contains(m, "pro") {
			t.Fatalf("não devia entrar: %s", m)
		}
	}
	if l := ordemModelos("modelo-aposentado", disp); l[0] == "modelo-aposentado" {
		t.Fatal("modelo inexistente não pode vir primeiro")
	}
}

func TestGeminiTrocaModeloAposentado(t *testing.T) {
	bancoTeste(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "GET":
			w.Write([]byte(`{"models":[{"name":"models/gemini-2.5-flash-lite","supportedGenerationMethods":["generateContent"]},{"name":"models/gemini-3.5-flash-lite","supportedGenerationMethods":["generateContent"]}]}`))
		case strings.Contains(r.URL.Path, "gemini-2.5-flash-lite"):
			w.WriteHeader(404)
			w.Write([]byte(`{"error":{"message":"This model models/gemini-2.5-flash-lite is no longer available to new users."}}`))
		default:
			w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}`))
		}
	}))
	defer srv.Close()
	geminiBase = srv.URL
	cacheModelos.lista = nil
	setConfig("gemini_chave", "abc")
	setConfig("gemini_modelo", "gemini-2.5-flash-lite")
	r, err := chamarGemini("x", []conteudoIA{{"user", []parteIA{{Text: "oi"}}}}, false, 5*time.Second)
	if err != nil || r != "OK" {
		t.Fatalf("esperava OK, veio %q %v", r, err)
	}
	if m := getConfig("gemini_modelo"); m != "gemini-3.5-flash-lite" {
		t.Fatalf("devia ter passado a usar o modelo novo, ficou %s", m)
	}
}

func TestGeminiSobrecarregadoNaoMudaPreferencia(t *testing.T) {
	bancoTeste(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "GET":
			w.Write([]byte(`{"models":[{"name":"models/gemini-flash-latest","supportedGenerationMethods":["generateContent"]},{"name":"models/gemini-3.5-flash","supportedGenerationMethods":["generateContent"]}]}`))
		case strings.Contains(r.URL.Path, "gemini-flash-latest"):
			w.WriteHeader(503)
			w.Write([]byte(`{"error":{"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later."}}`))
		default:
			w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"OK"}]}}]}`))
		}
	}))
	defer srv.Close()
	geminiBase = srv.URL
	cacheModelos.lista = nil
	setConfig("gemini_chave", "abc")
	setConfig("gemini_modelo", "gemini-flash-latest")
	r, err := chamarGemini("x", []conteudoIA{{"user", []parteIA{{Text: "oi"}}}}, false, 5*time.Second)
	if err != nil || r != "OK" {
		t.Fatalf("devia usar outro modelo: %q %v", r, err)
	}
	if m := getConfig("gemini_modelo"); m != "gemini-flash-latest" {
		t.Fatalf("sobrecarga passageira não pode mudar a preferência: %s", m)
	}
}

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestArquivoDisco(t *testing.T) {
	bancoTeste(t)
	dadosDir = t.TempDir()
	os.MkdirAll(filepath.Join(dadosDir, "tmp"), 0o755)
	baixados := filepath.Join(t.TempDir(), "Downloads", PastaTempNavegador)
	os.MkdirAll(baixados, 0o755)
	pdf := filepath.Join(baixados, "123-Apresentação.pdf")
	os.WriteFile(pdf, []byte("%PDF-1.4 conteudo de teste da aula"), 0o644)
	fora := filepath.Join(t.TempDir(), "segredo.pdf")
	os.WriteFile(fora, []byte("%PDF-1.4 x"), 0o644)
	html := filepath.Join(baixados, "pagina.pdf")
	os.WriteFile(html, []byte("<!DOCTYPE html><html>login</html>"), 0o644)

	enviar := func(c string) *httptest.ResponseRecorder {
		b, _ := json.Marshal(map[string]string{"caminho": c, "nome": "Apresentação - Crase.pdf", "tipo": "Apresentação", "materia": "Português"})
		rec := httptest.NewRecorder()
		postArquivoDisco(rec, httptest.NewRequest(http.MethodPost, "/api/arquivos/disco", strings.NewReader(string(b))))
		return rec
	}
	if rec := enviar(fora); rec.Code != 400 {
		t.Fatalf("arquivo fora da pasta temporária deveria ser recusado: %d", rec.Code)
	}
	// pela extensão, um arquivo recente fora da pasta temporária é aceito (outro gerenciador de downloads mudou o nome)
	b, _ := json.Marshal(map[string]string{"caminho": fora, "nome": "Lista.pdf", "tipo": "Exercícios", "materia": "Português"})
	req := httptest.NewRequest(http.MethodPost, "/api/arquivos/disco", strings.NewReader(string(b)))
	req.Header.Set("Origin", "chrome-extension://abc")
	rec0 := httptest.NewRecorder()
	postArquivoDisco(rec0, req)
	if rec0.Code != 200 {
		t.Fatalf("pela extensão: %d %s", rec0.Code, rec0.Body.String())
	}
	if rec := enviar(html); rec.Code != 400 || !strings.Contains(rec.Body.String(), "página") {
		t.Fatalf("html: %d %s", rec.Code, rec.Body.String())
	}
	rec := enviar(pdf)
	if rec.Code != 200 {
		t.Fatalf("pdf: %d %s", rec.Code, rec.Body.String())
	}
	var res map[string]any
	json.Unmarshal(rec.Body.Bytes(), &res)
	if c, _ := res["caminho"].(string); !strings.Contains(c, "Português") || !strings.HasSuffix(c, "Crase.pdf") {
		t.Fatalf("caminho: %v", res)
	}
	if _, err := os.Stat(pdf); !os.IsNotExist(err) {
		t.Fatal("o temporário deveria ter sido apagado")
	}
}

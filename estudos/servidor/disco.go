package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// PastaTempNavegador é a subpasta (dentro de Downloads) onde a extensão manda o navegador baixar
// os materiais que ela não consegue ler direto (PDF aberto no visualizador do Chrome, Google Drive…).
const PastaTempNavegador = "EstudosPendrive-temp"

var extsDisco = map[string]bool{".pdf": true, ".png": true, ".jpg": true, ".jpeg": true, ".webp": true,
	".pptx": true, ".ppt": true, ".docx": true, ".doc": true, ".zip": true, ".xlsx": true}

// conferirArquivoDisco só aceita arquivos recém-baixados: da pasta temporária da extensão, ou (quando outro
// programa/extensão de downloads mudou o nome) um arquivo de poucos minutos informado pela própria extensão.
func conferirArquivoDisco(caminho string, daExtensao bool) (os.FileInfo, error) {
	if caminho == "" || !filepath.IsAbs(caminho) {
		return nil, errors.New("caminho inválido")
	}
	limpo := filepath.Clean(caminho)
	naPastaTemp := strings.EqualFold(filepath.Base(filepath.Dir(limpo)), PastaTempNavegador)
	if !naPastaTemp && !daExtensao {
		return nil, errors.New("só aceito arquivos da pasta " + PastaTempNavegador)
	}
	if err := recusaDoSite(cabecalhoArquivo(limpo), filepath.Ext(limpo)); err != nil {
		if naPastaTemp {
			os.Remove(limpo)
		}
		return nil, err
	}
	// sem extensão conhecida (o site manda o PDF por "download?id=..."): vale o conteúdo do arquivo
	if !extsDisco[strings.ToLower(filepath.Ext(limpo))] && extPeloConteudo(limpo) == "" {
		return nil, errors.New("tipo de arquivo não aceito")
	}
	st, err := os.Lstat(limpo)
	if err != nil {
		return nil, errors.New("o arquivo baixado não foi encontrado")
	}
	if !st.Mode().IsRegular() {
		return nil, errors.New("não é um arquivo")
	}
	if !naPastaTemp && time.Since(st.ModTime()) > 15*time.Minute {
		return nil, errors.New("arquivo antigo demais")
	}
	if time.Since(st.ModTime()) > 2*time.Hour {
		return nil, errors.New("arquivo antigo demais")
	}
	if st.Size() > 300<<20 {
		return nil, errors.New("arquivo grande demais")
	}
	return st, nil
}

// pareceHTML: o navegador baixou uma página (login, visualizador) em vez do arquivo
func cabecalhoArquivo(caminho string) []byte {
	f, err := os.Open(caminho)
	if err != nil {
		return nil
	}
	defer f.Close()
	cab := make([]byte, 4096)
	n, _ := io.ReadFull(f, cab)
	return cab[:n]
}

// recusaDoSite: o site respondeu com um erro (JSON como {"message":"aula_paga","statusCode":403}) ou uma
// página em vez do arquivo. Isso nunca pode ser guardado como se fosse o PDF.
func recusaDoSite(cab []byte, ext string) error {
	c := bytes.TrimSpace(bytes.TrimPrefix(cab, []byte("\xef\xbb\xbf")))
	if len(c) == 0 {
		return errors.New("o arquivo veio vazio")
	}
	if c[0] == '{' || c[0] == '[' {
		var m map[string]any
		json.Unmarshal(c, &m)
		msg := ""
		for _, k := range []string{"message", "error", "erro", "mensagem", "detail"} {
			if v, ok := m[k].(string); ok && v != "" {
				msg = v
				break
			}
		}
		if msg == "" {
			msg = "resposta sem arquivo"
		}
		return errors.New("o site recusou entregar o arquivo (" + msg + "): abra o material no site e use \"Salvar o que está aberto\"")
	}
	if pareceHTML(c[:min(len(c), 64)]) {
		return errors.New("o navegador baixou uma página, não o arquivo (precisa estar logado?)")
	}
	if strings.EqualFold(ext, ".pdf") && !bytes.HasPrefix(c, []byte("%PDF")) && !bytes.Contains(c[:min(len(c), 1024)], []byte("%PDF")) {
		return errors.New("o arquivo não é um PDF de verdade")
	}
	return nil
}

func pareceHTML(cab []byte) bool {
	c := strings.ToLower(strings.TrimSpace(string(cab)))
	return strings.HasPrefix(c, "<!doctype html") || strings.HasPrefix(c, "<html") || strings.HasPrefix(c, "<head")
}

// POST /api/arquivos/disco — a extensão baixou o arquivo pelo navegador (igual ao botão "baixar")
// para Downloads/EstudosPendrive-temp; aqui o programa pega o arquivo de lá, guarda no pendrive e apaga o temporário.
func postArquivoDisco(w http.ResponseWriter, r *http.Request) {
	var p map[string]string
	if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
		falha(w, err, 400)
		return
	}
	caminho := filepath.Clean(p["caminho"])
	origem := r.Header.Get("Origin")
	daExtensao := strings.HasPrefix(origem, "chrome-extension://") || strings.HasPrefix(origem, "moz-extension://")
	if _, err := conferirArquivoDisco(caminho, daExtensao); err != nil {
		falha(w, err, 400)
		return
	}
	dados, err := os.ReadFile(caminho)
	if err != nil {
		falha(w, err, 500)
		return
	}
	if pareceHTML(dados[:min(len(dados), 64)]) {
		if strings.EqualFold(filepath.Base(filepath.Dir(caminho)), PastaTempNavegador) {
			os.Remove(caminho)
		}
		falha(w, errors.New("o navegador baixou uma página, não o arquivo (precisa estar logado?)"), 400)
		return
	}
	nome := strings.TrimSpace(p["nome"])
	if nome == "" {
		nome = filepath.Base(caminho)
	}
	if e := strings.ToLower(filepath.Ext(caminho)); !extsDisco[e] {
		// o nome do arquivo baixado não diz o tipo: usa o conteúdo
		if x := extPeloConteudo(caminho); x != "" && !strings.EqualFold(filepath.Ext(nome), x) {
			nome += x
		}
	} else if !extsDisco[strings.ToLower(filepath.Ext(nome))] {
		nome += strings.ToLower(filepath.Ext(caminho))
	}
	// reaproveita o mesmo caminho do envio normal (hash, pasta da matéria, aula, resumo automático)
	var corpo bytes.Buffer
	mw := multipart.NewWriter(&corpo)
	for _, k := range []string{"materia", "tipo", "aula_url", "aula_titulo", "aula_id", "origem_url", "tags"} {
		if v := p[k]; v != "" {
			mw.WriteField(k, v)
		}
	}
	mw.WriteField("nome", nome)
	fw, _ := mw.CreateFormFile("arquivo", nome)
	fw.Write(dados)
	mw.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/arquivos", &corpo)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	postArquivo(rec, req)
	if rec.Code == http.StatusOK && strings.EqualFold(filepath.Base(filepath.Dir(caminho)), PastaTempNavegador) {
		os.Remove(caminho) // era só temporário (fora da pasta temporária quem apaga é a extensão)
		os.Remove(filepath.Dir(caminho))
	}
	for k, v := range rec.Header() {
		w.Header()[k] = v
	}
	w.WriteHeader(rec.Code)
	io.Copy(w, rec.Body)
}

// extPeloConteudo: o tipo do arquivo pelos primeiros bytes (PDF, imagens, Office/zip)
func extPeloConteudo(caminho string) string {
	f, err := os.Open(caminho)
	if err != nil {
		return ""
	}
	defer f.Close()
	cab := make([]byte, 8)
	n, _ := io.ReadFull(f, cab)
	cab = cab[:n]
	switch {
	case bytes.HasPrefix(cab, []byte("%PDF")):
		return ".pdf"
	case bytes.HasPrefix(cab, []byte("\x89PNG")):
		return ".png"
	case bytes.HasPrefix(cab, []byte("\xff\xd8\xff")):
		return ".jpg"
	case len(cab) >= 4 && string(cab[:4]) == "RIFF":
		return ".webp"
	case bytes.HasPrefix(cab, []byte("PK\x03\x04")):
		return ".zip"
	}
	return ""
}

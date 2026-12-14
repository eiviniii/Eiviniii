package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const modeloPadrao = "gemini-2.5-flash"

const instrucaoTutor = `Você é um professor particular para concursos públicos brasileiros.
Explique de forma simples, direta e didática, em português do Brasil, com exemplos do dia a dia,
macetes de memorização e, quando útil, como o assunto costuma cair em provas de bancas (CESPE/Cebraspe, FGV, FCC, Vunesp etc.).
Quando houver MATERIAL DO ALUNO abaixo, baseie a resposta nele e diga de qual arquivo veio.
Se a informação não estiver no material, avise e responda com seu conhecimento geral.
Use listas e negrito com moderação. Quando pedirem questões, crie questões no estilo da banca com gabarito comentado.`

type msgIA struct {
	Papel string `json:"papel"` // "usuario" ou "ia"
	Texto string `json:"texto"`
}

func postIA(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Pergunta  string  `json:"pergunta"`
		ArquivoID int64   `json:"arquivo_id"`
		UsarBusca bool    `json:"usar_busca"`
		Historico []msgIA `json:"historico"`
	}
	if err := lerJSON(r, &b); err != nil || strings.TrimSpace(b.Pergunta) == "" {
		falha(w, fmt.Errorf("pergunta vazia"), 400)
		return
	}
	chave := getConfig("gemini_chave")
	if chave == "" {
		falha(w, fmt.Errorf("configure sua chave gratuita do Gemini em Configurações"), 400)
		return
	}
	modelo := getConfig("gemini_modelo")
	if modelo == "" {
		modelo = modeloPadrao
	}

	// Monta o contexto com os materiais do próprio pendrive.
	var ctx strings.Builder
	var fontes []string
	if b.ArquivoID != 0 {
		var nome, materia, texto string
		db.QueryRow(`SELECT nome,materia,texto FROM arquivos_fts WHERE rowid=?`, b.ArquivoID).Scan(&nome, &materia, &texto)
		if texto != "" {
			ctx.WriteString(fmt.Sprintf("### Arquivo: %s (%s)\n%s\n\n", nome, materia, cortar(texto, 300000)))
			fontes = append(fontes, nome)
		}
	}
	if b.UsarBusca {
		achados, _ := buscar(b.Pergunta, 5)
		for _, a := range achados {
			id, _ := a["id"].(int64)
			if id == b.ArquivoID {
				continue
			}
			var texto string
			db.QueryRow(`SELECT texto FROM arquivos_fts WHERE rowid=?`, id).Scan(&texto)
			if texto == "" {
				continue
			}
			ctx.WriteString(fmt.Sprintf("### Arquivo: %v (%v)\n%s\n\n", a["nome"], a["materia"], cortar(texto, 40000)))
			fontes = append(fontes, fmt.Sprint(a["nome"]))
		}
	}

	type parte struct {
		Text string `json:"text"`
	}
	type conteudo struct {
		Role  string  `json:"role"`
		Parts []parte `json:"parts"`
	}
	var conts []conteudo
	for _, h := range b.Historico {
		papel := "user"
		if h.Papel == "ia" {
			papel = "model"
		}
		conts = append(conts, conteudo{papel, []parte{{h.Texto}}})
	}
	pergunta := b.Pergunta
	if ctx.Len() > 0 {
		pergunta = "MATERIAL DO ALUNO:\n" + ctx.String() + "\n---\nPERGUNTA: " + b.Pergunta
	}
	conts = append(conts, conteudo{"user", []parte{{pergunta}}})

	corpo, _ := json.Marshal(map[string]any{
		"systemInstruction": map[string]any{"parts": []parte{{instrucaoTutor}}},
		"contents":          conts,
	})
	endpoint := "https://generativelanguage.googleapis.com/v1beta/models/" + url.PathEscape(modelo) + ":generateContent"
	req, _ := http.NewRequest("POST", endpoint, bytes.NewReader(corpo))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", chave)
	cli := &http.Client{Timeout: 120 * time.Second}
	resp, err := cli.Do(req)
	if err != nil {
		falha(w, fmt.Errorf("sem conexão com o Gemini (a IA precisa de internet): %v", err), 502)
		return
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	var out struct {
		Candidates []struct {
			Content struct {
				Parts []parte `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	json.Unmarshal(raw, &out)
	if out.Error != nil {
		falha(w, fmt.Errorf("Gemini: %s", out.Error.Message), 502)
		return
	}
	var texto strings.Builder
	for _, c := range out.Candidates {
		for _, p := range c.Content.Parts {
			texto.WriteString(p.Text)
		}
	}
	if texto.Len() == 0 {
		falha(w, fmt.Errorf("o Gemini não retornou resposta (HTTP %d)", resp.StatusCode), 502)
		return
	}
	responder(w, map[string]any{"resposta": texto.String(), "fontes": fontes})
}

func cortar(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "\n[...texto cortado...]"
}

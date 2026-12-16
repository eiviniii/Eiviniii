package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const modeloPadrao = "gemini-flash-latest"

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
	if getConfig("gemini_chave") == "" {
		falha(w, fmt.Errorf("configure sua chave gratuita do Gemini em Configurações"), 400)
		return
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

	var conts []conteudoIA
	for _, h := range b.Historico {
		papel := "user"
		if h.Papel == "ia" {
			papel = "model"
		}
		conts = append(conts, conteudoIA{papel, []parteIA{{Text: h.Texto}}})
	}
	pergunta := b.Pergunta
	if ctx.Len() > 0 {
		pergunta = "MATERIAL DO ALUNO:\n" + ctx.String() + "\n---\nPERGUNTA: " + b.Pergunta
	}
	conts = append(conts, conteudoIA{"user", []parteIA{{Text: pergunta}}})
	resposta, err := chamarGemini(instrucaoTutor, conts, false, 120*time.Second)
	if err != nil {
		falha(w, err, 502)
		return
	}
	responder(w, map[string]any{"resposta": resposta, "fontes": fontes})
}

func cortar(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "\n[...texto cortado...]"
}

type parteIA struct {
	Text       string      `json:"text,omitempty"`
	InlineData *dadoInline `json:"inline_data,omitempty"` // PDF/imagem enviados junto (resumos)
	FileData   *dadoArq    `json:"file_data,omitempty"`   // arquivo grande enviado antes (áudio das aulas)
	Thought    bool        `json:"thought,omitempty"`     // modelos novos podem mandar o "raciocínio" separado
}
type dadoInline struct {
	MimeType string `json:"mime_type"`
	Data     string `json:"data"` // base64
}

type dadoArq struct {
	MimeType string `json:"mime_type"`
	FileURI  string `json:"file_uri"`
}

type conteudoIA struct {
	Role  string    `json:"role"`
	Parts []parteIA `json:"parts"`
}

// endereço da API (variável para os testes)
var geminiBase = "https://generativelanguage.googleapis.com/v1beta"

// modelos conhecidos, do mais desejado ao menos; os "-latest" são apelidos que o Google mantém
// apontando para o modelo atual, então continuam funcionando quando um modelo é aposentado.
var modelosReserva = []string{"gemini-flash-latest", "gemini-3.5-flash", "gemini-3-flash", "gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-2.5-flash"}

var cacheModelos struct {
	sync.Mutex
	lista []string
	em    time.Time
}

// modelosDisponiveis pergunta ao Google quais modelos esta chave pode usar (guarda por 6 horas).
func modelosDisponiveis(chave string) []string {
	cacheModelos.Lock()
	defer cacheModelos.Unlock()
	if cacheModelos.lista != nil && time.Since(cacheModelos.em) < 6*time.Hour {
		return cacheModelos.lista
	}
	req, _ := http.NewRequest("GET", geminiBase+"/models?pageSize=1000", nil)
	req.Header.Set("x-goog-api-key", chave)
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	var out struct {
		Models []struct {
			Name    string   `json:"name"`
			Metodos []string `json:"supportedGenerationMethods"`
		} `json:"models"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(resp.Body).Decode(&out) != nil {
		return nil
	}
	var l []string
	for _, m := range out.Models {
		for _, x := range m.Metodos {
			if x == "generateContent" {
				l = append(l, strings.TrimPrefix(m.Name, "models/"))
				break
			}
		}
	}
	cacheModelos.lista, cacheModelos.em = l, time.Now()
	return l
}

var reVersaoModelo = regexp.MustCompile(`^gemini-(\d+(?:\.\d+)?)-(flash|pro)(-lite)?(-.*)?$`)

// ordemModelos: o escolhido em Configurações primeiro (se ainda existir), depois os "flash" mais novos
// e estáveis, depois os "lite"; modelos de imagem/áudio/embedding ficam de fora.
func ordemModelos(preferido string, disponiveis []string) []string {
	tem := map[string]bool{}
	for _, m := range disponiveis {
		tem[m] = true
	}
	var out []string
	vistos := map[string]bool{}
	add := func(m string) {
		if m != "" && !vistos[m] && (len(disponiveis) == 0 || tem[m]) {
			vistos[m] = true
			out = append(out, m)
		}
	}
	add(preferido)
	type cand struct {
		nome           string
		versao         float64
		lite, instavel bool
	}
	var cs []cand
	for _, m := range disponiveis {
		if strings.Contains(m, "latest") && strings.Contains(m, "flash") {
			cs = append(cs, cand{m, 99, strings.Contains(m, "lite"), false})
			continue
		}
		g := reVersaoModelo.FindStringSubmatch(m)
		if g == nil || g[2] != "flash" || regexp.MustCompile(`image|tts|audio|live|embed|vision|thinking`).MatchString(g[4]) {
			continue
		}
		v, _ := strconv.ParseFloat(g[1], 64)
		cs = append(cs, cand{m, v, g[3] != "", g[4] != ""})
	}
	sort.SliceStable(cs, func(i, j int) bool {
		a, b := cs[i], cs[j]
		if a.lite != b.lite {
			return !a.lite
		}
		if a.instavel != b.instavel {
			return !a.instavel
		}
		return a.versao > b.versao
	})
	for _, c := range cs {
		add(c.nome)
	}
	if len(disponiveis) == 0 {
		for _, m := range modelosReserva {
			add(m)
		}
	}
	return out
}

// erro que se resolve trocando de modelo (aposentado, inexistente, sem cota ou sobrecarregado)
func trocarModelo(cod int, msg string) bool {
	if cod == 404 || cod == 429 || cod == 503 || cod == 500 {
		return true
	}
	m := strings.ToLower(msg)
	for _, x := range []string{"no longer available", "not found", "not supported", "deprecated", "not available", "unavailable", "quota", "overloaded", "high demand", "try again later"} {
		if strings.Contains(m, x) {
			return true
		}
	}
	return false
}

// chamarGemini envia a conversa ao Gemini; comoJSON pede a resposta em JSON puro.
// Se o modelo escolhido tiver sido aposentado (ex.: "is no longer available"), tenta o próximo
// e passa a usar sozinho o que funcionou.
func chamarGemini(sistema string, conts []conteudoIA, comoJSON bool, limite time.Duration) (string, error) {
	var cfg map[string]any
	if comoJSON {
		cfg = map[string]any{"responseMimeType": "application/json", "temperature": 0.1}
	}
	return chamarGeminiCfg(sistema, conts, cfg, limite)
}

// chamarGeminiCfg: igual a chamarGemini, com o generationConfig escolhido por quem chama.
func chamarGeminiCfg(sistema string, conts []conteudoIA, cfg map[string]any, limite time.Duration) (string, error) {
	chave := getConfig("gemini_chave")
	if chave == "" {
		return "", fmt.Errorf("configure sua chave gratuita do Gemini em Configurações")
	}
	preferido := getConfig("gemini_modelo")
	if preferido == "" || preferido == "auto" {
		preferido = modeloPadrao
	}
	modelos := ordemModelos(preferido, modelosDisponiveis(chave))
	if len(modelos) == 0 {
		modelos = ordemModelos(preferido, nil)
	}
	if len(modelos) > 6 {
		modelos = modelos[:6]
	}
	var ultimo error
	aposentado := false // o preferido não existe mais (404): aí sim muda a configuração
	// 2 rodadas: se todos estiverem sobrecarregados ("high demand"), espera um pouco e tenta de novo
	for rodada := 0; rodada < 2; rodada++ {
		if rodada == 1 {
			time.Sleep(5 * time.Second)
		}
		for i, modelo := range modelos {
			texto, cod, err := chamarModelo(chave, modelo, sistema, conts, cfg, limite)
			if err == nil {
				if aposentado && modelo != getConfig("gemini_modelo") && getConfig("gemini_modelo") != "auto" {
					setConfig("gemini_modelo", modelo) // corrige a configuração para o modelo que funciona
				}
				return texto, nil
			}
			ultimo = err
			if i == 0 && (cod == 404 || strings.Contains(strings.ToLower(err.Error()), "no longer available")) {
				aposentado = true
			}
			if cod == -1 || !trocarModelo(cod, err.Error()) {
				return "", err
			}
		}
	}
	if ultimo != nil && strings.Contains(strings.ToLower(ultimo.Error()), "demand") {
		return "", fmt.Errorf("os servidores do Gemini estão sobrecarregados agora (isso passa em alguns minutos). A leitura automática do edital continua valendo; tente \"Destrinchar com IA\" de novo daqui a pouco")
	}
	return "", ultimo
}

func chamarModelo(chave, modelo, sistema string, conts []conteudoIA, cfg map[string]any, limite time.Duration) (string, int, error) {
	corpoMap := map[string]any{
		"systemInstruction": map[string]any{"parts": []parteIA{{Text: sistema}}},
		"contents":          conts,
	}
	if cfg != nil {
		corpoMap["generationConfig"] = cfg
	}
	corpo, _ := json.Marshal(corpoMap)
	endpoint := geminiBase + "/models/" + url.PathEscape(modelo) + ":generateContent"
	req, _ := http.NewRequest("POST", endpoint, bytes.NewReader(corpo))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", chave)
	resp, err := (&http.Client{Timeout: limite}).Do(req)
	if err != nil {
		return "", -1, fmt.Errorf("sem conexão com o Gemini (a IA precisa de internet): %v", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 20<<20))
	var out struct {
		Candidates []struct {
			Content struct {
				Parts []parteIA `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	json.Unmarshal(raw, &out)
	if out.Error != nil {
		return "", resp.StatusCode, fmt.Errorf("Gemini (%s): %s", modelo, out.Error.Message)
	}
	var texto strings.Builder
	for _, c := range out.Candidates {
		for _, p := range c.Content.Parts {
			if p.Thought {
				continue
			}
			texto.WriteString(p.Text)
		}
	}
	if texto.Len() == 0 {
		return "", resp.StatusCode, fmt.Errorf("o Gemini não retornou resposta (HTTP %d)", resp.StatusCode)
	}
	return texto.String(), 200, nil
}

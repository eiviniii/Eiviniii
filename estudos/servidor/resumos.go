package main

// Resumos no estilo do aluno: ele envia MODELOS de como gosta de estudar (PDFs/imagens)
// e a IA recria os materiais (PDFs do Prodez ou dele) nesse estilo, como uma página HTML
// pronta para ler na tela ou salvar em PDF.
//
// Duas IAs possíveis: Gemini (grátis, a mesma chave do resto do sistema) ou Claude
// (chave paga da Anthropic; resumos mais completos). Os pedidos entram numa fila e são
// feitos um de cada vez, em segundo plano.

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"
)

const esquemaResumos = `
CREATE TABLE IF NOT EXISTS resumos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT, materia TEXT,
  arquivo_id INTEGER REFERENCES arquivos(id) ON DELETE SET NULL,
  caminho TEXT,                   -- PDF de origem, relativo à pasta dados
  status TEXT DEFAULT 'fila',     -- fila, gerando, pronto, erro
  erro TEXT, html TEXT, pedido TEXT,
  provedor TEXT, modelo TEXT, custo TEXT,
  automatico INTEGER DEFAULT 0,
  criado_em TEXT DEFAULT (datetime('now','localtime')),
  inicio_em TEXT, pronto_em TEXT
);
CREATE TABLE IF NOT EXISTS modelos_estilo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT, caminho TEXT, tamanho INTEGER,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);
`

// modelos do Claude oferecidos (o primeiro é o padrão)
var modelosClaude = []map[string]string{
	{"id": "claude-opus-5-5", "nome": "Claude Opus 5.5 — o mais completo (recomendado)"},
	{"id": "claude-sonnet-5-5", "nome": "Claude Sonnet 5.5 — mais barato, ainda muito bom"},
}

// preço por milhão de tokens (US$), para mostrar quanto cada resumo custou
var precoClaude = map[string][2]float64{
	"claude-opus-5-5":   {4, 20},
	"claude-sonnet-5-5": {2, 10},
}

// endereço da API da Anthropic (variável para os testes)
var claudeBase = ""

var avisoFila = make(chan struct{}, 1)

func registrarResumos(m *http.ServeMux) {
	m.HandleFunc("GET /api/resumos", getResumos)
	m.HandleFunc("POST /api/resumos", postResumo)
	m.HandleFunc("POST /api/resumos/{id}/refazer", postRefazerResumo)
	m.HandleFunc("DELETE /api/resumos/{id}", delResumo)
	m.HandleFunc("GET /resumo/{id}", paginaResumo)
	m.HandleFunc("GET /api/estilo", getEstilo)
	m.HandleFunc("POST /api/estilo", postEstilo)
	m.HandleFunc("POST /api/estilo/modelos", postModeloEstilo)
	m.HandleFunc("DELETE /api/estilo/modelos/{id}", delModeloEstilo)
	m.HandleFunc("POST /api/estilo/modelos/meus", postModelosMeus)
	m.HandleFunc("POST /api/estilo/analisar", postAnalisarEstilo)
	m.HandleFunc("POST /api/estilo/testar-claude", postTestarClaude)
}

func avisarFila() {
	select {
	case avisoFila <- struct{}{}:
	default:
	}
}

// ---------------------------------------------------------------- configuração

func provedorResumo() string {
	if getConfig("resumo_provedor") == "claude" && getConfig("claude_chave") != "" {
		return "claude"
	}
	return "gemini"
}

func modeloClaude() string {
	m := getConfig("claude_modelo")
	for _, x := range modelosClaude {
		if x["id"] == m {
			return m
		}
	}
	return modelosClaude[0]["id"]
}

func mascarar(chave string) string {
	if len(chave) <= 10 {
		if chave == "" {
			return ""
		}
		return strings.Repeat("•", 8)
	}
	return chave[:7] + strings.Repeat("•", 8) + chave[len(chave)-3:]
}

func getEstilo(w http.ResponseWriter, r *http.Request) {
	mods, _ := linhas(db.Query(`SELECT m.id,m.nome,m.caminho,m.tamanho,m.criado_em,COALESCE(m.arquivo_id,0) AS arquivo_id,COALESCE(f.materia,'') AS materia
		FROM modelos_estilo m LEFT JOIN arquivos f ON f.id=m.arquivo_id ORDER BY m.id`))
	responder(w, map[string]any{
		"descricao":     getConfig("estilo_descricao"),
		"guia":          getConfig("estilo_guia"),
		"provedor":      provedorResumo(),
		"provedor_cfg":  getConfig("resumo_provedor"),
		"claude_chave":  mascarar(getConfig("claude_chave")),
		"claude_ok":     getConfig("claude_chave") != "",
		"claude_modelo": modeloClaude(),
		"claude_lista":  modelosClaude,
		"gemini_ok":     getConfig("gemini_chave") != "",
		"auto":          getConfig("resumo_auto"),
		"modelos":       mods,
	})
}

func postEstilo(w http.ResponseWriter, r *http.Request) {
	var b map[string]string
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	for _, k := range []string{"estilo_descricao", "estilo_guia"} {
		if v, ok := b[k]; ok {
			setConfig(k, cortar(strings.TrimSpace(v), 20000))
		}
	}
	if v, ok := b["resumo_provedor"]; ok && (v == "gemini" || v == "claude") {
		setConfig("resumo_provedor", v)
	}
	if v, ok := b["claude_modelo"]; ok {
		setConfig("claude_modelo", v)
	}
	if v, ok := b["resumo_auto"]; ok && (v == "" || v == "0" || v == "teoria" || v == "todos") {
		setConfig("resumo_auto", v)
	}
	if v, ok := b["claude_chave"]; ok && !strings.Contains(v, "•") {
		setConfig("claude_chave", strings.TrimSpace(v))
	}
	responder(w, map[string]any{"ok": true})
}

// ---------------------------------------------------------------- modelos de estilo

var extModelo = map[string]string{".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}

func postModeloEstilo(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		falha(w, err, 400)
		return
	}
	f, cab, err := r.FormFile("arquivo")
	if err != nil {
		falha(w, err, 400)
		return
	}
	defer f.Close()
	ext := strings.ToLower(filepath.Ext(cab.Filename))
	if extModelo[ext] == "" {
		falha(w, fmt.Errorf("envie um PDF ou uma imagem (PNG/JPG) do seu modelo"), 400)
		return
	}
	pasta := filepath.Join(dadosDir, "resumos", "modelos")
	os.MkdirAll(pasta, 0o755)
	base := nomeSeguro(strings.TrimSuffix(cab.Filename, filepath.Ext(cab.Filename)))
	rel := filepath.Join("resumos", "modelos", time.Now().Format("20060102-150405 ")+base+ext)
	out, err := os.Create(filepath.Join(dadosDir, rel))
	if err != nil {
		falha(w, err, 500)
		return
	}
	tam, _ := io.Copy(out, f)
	out.Close()
	res, err := db.Exec(`INSERT INTO modelos_estilo(nome,caminho,tamanho) VALUES(?,?,?)`, base+ext, filepath.ToSlash(rel), tam)
	if err != nil {
		falha(w, err, 500)
		return
	}
	id, _ := res.LastInsertId()
	responder(w, map[string]any{"ok": true, "id": id})
}

// postModelosMeus: usa PDFs/imagens de "Meus materiais" como modelos de estilo, sem copiar o arquivo.
// Corpo: {"ids":[1,2]} para escolher; vazio = todos os seus materiais que ainda não são modelo.
func postModelosMeus(w http.ResponseWriter, r *http.Request) {
	var b struct {
		IDs []int64 `json:"ids"`
	}
	json.NewDecoder(r.Body).Decode(&b)
	q := `SELECT id,nome,caminho,COALESCE(tamanho,0) FROM arquivos WHERE origem='meu'
		AND id NOT IN (SELECT arquivo_id FROM modelos_estilo WHERE arquivo_id IS NOT NULL)`
	rows, err := db.Query(q + ` ORDER BY id`)
	if err != nil {
		falha(w, err, 500)
		return
	}
	escolha := map[int64]bool{}
	for _, id := range b.IDs {
		escolha[id] = true
	}
	type item struct {
		id            int64
		nome, caminho string
		tam           int64
	}
	var novos []item
	for rows.Next() {
		var it item
		rows.Scan(&it.id, &it.nome, &it.caminho, &it.tam)
		if len(escolha) > 0 && !escolha[it.id] {
			continue
		}
		if extModelo[strings.ToLower(filepath.Ext(it.caminho))] == "" {
			continue
		}
		novos = append(novos, it)
	}
	rows.Close()
	for _, it := range novos {
		db.Exec(`INSERT INTO modelos_estilo(nome,caminho,tamanho,arquivo_id) VALUES(?,?,?,?)`, it.nome, it.caminho, it.tam, it.id)
	}
	responder(w, map[string]any{"ok": true, "adicionados": len(novos)})
}

func delModeloEstilo(w http.ResponseWriter, r *http.Request) {
	var caminho string
	db.QueryRow(`SELECT caminho FROM modelos_estilo WHERE id=?`, r.PathValue("id")).Scan(&caminho)
	// só apaga o arquivo se foi enviado como modelo; um PDF de "Meus materiais" continua lá
	if caminho != "" && strings.HasPrefix(caminho, "resumos/modelos/") {
		os.Remove(filepath.Join(dadosDir, filepath.FromSlash(caminho)))
	}
	db.Exec(`DELETE FROM modelos_estilo WHERE id=?`, r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

// anexo: um arquivo enviado à IA junto com o pedido
type anexo struct {
	rotulo  string // texto que vai antes do arquivo
	mime    string // application/pdf, image/png...
	dados   []byte
	texto   string // quando não dá para mandar o arquivo (grande demais), vai o texto
	caminho string // arquivo de origem (para trocar pelo texto se o pedido ficar grande demais)
}

// caberNoPedido troca os PDFs maiores pelo texto deles até o total de arquivos caber no limite
// do pedido (Claude: 32 MB por pedido; Gemini: 20 MB), contando o aumento do base64.
func caberNoPedido(anexos []anexo, limite int) []anexo {
	total := func() (t int) {
		for _, a := range anexos {
			t += len(a.dados)
		}
		return
	}
	for total() > limite {
		maior := -1
		for i, a := range anexos {
			if a.dados != nil && (maior < 0 || len(a.dados) > len(anexos[maior].dados)) {
				maior = i
			}
		}
		if maior < 0 {
			break
		}
		a := &anexos[maior]
		texto := ""
		if a.caminho != "" && a.mime == "application/pdf" {
			texto = extrairTexto(a.caminho)
		}
		if strings.TrimSpace(texto) == "" {
			texto = "(arquivo grande demais para enviar junto; sem texto legível)"
		}
		a.dados, a.mime, a.texto = nil, "", cortar(texto, 150000)
		if a.rotulo != "" {
			a.rotulo += " — só o texto"
		}
	}
	return anexos
}

const (
	limiteModelos  = 14 << 20 // total dos modelos mandados à IA como arquivo
	maxModelos     = 6        // quantos modelos vão em cada pedido
	textoPorModelo = 30000    // modelo grande demais vai como texto (o jeito de escrever e os mnemônicos)
)

// anexosModelos: os modelos de estilo, os da mesma matéria primeiro (até 6; os arquivos somam no
// máximo 14 MB — o que não cabe vai como texto, para a IA ver ao menos o tom e os mnemônicos).
func anexosModelos(materia string) []anexo {
	rows, err := db.Query(`SELECT m.nome,m.caminho,COALESCE(f.materia,''),COALESCE(m.arquivo_id,0) FROM modelos_estilo m
		LEFT JOIN arquivos f ON f.id=m.arquivo_id ORDER BY m.id DESC LIMIT 40`)
	if err != nil {
		return nil
	}
	type mod struct {
		nome, caminho, materia string
		arq                    int64
	}
	var mods []mod
	for rows.Next() {
		var m mod
		rows.Scan(&m.nome, &m.caminho, &m.materia, &m.arq)
		mods = append(mods, m)
	}
	rows.Close()
	alvo := normTitulo(materia)
	if alvo != "" {
		sort.SliceStable(mods, func(i, j int) bool {
			return normTitulo(mods[i].materia) == alvo && normTitulo(mods[j].materia) != alvo
		})
	}
	var out []anexo
	total := 0
	for _, m := range mods {
		if len(out) >= maxModelos {
			break
		}
		cam := filepath.Join(dadosDir, filepath.FromSlash(m.caminho))
		dados, err := os.ReadFile(cam)
		if err != nil || len(dados) == 0 {
			continue
		}
		rot := "MODELO DE ESTILO (" + m.nome + ")"
		if total+len(dados) <= limiteModelos {
			total += len(dados)
			out = append(out, anexo{rotulo: rot, mime: extModelo[strings.ToLower(filepath.Ext(m.caminho))], dados: dados, caminho: cam})
			continue
		}
		if !strings.EqualFold(filepath.Ext(cam), ".pdf") {
			continue
		}
		var texto string
		if m.arq > 0 {
			db.QueryRow(`SELECT COALESCE(texto,'') FROM arquivos_fts WHERE rowid=?`, m.arq).Scan(&texto)
		}
		if strings.TrimSpace(texto) == "" {
			texto = extrairTexto(cam)
		}
		if strings.TrimSpace(texto) != "" {
			out = append(out, anexo{rotulo: rot + " — só o texto (arquivo grande)", texto: cortar(texto, textoPorModelo)})
		}
	}
	return out
}

// anotacoesDoAluno: o que o aluno anotou sobre esta aula e esta matéria (vai junto no resumo).
func anotacoesDoAluno(arquivoID int64, materia string) string {
	var aula int64
	db.QueryRow(`SELECT COALESCE(aula_id,0) FROM arquivos WHERE id=?`, arquivoID).Scan(&aula)
	rows, err := db.Query(`SELECT COALESCE(n.titulo,''), COALESCE(n.texto,''), CASE WHEN n.aula_id=? AND ?>0 THEN 0 ELSE 1 END AS ordem
		FROM anotacoes n LEFT JOIN aulas a ON a.id=n.aula_id
		WHERE (n.aula_id=? AND ?>0) OR (?<>'' AND lower(COALESCE(n.materia,a.materia,''))=lower(?))
		ORDER BY ordem, COALESCE(n.fixada,0) DESC, n.id DESC LIMIT 40`, aula, aula, aula, aula, materia, materia)
	if err != nil {
		return ""
	}
	defer rows.Close()
	var b strings.Builder
	for rows.Next() {
		var t, x string
		var o int
		rows.Scan(&t, &x, &o)
		x = strings.TrimSpace(x)
		if x == "" {
			continue
		}
		if b.Len() > 20000 {
			break
		}
		b.WriteString("- ")
		if o == 0 {
			b.WriteString("(desta aula) ")
		}
		if t != "" {
			b.WriteString(t + ": ")
		}
		b.WriteString(cortar(x, 3000) + "\n")
	}
	return b.String()
}

const instrucaoGuiaEstilo = `Você é designer instrucional. O aluno enviou MODELOS de materiais de estudo no estilo de que ele gosta.
Descreva esse estilo como um GUIA objetivo, em português, para outra IA recriar qualquer conteúdo do mesmo jeito.
Cubra, em tópicos curtos:
- Estrutura (como começa, divisão em seções, numeração, ordem, fechamento).
- Elementos visuais (caixas/quadros e para que serve cada um, tabelas, esquemas, mapas mentais, ícones/emojis, destaques).
- Cores (cite códigos hexadecimais aproximados) e tipografia (tamanhos, negrito, sublinhado, caixa alta).
- Densidade e tom (frases curtas ou longas, linguagem, uso de exemplos, mnemônicos, questões).
- O que NÃO fazer.
Não resuma o conteúdo dos modelos; descreva apenas o ESTILO. Responda só com o guia, sem introdução.`

func postAnalisarEstilo(w http.ResponseWriter, r *http.Request) {
	mods := anexosModelos("")
	if len(mods) == 0 {
		falha(w, fmt.Errorf("envie pelo menos um modelo (PDF ou imagem) primeiro"), 400)
		return
	}
	pedido := "Descreva o estilo destes modelos."
	if d := getConfig("estilo_descricao"); d != "" {
		pedido += "\nO aluno também disse como gosta de estudar: " + d
	}
	guia, _, err := chamarIAResumo(instrucaoGuiaEstilo, mods, pedido, 8000, 4*time.Minute)
	if err != nil {
		falha(w, err, 502)
		return
	}
	guia = strings.TrimSpace(guia)
	setConfig("estilo_guia", guia)
	responder(w, map[string]any{"ok": true, "guia": guia})
}

// ---------------------------------------------------------------- resumos

func getResumos(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT id,titulo,materia,arquivo_id,caminho,status,erro,pedido,provedor,modelo,custo,automatico,criado_em,inicio_em,pronto_em,COALESCE(dia,'') AS dia,COALESCE(etapa,'') AS etapa,
		length(COALESCE(html,'')) AS tamanho FROM resumos ORDER BY id DESC LIMIT 500`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func postResumo(w http.ResponseWriter, r *http.Request) {
	var b struct {
		ArquivoID int64  `json:"arquivo_id"`
		Pedido    string `json:"pedido"`
	}
	if err := lerJSON(r, &b); err != nil || b.ArquivoID == 0 {
		falha(w, fmt.Errorf("escolha um material"), 400)
		return
	}
	id, err := enfileirarResumo(b.ArquivoID, b.Pedido, false)
	if err != nil {
		falha(w, err, 400)
		return
	}
	responder(w, map[string]any{"ok": true, "id": id})
}

func enfileirarResumo(arquivoID int64, pedido string, auto bool) (int64, error) {
	var nome, materia, caminho string
	if err := db.QueryRow(`SELECT COALESCE(nome,''),COALESCE(materia,''),COALESCE(caminho,'') FROM arquivos WHERE id=?`, arquivoID).Scan(&nome, &materia, &caminho); err != nil {
		return 0, fmt.Errorf("material não encontrado")
	}
	if strings.ToLower(filepath.Ext(caminho)) != ".pdf" {
		return 0, fmt.Errorf("por enquanto só dá para resumir PDFs")
	}
	if auto {
		var n int
		db.QueryRow(`SELECT COUNT(*) FROM resumos WHERE arquivo_id=?`, arquivoID).Scan(&n)
		if n > 0 {
			return 0, nil
		}
	}
	titulo := strings.TrimSuffix(nome, filepath.Ext(nome))
	res, err := db.Exec(`INSERT INTO resumos(titulo,materia,arquivo_id,caminho,pedido,automatico) VALUES(?,?,?,?,?,?)`,
		titulo, materia, arquivoID, caminho, strings.TrimSpace(pedido), btoi(auto))
	if err != nil {
		return 0, err
	}
	avisarFila()
	return res.LastInsertId()
}

// resumoAutomatico: chamado quando chega um PDF novo do Prodez.
func resumoAutomatico(arquivoID int64, tipo, origem string) {
	modo := getConfig("resumo_auto")
	if modo != "teoria" && modo != "todos" || origem == "meu" {
		return
	}
	if modo == "teoria" && regexp.MustCompile(`(?i)exerc|quest|gabarito|simulado|lista`).MatchString(tipo) {
		return
	}
	enfileirarResumo(arquivoID, "", true)
}

func postRefazerResumo(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Pedido string `json:"pedido"`
	}
	lerJSON(r, &b)
	res, err := db.Exec(`UPDATE resumos SET status='fila', erro=NULL, pedido=? WHERE id=? AND status<>'gerando'`, strings.TrimSpace(b.Pedido), r.PathValue("id"))
	if n, _ := res.RowsAffected(); err != nil || n == 0 {
		falha(w, fmt.Errorf("este resumo está sendo gerado agora; espere terminar"), 409)
		return
	}
	avisarFila()
	responder(w, map[string]any{"ok": true})
}

func delResumo(w http.ResponseWriter, r *http.Request) {
	db.Exec(`DELETE FROM resumos WHERE id=?`, r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

// trabalharResumos faz a fila, um resumo por vez.
func trabalharResumos() {
	db.Exec(`UPDATE resumos SET status='fila' WHERE status='gerando'`) // o programa foi fechado no meio
	for {
		var id int64
		if db.QueryRow(`SELECT id FROM resumos WHERE status='fila' ORDER BY id LIMIT 1`).Scan(&id) != nil {
			select {
			case <-avisoFila:
			case <-time.After(time.Minute):
			}
			continue
		}
		db.Exec(`UPDATE resumos SET status='gerando', inicio_em=datetime('now','localtime') WHERE id=?`, id)
		html, provedor, modelo, custo, err := gerarResumo(id)
		if err != nil {
			db.Exec(`UPDATE resumos SET status='erro', erro=? WHERE id=?`, err.Error(), id)
			time.Sleep(3 * time.Second)
			continue
		}
		db.Exec(`UPDATE resumos SET status='pronto', erro=NULL, html=?, provedor=?, modelo=?, custo=?, pronto_em=datetime('now','localtime') WHERE id=?`,
			html, provedor, modelo, custo, id)
	}
}

const instrucaoResumo = `Você é um professor de cursinho e designer instrucional, especialista em concursos públicos brasileiros.
Sua tarefa: transformar o MATERIAL DE ESTUDO do aluno num RESUMO completo, didático e visual, no ESTILO de que ele gosta.

CONTEÚDO
- Cubra TODO o material, na mesma ordem, sem pular tópicos: conceitos, classificações, exceções, prazos, números, artigos de lei, súmulas e exemplos que aparecem nele.
- Seja fiel ao material. Quando acrescentar uma explicação sua, marque com "💡 Dica do professor".
- Destaque o que mais cai em prova e as pegadinhas das bancas.
- Ao final: "⚡ Revisão relâmpago" (10 a 20 itens curtos), um mapa mental do assunto (em HTML/CSS ou SVG) e de 5 a 10 questões no estilo de concurso, com o gabarito comentado dentro de <details><summary>Gabarito</summary>...</details>.

FORMATO
- Responda SOMENTE com um documento HTML completo (<!DOCTYPE html> até </html>), em português do Brasil, com todo o CSS dentro de <style>.
- Sem JavaScript, sem imagens ou fontes de fora (use emojis, CSS e SVG inline).
- Deve ficar bonito na tela e impresso em A4: use @page { size: A4; margin: 14mm }, -webkit-print-color-adjust: exact, e break-inside: avoid nas caixas e tabelas.
- Use recursos visuais: caixas coloridas por tipo (conceito, atenção/pegadinha, exemplo, dica, lei seca), tabelas comparativas, esquemas e fluxogramas, linhas do tempo, mnemônicos em destaque e títulos numerados.
- Comece com um cabeçalho com o título do assunto, a matéria e um sumário.`

const instrucaoEstiloModelos = `Os arquivos marcados como MODELO DE ESTILO mostram como o aluno gosta de estudar. Imite o estilo deles
(cores, organização, tipos de caixa, densidade, tom, uso de tabelas e esquemas). NÃO copie o conteúdo dos modelos.`

func gerarResumo(id int64) (html, provedor, modelo, custo string, err error) {
	var titulo, materia, caminho, pedido string
	var arquivoID int64
	if err = db.QueryRow(`SELECT COALESCE(titulo,''),COALESCE(materia,''),COALESCE(caminho,''),COALESCE(pedido,''),COALESCE(arquivo_id,0) FROM resumos WHERE id=?`, id).
		Scan(&titulo, &materia, &caminho, &pedido, &arquivoID); err != nil {
		return
	}
	var dia string
	var usarVideos int
	db.QueryRow(`SELECT COALESCE(dia,''),COALESCE(usar_videos,0) FROM resumos WHERE id=?`, id).Scan(&dia, &usarVideos)
	if dia != "" {
		return gerarResumoDia(id, dia, usarVideos == 1, pedido)
	}
	provedor = provedorResumo()
	if provedor == "gemini" && getConfig("gemini_chave") == "" {
		err = fmt.Errorf("configure a chave do Gemini (grátis) em Configurações, ou a do Claude na aba Resumos")
		return
	}
	material, err := anexoMaterial(caminho, arquivoID)
	if err != nil {
		return
	}
	sistema := instrucaoResumo
	if g := getConfig("estilo_guia"); g != "" {
		sistema += "\n\nGUIA DO ESTILO DO ALUNO (siga à risca; vale mais que as sugestões visuais acima):\n" + g
	}
	if d := getConfig("estilo_descricao"); d != "" {
		sistema += "\n\nO ALUNO DISSE COMO GOSTA DE ESTUDAR:\n" + d
	}
	anexos := anexosModelos(materia)
	if len(anexos) > 0 {
		sistema += "\n\n" + instrucaoEstiloModelos
	}
	if n := anotacoesDoAluno(arquivoID, materia); n != "" {
		sistema += "\n\nANOTAÇÕES DO ALUNO sobre este assunto (incorpore no resumo, nos lugares certos, numa caixa \"✍️ Minha anotação\"; corrija com delicadeza se alguma estiver errada):\n" + n
	}
	material.rotulo = "MATERIAL PARA RESUMIR — " + titulo
	anexos = append(anexos, material)
	texto := fmt.Sprintf("Faça o resumo do material \"%s\" (matéria: %s), no meu estilo.", titulo, materia)
	if pedido != "" {
		texto += "\nPEDIDO ESPECIAL DO ALUNO PARA ESTE RESUMO: " + pedido
	}
	resp, uso, err := chamarIAResumo(sistema, anexos, texto, 64000, 20*time.Minute)
	if err != nil {
		return
	}
	html = limparHTML(resp, titulo)
	if provedor == "claude" {
		modelo = modeloClaude()
		custo = uso
	} else {
		modelo = "Gemini"
		custo = "grátis"
	}
	return
}

const limitePDF = 18 << 20 // acima disso vai só o texto do PDF

func anexoMaterial(caminho string, arquivoID int64) (anexo, error) {
	cam := filepath.Join(dadosDir, filepath.FromSlash(caminho))
	dados, err := os.ReadFile(cam)
	if err != nil {
		return anexo{}, fmt.Errorf("não encontrei o PDF do material (%s)", caminho)
	}
	if len(dados) <= limitePDF {
		return anexo{mime: "application/pdf", dados: dados, caminho: cam}, nil
	}
	var texto string
	db.QueryRow(`SELECT COALESCE(texto,'') FROM arquivos_fts WHERE rowid=?`, arquivoID).Scan(&texto)
	if strings.TrimSpace(texto) == "" {
		texto = extrairTexto(cam)
	}
	if strings.TrimSpace(texto) == "" {
		return anexo{}, fmt.Errorf("o PDF é grande demais (%d MB) e não tem texto legível", len(dados)>>20)
	}
	return anexo{texto: cortar(texto, 600000)}, nil
}

var reCercaHTML = regexp.MustCompile("(?s)^\\s*```(?:html)?\\s*(.*?)\\s*```\\s*$")

// limparHTML tira cercas de markdown e garante um documento HTML completo.
func limparHTML(s, titulo string) string {
	s = strings.TrimSpace(s)
	if m := reCercaHTML.FindStringSubmatch(s); m != nil {
		s = m[1]
	}
	low := strings.ToLower(s)
	if i := strings.Index(low, "<!doctype"); i > 0 {
		s = s[i:]
	} else if i := strings.Index(low, "<html"); i > 0 {
		s = s[i:]
	}
	if !strings.Contains(strings.ToLower(s), "<html") {
		s = "<!DOCTYPE html><html lang=\"pt-BR\"><head><meta charset=\"UTF-8\"><title>" + escHTML(titulo) + "</title></head><body>" + s + "</body></html>"
	}
	return s
}

func escHTML(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;").Replace(s)
}

// chamarIAResumo manda o pedido (com os anexos) para a IA escolhida na aba Resumos.
// Devolve o texto e, no Claude, quanto custou.
func chamarIAResumo(sistema string, anexos []anexo, pedido string, maxTokens int64, limite time.Duration) (string, string, error) {
	if provedorResumo() == "claude" {
		anexos = caberNoPedido(anexos, 22<<20)
		return chamarClaude(getConfig("claude_chave"), modeloClaude(), sistema, anexos, pedido, maxTokens, limite)
	}
	anexos = caberNoPedido(anexos, 14<<20)
	var partes []parteIA
	for _, a := range anexos {
		if a.rotulo != "" {
			partes = append(partes, parteIA{Text: a.rotulo + ":"})
		}
		if a.dados != nil {
			partes = append(partes, parteIA{InlineData: &dadoInline{MimeType: a.mime, Data: base64.StdEncoding.EncodeToString(a.dados)}})
		} else {
			partes = append(partes, parteIA{Text: a.texto})
		}
	}
	partes = append(partes, parteIA{Text: pedido})
	cfg := map[string]any{"maxOutputTokens": min(maxTokens, 65536), "temperature": 0.4}
	t, err := chamarGeminiCfg(sistema, []conteudoIA{{"user", partes}}, cfg, limite)
	return t, "", err
}

// chamarClaude usa o SDK oficial da Anthropic, com streaming (respostas longas não estouram o tempo).
func chamarClaude(chave, modelo, sistema string, anexos []anexo, pedido string, maxTokens int64, limite time.Duration) (string, string, error) {
	if chave == "" {
		return "", "", fmt.Errorf("coloque a chave da Anthropic (Claude) na aba Resumos")
	}
	opts := []option.RequestOption{option.WithAPIKey(chave), option.WithMaxRetries(3)}
	if claudeBase != "" {
		opts = append(opts, option.WithBaseURL(claudeBase))
	}
	cliente := anthropic.NewClient(opts...)

	var blocos []anthropic.BetaContentBlockParamUnion
	ultimoModelo := -1
	for _, a := range anexos {
		if a.rotulo != "" {
			blocos = append(blocos, anthropic.NewBetaTextBlock(a.rotulo+":"))
		}
		switch {
		case a.dados == nil:
			blocos = append(blocos, anthropic.NewBetaTextBlock(a.texto))
		case a.mime == "application/pdf":
			blocos = append(blocos, anthropic.NewBetaDocumentBlock(anthropic.BetaBase64PDFSourceParam{Data: base64.StdEncoding.EncodeToString(a.dados)}))
		default:
			blocos = append(blocos, anthropic.NewBetaImageBlock(anthropic.BetaBase64ImageSourceParam{
				Data: base64.StdEncoding.EncodeToString(a.dados), MediaType: anthropic.BetaBase64ImageSourceMediaType(a.mime)}))
		}
		if strings.HasPrefix(a.rotulo, "MODELO DE ESTILO") {
			ultimoModelo = len(blocos) - 1
		}
	}
	// os modelos de estilo são iguais em todos os resumos: ficam em cache (sai mais barato em sequência)
	if ultimoModelo >= 0 {
		b := &blocos[ultimoModelo]
		switch {
		case b.OfDocument != nil:
			b.OfDocument.CacheControl = anthropic.NewBetaCacheControlEphemeralParam()
		case b.OfImage != nil:
			b.OfImage.CacheControl = anthropic.NewBetaCacheControlEphemeralParam()
		}
	}
	blocos = append(blocos, anthropic.NewBetaTextBlock(pedido))

	ctx, cancelar := context.WithTimeout(context.Background(), limite)
	defer cancelar()
	params := anthropic.BetaMessageNewParams{
		Model:     anthropic.Model(modelo),
		MaxTokens: maxTokens,
		System:    []anthropic.BetaTextBlockParam{{Text: sistema}},
		Messages:  []anthropic.BetaMessageParam{anthropic.NewBetaUserMessage(blocos...)},
		Thinking:  anthropic.BetaThinkingConfigParamUnion{OfAdaptive: &anthropic.BetaThinkingConfigAdaptiveParam{}},
		OutputConfig: anthropic.BetaOutputConfigParam{
			Effort: anthropic.BetaOutputConfigEffortHigh,
		},
		// se o modelo recusar por engano, outro modelo responde na mesma chamada
		Fallbacks: anthropic.BetaFallbacksParamOfDefault(),
		Betas:     []anthropic.AnthropicBeta{anthropic.AnthropicBetaServerSideFallback2026_07_01},
	}
	stream := cliente.Beta.Messages.NewStreaming(ctx, params)
	msg := anthropic.BetaMessage{}
	for stream.Next() {
		if err := msg.Accumulate(stream.Current()); err != nil {
			return "", "", err
		}
	}
	if err := stream.Err(); err != nil {
		return "", "", erroClaude(err)
	}
	if msg.StopReason == anthropic.BetaStopReasonRefusal {
		return "", "", fmt.Errorf("o Claude recusou este material (%s)", msg.StopDetails.Explanation)
	}
	var texto strings.Builder
	for _, b := range msg.Content {
		if t, ok := b.AsAny().(anthropic.BetaTextBlock); ok {
			texto.WriteString(t.Text)
		}
	}
	if texto.Len() == 0 {
		return "", "", fmt.Errorf("o Claude não devolveu texto")
	}
	if msg.StopReason == anthropic.BetaStopReasonMaxTokens {
		texto.WriteString("\n<p style=\"color:#c00\"><b>⚠️ O resumo ficou maior que o limite e foi cortado aqui. Use \"Refazer\" pedindo para dividir em partes.</b></p>")
	}
	return texto.String(), custoClaude(string(msg.Model), modelo, msg.Usage), nil
}

func custoClaude(usado, pedido string, u anthropic.BetaUsage) string {
	p, ok := precoClaude[usado]
	if !ok {
		p = precoClaude[pedido]
	}
	entrada := float64(u.InputTokens) + 1.25*float64(u.CacheCreationInputTokens) + 0.1*float64(u.CacheReadInputTokens)
	usd := (entrada*p[0] + float64(u.OutputTokens)*p[1]) / 1e6
	return fmt.Sprintf("US$ %.2f (%s tokens lidos, %s escritos)", math.Round(usd*100)/100,
		milhar(u.InputTokens+u.CacheCreationInputTokens+u.CacheReadInputTokens), milhar(u.OutputTokens))
}

func milhar(n int64) string {
	s := strconv.FormatInt(n, 10)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "." + s[i:]
	}
	return s
}

func erroClaude(err error) error {
	var apierr *anthropic.Error
	if errors.As(err, &apierr) {
		switch apierr.StatusCode {
		case 401:
			return fmt.Errorf("a chave do Claude não foi aceita (confira em console.anthropic.com)")
		case 402, 403:
			return fmt.Errorf("a conta da Anthropic está sem créditos ou sem permissão: %s", apierr.Error())
		case 429:
			return fmt.Errorf("limite de uso do Claude atingido; tente daqui a pouco")
		case 529, 503:
			return fmt.Errorf("os servidores do Claude estão sobrecarregados agora; tente daqui a pouco")
		}
		return fmt.Errorf("Claude: %s", apierr.Error())
	}
	return fmt.Errorf("sem conexão com o Claude: %v", err)
}

func postTestarClaude(w http.ResponseWriter, r *http.Request) {
	t, custo, err := chamarClaude(getConfig("claude_chave"), modeloClaude(), "Responda em português, numa frase curta.", nil, "Diga oi e confirme que está funcionando.", 2000, 2*time.Minute)
	if err != nil {
		falha(w, err, 502)
		return
	}
	responder(w, map[string]any{"ok": true, "resposta": t, "custo": custo, "modelo": modeloClaude()})
}

// ---------------------------------------------------------------- página do resumo

const barraResumo = `<div id="barra-estudos" style="position:sticky;top:0;z-index:99999;display:flex;gap:8px;align-items:center;justify-content:space-between;padding:8px 14px;background:#1e1b4b;color:#fff;font:14px system-ui,sans-serif;box-shadow:0 2px 8px #0004">
<span>✨ <b>%s</b></span><span style="display:flex;gap:8px">
<button id="eb-pdf" style="background:#22c55e;color:#fff;border:0;border-radius:8px;padding:7px 14px;font-weight:700;cursor:pointer">🖨️ Salvar em PDF</button>
<button id="eb-fechar" style="background:#fff2;color:#fff;border:0;border-radius:8px;padding:7px 12px;cursor:pointer">✕ Fechar</button></span></div>
<style nonce="%s">@media print{#barra-estudos{display:none!important}}</style>
<script nonce="%s">document.title=%q;document.getElementById('eb-pdf').addEventListener('click',()=>window.print());document.getElementById('eb-fechar').addEventListener('click',()=>{history.length>1?history.back():window.close()});</script>`

// paginaResumo mostra o HTML feito pela IA. A política de segurança impede qualquer script
// que a IA possa ter escrito; só a barrinha de cima (com o nonce) funciona.
func paginaResumo(w http.ResponseWriter, r *http.Request) {
	var titulo, html, status string
	if err := db.QueryRow(`SELECT COALESCE(titulo,''),COALESCE(html,''),status FROM resumos WHERE id=?`, r.PathValue("id")).Scan(&titulo, &html, &status); err != nil || html == "" {
		http.Error(w, "Resumo não encontrado ou ainda não ficou pronto.", 404)
		return
	}
	b := make([]byte, 16)
	rand.Read(b)
	nonce := hex.EncodeToString(b)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'nonce-"+nonce+"'; base-uri 'none'; form-action 'none'")
	barra := fmt.Sprintf(barraResumo, escHTML(titulo), nonce, nonce, titulo)
	low := strings.ToLower(html)
	if i := strings.Index(low, "<body"); i >= 0 {
		if j := strings.Index(low[i:], ">"); j >= 0 {
			p := i + j + 1
			io.WriteString(w, html[:p]+barra+html[p:])
			return
		}
	}
	io.WriteString(w, barra+html)
}

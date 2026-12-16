package main

// Resumo do dia: quando você termina as aulas do dia, um clique junta TUDO o que foi estudado
// naquele dia — o que o professor falou nos vídeos gravados (o áudio é transcrito pelo Gemini,
// grátis), os PDFs das aulas e as suas anotações — e a IA (Claude ou Gemini) monta um material
// de revisão único, no seu estilo, com os seus modelos.

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const esquemaDia = `
CREATE TABLE IF NOT EXISTS transcricoes (
  video_id INTEGER PRIMARY KEY,
  texto TEXT,
  segundos INTEGER DEFAULT 0,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);`

func registrarDia(m *http.ServeMux) {
	m.HandleFunc("GET /api/dia/estudo", getDiaEstudo)
	m.HandleFunc("POST /api/dia/resumo", postResumoDia)
}

type videoDia struct {
	ID         int64  `json:"id"`
	Titulo     string `json:"titulo"`
	Caminho    string `json:"-"`
	Tamanho    int64  `json:"tamanho"`
	Transcrito bool   `json:"transcrito"`
}

type arqDia struct {
	ID      int64  `json:"id"`
	Nome    string `json:"nome"`
	Tipo    string `json:"tipo"`
	Caminho string `json:"-"`
}

type aulaDia struct {
	ID        int64      `json:"id"`
	Curso     string     `json:"curso"`
	Materia   string     `json:"materia"`
	Titulo    string     `json:"titulo"`
	Professor string     `json:"professor"`
	Estudada  string     `json:"estudada_em"`
	Minutos   int        `json:"minutos"`
	Videos    []videoDia `json:"videos"`
	Arquivos  []arqDia   `json:"arquivos"`
	Anotacoes int        `json:"anotacoes"`
}

// aulasDoDia: aulas marcadas como estudadas no dia, ou com vídeo gravado no dia
func aulasDoDia(dia string) ([]aulaDia, error) {
	rows, err := db.Query(`SELECT a.id, COALESCE(c.nome,''), COALESCE(a.materia,''), COALESCE(a.titulo,''), COALESCE(a.professor,''),
		COALESCE(a.estudada_em,''), COALESCE(a.duracao_min,0)
		FROM aulas a LEFT JOIN cursos c ON c.id=a.curso_id
		WHERE date(a.estudada_em)=? OR a.id IN (SELECT aula_id FROM videos WHERE date(criado_em)=? AND aula_id IS NOT NULL)
		ORDER BY COALESCE(a.estudada_em,'9'), a.semana, a.ordem`, dia, dia)
	if err != nil {
		return nil, err
	}
	var aulas []aulaDia
	for rows.Next() {
		var a aulaDia
		rows.Scan(&a.ID, &a.Curso, &a.Materia, &a.Titulo, &a.Professor, &a.Estudada, &a.Minutos)
		aulas = append(aulas, a)
	}
	rows.Close()
	for i := range aulas {
		a := &aulas[i]
		a.Videos, a.Arquivos = []videoDia{}, []arqDia{}
		vr, err := db.Query(`SELECT v.id, COALESCE(v.titulo,''), COALESCE(v.caminho,''), COALESCE(v.tamanho,0), t.video_id IS NOT NULL
			FROM videos v LEFT JOIN transcricoes t ON t.video_id=v.id WHERE v.aula_id=? ORDER BY v.id`, a.ID)
		if err == nil {
			for vr.Next() {
				var v videoDia
				vr.Scan(&v.ID, &v.Titulo, &v.Caminho, &v.Tamanho, &v.Transcrito)
				if v.Tamanho > 50<<10 {
					a.Videos = append(a.Videos, v)
				}
			}
			vr.Close()
		}
		fr, err := db.Query(`SELECT id, COALESCE(nome,''), COALESCE(tipo,''), COALESCE(caminho,'') FROM arquivos WHERE aula_id=? ORDER BY id`, a.ID)
		if err == nil {
			for fr.Next() {
				var f arqDia
				fr.Scan(&f.ID, &f.Nome, &f.Tipo, &f.Caminho)
				a.Arquivos = append(a.Arquivos, f)
			}
			fr.Close()
		}
		db.QueryRow(`SELECT COUNT(*) FROM anotacoes WHERE aula_id=?`, a.ID).Scan(&a.Anotacoes)
	}
	return aulas, nil
}

func getDiaEstudo(w http.ResponseWriter, r *http.Request) {
	dia := r.URL.Query().Get("data")
	if dia == "" {
		dia = hoje()
	}
	aulas, err := aulasDoDia(dia)
	if err != nil {
		falha(w, err, 500)
		return
	}
	if aulas == nil {
		aulas = []aulaDia{}
	}
	var resumo int64
	db.QueryRow(`SELECT id FROM resumos WHERE dia=? ORDER BY id DESC LIMIT 1`, dia).Scan(&resumo)
	responder(w, map[string]any{"data": dia, "aulas": aulas, "gemini_ok": getConfig("gemini_chave") != "",
		"provedor": provedorResumo(), "resumo_id": resumo, "dia_completo": dia == hoje() && diaCompleto()})
}

// diaCompleto: hoje já tem aula estudada e não sobrou nenhuma aula de hoje (nem acumulada) em nenhum curso
func diaCompleto() bool {
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM aulas WHERE date(estudada_em)=?`, hoje()).Scan(&n)
	if n == 0 {
		return false
	}
	ids, _ := linhas(db.Query(`SELECT id FROM cursos`))
	for _, c := range ids {
		id, _ := c["id"].(int64)
		p, err := calcularPlano(id)
		if err != nil {
			continue
		}
		if q, _ := p["hoje_qtd"].(int); q > 0 {
			return false
		}
	}
	return true
}

func postResumoDia(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Data   string `json:"data"`
		Videos bool   `json:"videos"`
		Pedido string `json:"pedido"`
	}
	lerJSON(r, &b)
	if b.Data == "" {
		b.Data = hoje()
	}
	if _, err := time.Parse("2006-01-02", b.Data); err != nil {
		falha(w, fmt.Errorf("data inválida"), 400)
		return
	}
	aulas, err := aulasDoDia(b.Data)
	if err != nil {
		falha(w, err, 500)
		return
	}
	if len(aulas) == 0 {
		falha(w, fmt.Errorf("nenhuma aula estudada (ou gravada) em %s", dataBR(b.Data)), 400)
		return
	}
	var mats []string
	visto := map[string]bool{}
	for _, a := range aulas {
		if a.Materia != "" && !visto[a.Materia] {
			visto[a.Materia] = true
			mats = append(mats, a.Materia)
		}
	}
	usar := 0
	if b.Videos {
		usar = 1
	}
	res, err := db.Exec(`INSERT INTO resumos(titulo,materia,status,pedido,dia,usar_videos) VALUES(?,?,'fila',?,?,?)`,
		"📅 Resumo do dia "+dataBR(b.Data), strings.Join(mats, ", "), strings.TrimSpace(b.Pedido), b.Data, usar)
	if err != nil {
		falha(w, err, 500)
		return
	}
	id, _ := res.LastInsertId()
	avisarFila()
	responder(w, map[string]any{"ok": true, "id": id})
}

func etapaResumo(id int64, texto string) {
	db.Exec(`UPDATE resumos SET etapa=? WHERE id=?`, texto, id)
}

const instrucaoResumoDia = `Você é um professor de cursinho e designer instrucional, especialista em concursos públicos brasileiros.
O aluno terminou o dia de estudos. Você recebe, aula por aula, o que ele estudou HOJE: a TRANSCRIÇÃO do que o professor
falou no vídeo, os PDFs da aula e as anotações dele. Monte UM material de revisão do dia, completo, didático e visual.

CONTEÚDO
- Uma seção por aula (na ordem em que foram estudadas), com a matéria e o título da aula.
- Junte o PDF e a fala do professor: o professor muitas vezes explica, dá exemplos, macetes e avisos que NÃO estão no PDF —
  isso é o mais valioso. Marque o que veio só da fala com "🎙️ O professor disse".
- Destaque tudo que o professor disse que cai em prova, as pegadinhas, os prazos, números, artigos de lei e súmulas.
- Ignore conversa fora do assunto (avisos do curso, propaganda, "curtam o vídeo").
- Anotações do aluno: incorpore numa caixa "✍️ Minha anotação" no lugar certo (corrija com delicadeza se estiver errada).
- Ao final do dia: "⚡ Revisão relâmpago do dia" (15 a 30 itens curtos, de todas as aulas), um mapa mental do dia
  (HTML/CSS ou SVG) e de 8 a 15 questões no estilo de concurso misturando as aulas, com o gabarito comentado
  dentro de <details><summary>Gabarito</summary>...</details>.

FORMATO
- Responda SOMENTE com um documento HTML completo (<!DOCTYPE html> até </html>), em português do Brasil, com todo o CSS dentro de <style>.
- Sem JavaScript, sem imagens ou fontes de fora (use emojis, CSS e SVG inline).
- Deve ficar bonito na tela e impresso em A4: @page { size: A4; margin: 14mm }, -webkit-print-color-adjust: exact, break-inside: avoid nas caixas e tabelas.
- Comece com um cabeçalho "Revisão do dia DD/MM/AAAA", as matérias do dia, o tempo de aula e um sumário com as aulas.`

const instrucaoTranscricao = `Você transcreve videoaulas de cursinho para concursos públicos, em português do Brasil.
Transcreva TUDO o que o professor fala, fielmente e na ordem, em parágrafos. Pode tirar hesitações ("é…", "né", repetições),
mas não resuma e não pule explicações, exemplos, macetes, histórias e avisos.
Quando o professor enfatizar algo ("isso cai muito", "cuidado", "pegadinha", "anota aí"), escreva [DESTAQUE] antes do trecho.
Se ele ler um artigo de lei ou um slide, transcreva o que foi lido.
NUNCA invente: transcreva só o que é falado no áudio. Se o áudio não tiver fala (só música, bipes, ruído ou silêncio),
responda exatamente [SEM FALA].
Responda só com a transcrição, sem introdução.`

var errSemFala = errors.New("o vídeo não tem fala")

// transcricaoSuspeita: texto que não pode ter vindo do áudio (a IA inventou ou não recebeu o arquivo)
func transcricaoSuspeita(texto string, seg float64) bool {
	palavras := len(strings.Fields(texto))
	// ninguém fala mais de ~4 palavras por segundo
	if seg > 0 && float64(palavras) > seg*4.5+30 {
		return true
	}
	return reNaoRecebeu.MatchString(texto)
}

var reNaoRecebeu = regexp.MustCompile(`(?i)n[aã]o (foi|recebi|h[aá]) (enviad|anexad|nenhum)|nenhum (conte[uú]do|arquivo) (de|em) [aá]udio|disponibilize o [aá]udio|forne[cç]a o [aá]udio`)

// transcricaoVideo: a fala do professor no vídeo (fica guardada: na segunda vez não manda de novo)
func transcricaoVideo(v videoDia, etapa func(string)) (string, error) {
	var texto string
	if db.QueryRow(`SELECT texto FROM transcricoes WHERE video_id=?`, v.ID).Scan(&texto) == nil && texto != "" {
		if texto == "[SEM FALA]" {
			return "", errSemFala
		}
		return texto, nil
	}
	chave := getConfig("gemini_chave")
	if chave == "" {
		return "", fmt.Errorf("a transcrição dos vídeos usa o Gemini (grátis): coloque a chave em Configurações")
	}
	cam := filepath.Join(dadosDir, filepath.FromSlash(v.Caminho))
	etapa("tirando o áudio do vídeo")
	audio, seg, err := audioDoWebm(cam)
	if err != nil {
		return "", fmt.Errorf("não consegui tirar o áudio do vídeo: %v", err)
	}
	etapa(fmt.Sprintf("enviando o áudio (%s, %.1f MB) para o Gemini", duracaoTexto(seg), float64(len(audio))/(1<<20)))
	nome, uri, err := enviarArquivoGemini(chave, "aula-"+strconv.FormatInt(v.ID, 10)+".ogg", "audio/ogg", audio)
	if err != nil {
		return "", err
	}
	defer apagarArquivoGemini(chave, nome)
	etapa(fmt.Sprintf("transcrevendo a fala do professor (%s de áudio — leva alguns minutos)", duracaoTexto(seg)))
	conts := []conteudoIA{{"user", []parteIA{
		{Text: "Áudio da videoaula:"},
		{FileData: &dadoArq{MimeType: "audio/ogg", FileURI: uri}},
		{Text: "Transcreva a fala deste áudio. Se não houver fala, responda [SEM FALA]."},
	}}}
	for tentativa := 0; ; tentativa++ {
		texto, err = chamarGeminiCfg(instrucaoTranscricao, conts, map[string]any{"maxOutputTokens": 65536, "temperature": 0}, 20*time.Minute)
		if err != nil {
			return "", err
		}
		texto = strings.TrimSpace(texto)
		if strings.Contains(texto, "[SEM FALA]") && len(strings.Fields(texto)) < 12 {
			db.Exec(`INSERT OR REPLACE INTO transcricoes(video_id,texto,segundos) VALUES(?,?,?)`, v.ID, "[SEM FALA]", int(seg))
			return "", errSemFala
		}
		if texto != "" && !transcricaoSuspeita(texto, seg) {
			break
		}
		if tentativa >= 1 {
			return "", fmt.Errorf("a transcrição não saiu confiável (descartei para não entrar nada inventado na revisão)")
		}
	}
	db.Exec(`INSERT OR REPLACE INTO transcricoes(video_id,texto,segundos) VALUES(?,?,?)`, v.ID, texto, int(seg))
	return texto, nil
}

// enviarArquivoGemini manda um arquivo grande pela File API do Gemini (envio "resumable") e
// espera ele ficar pronto. Devolve o nome (files/...) e o endereço para usar no pedido.
func enviarArquivoGemini(chave, nomeExibido, mime string, dados []byte) (string, string, error) {
	base := strings.Replace(geminiBase, "/v1beta", "/upload/v1beta", 1)
	meta, _ := json.Marshal(map[string]any{"file": map[string]string{"display_name": nomeExibido}})
	req, _ := http.NewRequest("POST", base+"/files", bytes.NewReader(meta))
	req.Header.Set("x-goog-api-key", chave)
	req.Header.Set("X-Goog-Upload-Protocol", "resumable")
	req.Header.Set("X-Goog-Upload-Command", "start")
	req.Header.Set("X-Goog-Upload-Header-Content-Length", strconv.Itoa(len(dados)))
	req.Header.Set("X-Goog-Upload-Header-Content-Type", mime)
	req.Header.Set("Content-Type", "application/json")
	cli := &http.Client{Timeout: 30 * time.Minute}
	resp, err := cli.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("sem conexão com o Gemini: %v", err)
	}
	io.Copy(io.Discard, resp.Body)
	resp.Body.Close()
	envio := resp.Header.Get("X-Goog-Upload-URL")
	if envio == "" {
		return "", "", fmt.Errorf("o Gemini recusou o envio do áudio (HTTP %d)", resp.StatusCode)
	}
	req, _ = http.NewRequest("POST", envio, bytes.NewReader(dados))
	req.Header.Set("X-Goog-Upload-Offset", "0")
	req.Header.Set("X-Goog-Upload-Command", "upload, finalize")
	resp, err = cli.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("o envio do áudio caiu: %v", err)
	}
	var out struct {
		File struct {
			Name  string `json:"name"`
			URI   string `json:"uri"`
			State string `json:"state"`
		} `json:"file"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	json.NewDecoder(resp.Body).Decode(&out)
	resp.Body.Close()
	if out.Error != nil || out.File.URI == "" {
		msg := fmt.Sprintf("HTTP %d", resp.StatusCode)
		if out.Error != nil {
			msg = out.Error.Message
		}
		return "", "", fmt.Errorf("o Gemini não aceitou o áudio: %s", msg)
	}
	// espera o Gemini processar o arquivo
	for fim := time.Now().Add(10 * time.Minute); out.File.State == "PROCESSING" && time.Now().Before(fim); {
		time.Sleep(3 * time.Second)
		req, _ = http.NewRequest("GET", geminiBase+"/"+out.File.Name, nil)
		req.Header.Set("x-goog-api-key", chave)
		resp, err = cli.Do(req)
		if err != nil {
			continue
		}
		var st struct {
			State string `json:"state"`
		}
		json.NewDecoder(resp.Body).Decode(&st)
		resp.Body.Close()
		if st.State != "" {
			out.File.State = st.State
		}
	}
	if out.File.State == "FAILED" {
		return "", "", fmt.Errorf("o Gemini não conseguiu ler o áudio")
	}
	return out.File.Name, out.File.URI, nil
}

func duracaoTexto(seg float64) string {
	if seg < 90 {
		return fmt.Sprintf("%d s", int(seg+0.5))
	}
	return fmt.Sprintf("%d min", int(seg/60+0.5))
}

func apagarArquivoGemini(chave, nome string) {
	if nome == "" {
		return
	}
	req, _ := http.NewRequest("DELETE", geminiBase+"/"+nome, nil)
	req.Header.Set("x-goog-api-key", chave)
	if resp, err := (&http.Client{Timeout: 30 * time.Second}).Do(req); err == nil {
		resp.Body.Close()
	}
}

func gerarResumoDia(id int64, dia string, usarVideos bool, pedido string) (html, provedor, modelo, custo string, err error) {
	aulas, err := aulasDoDia(dia)
	if err != nil {
		return
	}
	if len(aulas) == 0 {
		err = fmt.Errorf("nenhuma aula estudada em %s", dataBR(dia))
		return
	}
	provedor = provedorResumo()
	if provedor == "gemini" && getConfig("gemini_chave") == "" {
		err = fmt.Errorf("configure a chave do Gemini (grátis) em Configurações, ou a do Claude na aba Resumos")
		return
	}
	// matéria mais estudada no dia: os modelos dela vão primeiro
	conta := map[string]int{}
	for _, a := range aulas {
		conta[a.Materia]++
	}
	mats := make([]string, 0, len(conta))
	for m := range conta {
		mats = append(mats, m)
	}
	sort.Slice(mats, func(i, j int) bool { return conta[mats[i]] > conta[mats[j]] })

	sistema := instrucaoResumoDia
	if g := getConfig("estilo_guia"); g != "" {
		sistema += "\n\nGUIA DO ESTILO DO ALUNO (siga à risca):\n" + g
	}
	if d := getConfig("estilo_descricao"); d != "" {
		sistema += "\n\nO ALUNO DISSE COMO GOSTA DE ESTUDAR:\n" + d
	}
	anexos := anexosModelos(mats[0])
	if len(anexos) > 0 {
		sistema += "\n\n" + instrucaoEstiloModelos
	}
	var avisos []string
	minutos := 0
	for i, a := range aulas {
		minutos += a.Minutos
		cab := fmt.Sprintf("========== AULA %d de %d — %s — %s", i+1, len(aulas), a.Materia, a.Titulo)
		if a.Professor != "" {
			cab += " (prof. " + a.Professor + ")"
		}
		anexos = append(anexos, anexo{texto: cab + " =========="})
		if usarVideos {
			for k, v := range a.Videos {
				etapa := func(s string) {
					etapaResumo(id, fmt.Sprintf("Aula %d de %d (%s): vídeo %d — %s", i+1, len(aulas), a.Titulo, k+1, s))
				}
				t, e := transcricaoVideo(v, etapa)
				if e == errSemFala {
					continue
				}
				if e != nil {
					avisos = append(avisos, fmt.Sprintf("%s: %v", a.Titulo, e))
					continue
				}
				anexos = append(anexos, anexo{rotulo: "TRANSCRIÇÃO DO VÍDEO (o que o professor falou)", texto: cortar(t, 300000)})
			}
		}
		etapaResumo(id, fmt.Sprintf("Aula %d de %d (%s): juntando PDFs e anotações", i+1, len(aulas), a.Titulo))
		for _, f := range a.Arquivos {
			cam := filepath.Join(dadosDir, filepath.FromSlash(f.Caminho))
			if !strings.EqualFold(filepath.Ext(cam), ".pdf") {
				continue
			}
			dados, e := os.ReadFile(cam)
			if e != nil || len(dados) == 0 {
				continue
			}
			anexos = append(anexos, anexo{rotulo: "PDF DA AULA (" + f.Nome + ")", mime: "application/pdf", dados: dados, caminho: cam})
		}
		if n := anotacoesDaAula(a.ID); n != "" {
			anexos = append(anexos, anexo{rotulo: "ANOTAÇÕES DO ALUNO NESTA AULA", texto: n})
		}
	}
	etapaResumo(id, fmt.Sprintf("Montando a revisão do dia com a IA (%d aulas) — leva de 3 a 15 min", len(aulas)))
	texto := fmt.Sprintf("Monte a revisão do dia %s (%d aulas, cerca de %d min de aula), no meu estilo.", dataBR(dia), len(aulas), minutos)
	if pedido != "" {
		texto += "\nPEDIDO ESPECIAL DO ALUNO: " + pedido
	}
	resp, uso, err := chamarIAResumo(sistema, anexos, texto, 64000, 30*time.Minute)
	if err != nil {
		return
	}
	html = limparHTML(resp, "Revisão do dia "+dataBR(dia))
	if len(avisos) > 0 {
		etapaResumo(id, "⚠️ "+strings.Join(avisos, " · "))
	} else {
		etapaResumo(id, "")
	}
	if provedor == "claude" {
		modelo, custo = modeloClaude(), uso
	} else {
		modelo, custo = "Gemini", "grátis"
	}
	return
}

func anotacoesDaAula(aula int64) string {
	rows, err := db.Query(`SELECT COALESCE(titulo,''), COALESCE(texto,'') FROM anotacoes WHERE aula_id=? ORDER BY id`, aula)
	if err != nil {
		return ""
	}
	defer rows.Close()
	var b strings.Builder
	for rows.Next() {
		var t, x string
		rows.Scan(&t, &x)
		if x = strings.TrimSpace(x); x == "" {
			continue
		}
		b.WriteString("- ")
		if t != "" {
			b.WriteString(t + ": ")
		}
		b.WriteString(cortar(x, 4000) + "\n")
	}
	return b.String()
}

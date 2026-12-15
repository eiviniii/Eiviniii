package main

// Juntar PDFs da matéria, banco de questões (a partir dos PDFs de exercícios) e análise de edital.

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/pdfcpu/pdfcpu/pkg/api"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/model"
)

func init() {
	model.ConfigPath = "disable" // não cria pasta de configuração no computador: tudo fica no pendrive
}

func registrarExtras(m *http.ServeMux) {
	m.HandleFunc("GET /api/juntar", getJuntar)

	m.HandleFunc("POST /api/questoes/extrair", postExtrairQuestoes)
	m.HandleFunc("GET /api/questoes", getQuestoes)
	m.HandleFunc("GET /api/questoes/resumo", getResumoQuestoes)
	m.HandleFunc("POST /api/questoes/{id}/responder", postResponder)

	m.HandleFunc("POST /api/editais", postEdital)
	m.HandleFunc("GET /api/editais", getEditais)
	m.HandleFunc("GET /api/editais/{id}", getEdital)
	m.HandleFunc("POST /api/editais/{id}/analisar", postAnalisarEdital)
	m.HandleFunc("DELETE /api/editais/{id}", delEdital)

	m.HandleFunc("GET /api/texto/pendentes", getTextoPendentes)
	m.HandleFunc("POST /api/texto/{tipo}/{id}", postTexto)
}

// ==================== JUNTAR APRESENTAÇÕES ====================

type arqJuntar struct {
	Caminho, Nome, Aula, Texto string
	Semana                     int
}

func arquivosDaMateria(materia, tipo string) []arqJuntar {
	rows, err := db.Query(`SELECT f.caminho, f.nome, COALESCE(a.titulo,''), COALESCE(a.semana,0), COALESCE(t.texto,'')
		FROM arquivos f LEFT JOIN aulas a ON a.id=f.aula_id LEFT JOIN arquivos_fts t ON t.rowid=f.id
		WHERE f.materia=? AND f.tipo=?
		ORDER BY CASE WHEN a.semana IS NULL OR a.semana=0 THEN 999 ELSE a.semana END,
		 CASE a.dia WHEN 'Segunda' THEN 1 WHEN 'Terça' THEN 2 WHEN 'Quarta' THEN 3 WHEN 'Quinta' THEN 4 WHEN 'Sexta' THEN 5 ELSE 6 END,
		 a.ordem, f.criado_em`, materia, tipo)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var l []arqJuntar
	for rows.Next() {
		var a arqJuntar
		rows.Scan(&a.Caminho, &a.Nome, &a.Aula, &a.Semana, &a.Texto)
		l = append(l, a)
	}
	return l
}

func getJuntar(w http.ResponseWriter, r *http.Request) {
	materia := r.URL.Query().Get("materia")
	tipo := r.URL.Query().Get("tipo")
	if tipo == "" {
		tipo = "Apresentação"
	}
	arqs := arquivosDaMateria(materia, tipo)
	if len(arqs) == 0 {
		falha(w, fmt.Errorf("nenhum arquivo de %s em %s", tipo, materia), 404)
		return
	}
	pasta := filepath.Join(dadosDir, "juntados")
	os.MkdirAll(pasta, 0o755)
	base := nomeSeguro(materia + " - " + tipo + " (todas)")

	if r.URL.Query().Get("formato") == "txt" {
		var sb strings.Builder
		fmt.Fprintf(&sb, "MATÉRIA: %s — %s (%d arquivos)\n\n", materia, tipo, len(arqs))
		sb.WriteString("PEDIDO PARA A IA: Com base no conteúdo abaixo (minhas aulas do cursinho), crie um material de estudos\n" +
			"personalizado em PDF para concurso público: resumo organizado por tópicos, esquemas e tabelas comparativas,\n" +
			"macetes de memorização, pontos que mais caem em prova, pegadinhas comuns e, no fim, 10 questões\n" +
			"no estilo da banca com gabarito comentado. Linguagem simples e direta.\n\n")
		for _, a := range arqs {
			fmt.Fprintf(&sb, "==================== ")
			if a.Semana > 0 {
				fmt.Fprintf(&sb, "Semana %02d · ", a.Semana)
			}
			fmt.Fprintf(&sb, "%s · %s ====================\n", a.Aula, a.Nome)
			if a.Texto == "" {
				sb.WriteString("[arquivo sem texto (imagem) — envie o PDF junto]\n\n")
			} else {
				sb.WriteString(a.Texto + "\n\n")
			}
		}
		destino := filepath.Join(pasta, base+".txt")
		os.WriteFile(destino, []byte(sb.String()), 0o644)
		definirNomeDownload(w, base+".txt")
		http.ServeFile(w, r, destino)
		return
	}

	// PDF único: valida cada um (pula arquivo protegido/corrompido) e converte imagens em página
	tmp, _ := os.MkdirTemp(filepath.Join(dadosDir, "tmp"), "juntar-")
	defer os.RemoveAll(tmp)
	conf := model.NewDefaultConfiguration()
	var entrada, ignorados []string
	for i, a := range arqs {
		c := filepath.Join(dadosDir, filepath.FromSlash(a.Caminho))
		switch strings.ToLower(filepath.Ext(c)) {
		case ".pdf":
			if api.ValidateFile(context.Background(), c, conf, nil) == nil {
				entrada = append(entrada, c)
			} else {
				ignorados = append(ignorados, a.Nome)
			}
		case ".png", ".jpg", ".jpeg", ".webp":
			saida := filepath.Join(tmp, fmt.Sprintf("img%03d.pdf", i))
			if api.ImportImagesFile(context.Background(), []string{c}, saida, nil, conf) == nil {
				entrada = append(entrada, saida)
			} else {
				ignorados = append(ignorados, a.Nome)
			}
		default:
			ignorados = append(ignorados, a.Nome)
		}
	}
	if len(entrada) == 0 {
		falha(w, fmt.Errorf("nenhum PDF válido para juntar"), 422)
		return
	}
	destino := filepath.Join(pasta, base+".pdf")
	if err := api.MergeCreateFile(context.Background(), entrada, destino, false, conf); err != nil {
		falha(w, fmt.Errorf("erro ao juntar: %v", err), 500)
		return
	}
	if len(ignorados) > 0 {
		w.Header().Set("X-Ignorados", urlEscape(strings.Join(ignorados, "; ")))
	}
	definirNomeDownload(w, base+".pdf")
	http.ServeFile(w, r, destino)
}

func urlEscape(s string) string {
	var b strings.Builder
	for _, c := range []byte(s) {
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || strings.IndexByte("-_.", c) >= 0 {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// ==================== QUESTÕES ====================

type alternativa struct {
	Letra string `json:"letra"`
	Texto string `json:"texto"`
}

type questao struct {
	Numero       int           `json:"numero"`
	Tipo         string        `json:"tipo"`
	Enunciado    string        `json:"enunciado"`
	Alternativas []alternativa `json:"alternativas"`
	Gabarito     string        `json:"gabarito"`
	Comentario   string        `json:"comentario"`
}

var (
	reCabGabarito  = regexp.MustCompile(`(?im)^[ \t]*gabaritos?\b[^\n]{0,60}$`)
	reParGabarito  = regexp.MustCompile(`(?i)\b(\d{1,3})\s*[\.\-–:)]?\s*(certo|errado|[A-E])\b`)
	reInicioLinha  = regexp.MustCompile(`(?m)^[ \t]*(?:quest[aã]o\s*)?(\d{1,3})\s*[\.\)\-–:]\s*`)
	reInicioSolto  = regexp.MustCompile(`(?i)(?:quest[aã]o\s*(\d{1,3})\s*[\.\)\-–:]?|(?:^|\s)(\d{1,3})\s*[\.\)]\s+)`)
	reGabInline    = regexp.MustCompile(`(?i)(?:gabarito|resposta(?:\s*correta)?)\s*[:\-–]?\s*(?:letra\s*)?(certo|errado|[A-E])\b`)
	reAlternativa  = regexp.MustCompile(`(?m)(?:^|\s)\(?([A-Ea-e])\s*[\)\.]\s+`)
	reComentario   = regexp.MustCompile(`(?i)coment[aá]rios?\s*[:\-–]?`)
	reSoEspacoPont = regexp.MustCompile(`[\s\.\-–:)(|,;]+`)
)

func normGabarito(g, tipo string) string {
	g = strings.TrimSpace(strings.ToUpper(g))
	if tipo == "CE" {
		switch g {
		case "C", "CERTO", "CERTA":
			return "Certo"
		case "E", "ERRADO", "ERRADA":
			return "Errado"
		}
	}
	if g == "CERTO" {
		return "Certo"
	}
	if g == "ERRADO" {
		return "Errado"
	}
	return g
}

// extrairQuestoes lê o texto de um PDF de exercícios e separa as questões (heurística, sem internet).
func extrairQuestoes(texto string) []questao {
	texto = strings.ReplaceAll(texto, "\r", "")
	corpo := texto
	gabTabela := map[int]string{}
	// tabela de gabarito no fim ("GABARITO 1-C 2-E 3-A ...")
	if locs := reCabGabarito.FindAllStringIndex(texto, -1); len(locs) > 0 {
		for i := len(locs) - 1; i >= 0; i-- {
			bloco := texto[locs[i][1]:]
			if len(bloco) > 3000 {
				bloco = bloco[:3000]
			}
			if g := gabaritoEmTabela(bloco); len(g) > 0 {
				gabTabela = g
				corpo = texto[:locs[i][0]]
				break
			}
			pares := reParGabarito.FindAllStringSubmatch(bloco, -1)
			sobra := reSoEspacoPont.ReplaceAllString(reParGabarito.ReplaceAllString(bloco, ""), "")
			if len(pares) >= 1 && len(sobra) < len(bloco)*4/10 {
				for _, p := range pares {
					n, _ := strconv.Atoi(p[1])
					gabTabela[n] = p[2]
				}
				corpo = texto[:locs[i][0]]
				break
			}
		}
	}
	// início de cada questão, exigindo números em sequência (1, 2, 3...) para não confundir com listas
	type ini struct{ pos, fimNum, num int }
	acharInicios := func(re *regexp.Regexp) []ini {
		var todos []ini
		for _, m := range re.FindAllStringSubmatchIndex(corpo, -1) {
			n := -1
			for g := 1; g < len(m)/2; g++ {
				if m[2*g] >= 0 {
					n, _ = strconv.Atoi(corpo[m[2*g]:m[2*g+1]])
					break
				}
			}
			if n > 0 {
				todos = append(todos, ini{m[0], m[1], n})
			}
		}
		var seq []ini
		esperado := 0
		for _, t := range todos {
			if esperado == 0 && t.num <= 3 || t.num == esperado {
				seq = append(seq, t)
				esperado = t.num + 1
			}
		}
		return seq
	}
	inicios := acharInicios(reInicioLinha)
	if len(inicios) < 2 {
		inicios = acharInicios(reInicioSolto)
	}
	var out []questao
	for i, in := range inicios {
		fim := len(corpo)
		if i+1 < len(inicios) {
			fim = inicios[i+1].pos
		}
		bloco := strings.TrimSpace(corpo[in.fimNum:fim])
		q := questao{Numero: in.num}
		if m := reGabInline.FindStringSubmatchIndex(bloco); m != nil {
			q.Gabarito = bloco[m[2]:m[3]]
			resto := bloco[m[1]:]
			if c := reComentario.FindStringIndex(resto); c != nil {
				q.Comentario = strings.TrimSpace(resto[c[1]:])
			} else {
				q.Comentario = strings.TrimSpace(resto)
			}
			bloco = strings.TrimSpace(bloco[:m[0]])
		}
		// alternativas a), b), c)... em sequência
		alts := reAlternativa.FindAllStringSubmatchIndex(bloco, -1)
		var seq [][]int
		for _, a := range alts {
			letra := strings.ToLower(bloco[a[2]:a[3]])
			if int(letra[0]-'a') == len(seq) {
				seq = append(seq, a)
			}
		}
		if len(seq) >= 2 {
			q.Tipo = "ME"
			q.Enunciado = strings.TrimSpace(bloco[:seq[0][0]])
			for k, a := range seq {
				f := len(bloco)
				if k+1 < len(seq) {
					f = seq[k+1][0]
				}
				q.Alternativas = append(q.Alternativas, alternativa{strings.ToUpper(bloco[a[2]:a[3]]), strings.TrimSpace(bloco[a[1]:f])})
			}
		} else {
			q.Tipo = "CE"
			q.Enunciado = bloco
		}
		if q.Gabarito == "" {
			q.Gabarito = gabTabela[q.Numero]
		}
		q.Gabarito = normGabarito(q.Gabarito, q.Tipo)
		if len([]rune(q.Enunciado)) < 15 {
			continue
		}
		out = append(out, q)
	}
	return out
}

const instrucaoQuestoes = `Você extrai questões de concurso de um texto de PDF (lista de exercícios).
Responda SOMENTE com um JSON: uma lista de objetos com os campos:
"numero" (inteiro), "tipo" ("ME" para múltipla escolha ou "CE" para certo/errado),
"enunciado" (texto completo, incluindo texto-base se houver), "alternativas" (lista de {"letra":"A","texto":"..."}; vazia se CE),
"gabarito" (letra "A".."E", ou "Certo"/"Errado"; se o gabarito não estiver no texto, deixe ""), "comentario" (comentário do professor, se houver; senão "").
Não invente questões nem gabaritos. Mantenha o texto original.`

func salvarQuestoes(arquivoID int64, materia, origem string, qs []questao) int {
	tx, err := db.Begin()
	if err != nil {
		return 0
	}
	defer tx.Rollback()
	n := 0
	for _, q := range qs {
		alts, _ := json.Marshal(q.Alternativas)
		_, err := tx.Exec(`INSERT INTO questoes(arquivo_id,materia,numero,tipo,enunciado,alternativas,gabarito,comentario,origem) VALUES(?,?,?,?,?,?,?,?,?)
			ON CONFLICT(arquivo_id,numero) DO UPDATE SET tipo=excluded.tipo, enunciado=excluded.enunciado, alternativas=excluded.alternativas,
			 gabarito=COALESCE(NULLIF(excluded.gabarito,''),gabarito), comentario=COALESCE(NULLIF(excluded.comentario,''),comentario), origem=excluded.origem, materia=excluded.materia`,
			arquivoID, materia, q.Numero, q.Tipo, q.Enunciado, string(alts), q.Gabarito, q.Comentario, origem)
		if err == nil {
			n++
		}
	}
	tx.Commit()
	return n
}

// extrairDoArquivo: usa a heurística; com ia=true pede ao Gemini (melhor para PDFs bagunçados).
func extrairDoArquivo(id int64, ia bool) (int, error) {
	var materia, texto string
	if err := db.QueryRow(`SELECT f.materia, COALESCE(t.texto,'') FROM arquivos f LEFT JOIN arquivos_fts t ON t.rowid=f.id WHERE f.id=?`, id).Scan(&materia, &texto); err != nil {
		return 0, fmt.Errorf("arquivo não encontrado")
	}
	if strings.TrimSpace(texto) == "" {
		return 0, fmt.Errorf("este arquivo não tem texto (é imagem): não dá para extrair questões")
	}
	if !ia {
		return salvarQuestoes(id, materia, "auto", extrairQuestoes(texto)), nil
	}
	resp, err := chamarGemini(instrucaoQuestoes, []conteudoIA{{"user", []parteIA{{Text: cortar(texto, 300000)}}}}, true, 240*time.Second)
	if err != nil {
		return 0, err
	}
	var qs []questao
	if err := json.Unmarshal([]byte(limparJSON(resp)), &qs); err != nil {
		return 0, fmt.Errorf("a IA respondeu num formato inesperado: %v", err)
	}
	for i := range qs {
		if qs[i].Numero == 0 {
			qs[i].Numero = i + 1
		}
		if qs[i].Tipo != "ME" && len(qs[i].Alternativas) == 0 {
			qs[i].Tipo = "CE"
		}
		qs[i].Gabarito = normGabarito(qs[i].Gabarito, qs[i].Tipo)
	}
	db.Exec(`DELETE FROM questoes WHERE arquivo_id=? AND origem='auto'`, id)
	return salvarQuestoes(id, materia, "ia", qs), nil
}

func limparJSON(s string) string {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(s, "```json")
	s = strings.TrimPrefix(s, "```")
	return strings.TrimSpace(strings.TrimSuffix(s, "```"))
}

func postExtrairQuestoes(w http.ResponseWriter, r *http.Request) {
	var b struct {
		ArquivoID int64  `json:"arquivo_id"`
		Materia   string `json:"materia"`
		IA        bool   `json:"ia"`
	}
	lerJSON(r, &b)
	ids := []int64{b.ArquivoID}
	if b.ArquivoID == 0 {
		ids = nil
		rows, _ := db.Query(`SELECT id FROM arquivos WHERE tipo='Exercícios' AND (?='' OR materia=?)`, b.Materia, b.Materia)
		for rows != nil && rows.Next() {
			var id int64
			rows.Scan(&id)
			ids = append(ids, id)
		}
		if rows != nil {
			rows.Close()
		}
	}
	total := 0
	var erros []string
	for _, id := range ids {
		n, err := extrairDoArquivo(id, b.IA)
		total += n
		if err != nil {
			erros = append(erros, err.Error())
		}
	}
	if total == 0 && len(erros) > 0 {
		falha(w, fmt.Errorf("%s", erros[0]), 422)
		return
	}
	responder(w, map[string]any{"ok": true, "questoes": total, "arquivos": len(ids), "avisos": erros})
}

func getQuestoes(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	sqlq := `SELECT q.id,q.materia,q.numero,q.tipo,q.enunciado,q.alternativas,q.gabarito,q.comentario,f.nome AS arquivo,
		(SELECT correta FROM respostas WHERE questao_id=q.id ORDER BY id DESC LIMIT 1) AS ultima,
		(SELECT COUNT(*) FROM respostas WHERE questao_id=q.id) AS vezes
		FROM questoes q LEFT JOIN arquivos f ON f.id=q.arquivo_id WHERE 1=1`
	var args []any
	if m := q.Get("materia"); m != "" {
		sqlq += ` AND q.materia=?`
		args = append(args, m)
	}
	if a := q.Get("arquivo"); a != "" {
		sqlq += ` AND q.arquivo_id=?`
		args = append(args, a)
	}
	switch q.Get("modo") {
	case "novas":
		sqlq += ` AND NOT EXISTS (SELECT 1 FROM respostas WHERE questao_id=q.id)`
	case "erradas":
		sqlq += ` AND (SELECT correta FROM respostas WHERE questao_id=q.id ORDER BY id DESC LIMIT 1)=0`
	}
	if q.Get("aleatorio") == "1" {
		sqlq += ` ORDER BY random()`
	} else {
		sqlq += ` ORDER BY q.arquivo_id, q.numero`
	}
	lim := atoi(q.Get("limite"))
	if lim <= 0 || lim > 500 {
		lim = 50
	}
	sqlq += fmt.Sprintf(` LIMIT %d`, lim)
	l, err := linhas(db.Query(sqlq, args...))
	if err != nil {
		falha(w, err, 500)
		return
	}
	for _, x := range l {
		var alts []alternativa
		json.Unmarshal([]byte(fmt.Sprint(x["alternativas"])), &alts)
		x["alternativas"] = alts
	}
	responder(w, l)
}

func getResumoQuestoes(w http.ResponseWriter, r *http.Request) {
	mats, _ := linhas(db.Query(`SELECT q.materia, COUNT(*) AS total,
		SUM(EXISTS(SELECT 1 FROM respostas WHERE questao_id=q.id)) AS respondidas,
		SUM(COALESCE((SELECT correta FROM respostas WHERE questao_id=q.id ORDER BY id DESC LIMIT 1),-1)=1) AS acertos,
		SUM(COALESCE((SELECT correta FROM respostas WHERE questao_id=q.id ORDER BY id DESC LIMIT 1),-1)=0) AS erros,
		SUM(COALESCE(q.gabarito,'')='') AS sem_gabarito,
		(SELECT ROUND(AVG(r.tempo_seg)) FROM respostas r JOIN questoes q2 ON q2.id=r.questao_id WHERE q2.materia=q.materia AND r.tempo_seg>0) AS tempo_medio
		FROM questoes q GROUP BY q.materia ORDER BY q.materia`))
	arqs, _ := linhas(db.Query(`SELECT f.id,f.materia,f.nome,f.caminho,a.semana,
		(SELECT COUNT(*) FROM questoes WHERE arquivo_id=f.id) AS questoes
		FROM arquivos f LEFT JOIN aulas a ON a.id=f.aula_id WHERE f.tipo='Exercícios' ORDER BY f.materia, a.semana, f.criado_em`))
	var tempo struct{ hoje, semana, medio, qhoje int }
	db.QueryRow(`SELECT COALESCE(SUM(tempo_seg),0), COUNT(*) FROM respostas WHERE date(em)=date('now','localtime')`).Scan(&tempo.hoje, &tempo.qhoje)
	db.QueryRow(`SELECT COALESCE(SUM(tempo_seg),0) FROM respostas WHERE date(em)>=date('now','localtime','-6 day')`).Scan(&tempo.semana)
	db.QueryRow(`SELECT COALESCE(ROUND(AVG(tempo_seg)),0) FROM respostas WHERE tempo_seg>0`).Scan(&tempo.medio)
	alvo := tempoAlvoQuestao()
	responder(w, map[string]any{"materias": mats, "arquivos": arqs, "tempo": map[string]int{
		"hoje_seg": tempo.hoje, "questoes_hoje": tempo.qhoje, "semana_seg": tempo.semana, "medio_seg": tempo.medio, "alvo_seg": alvo}})
}

func postResponder(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Resposta string `json:"resposta"`
		TempoSeg int    `json:"tempo_seg"`
	}
	lerJSON(r, &b)
	var gab, tipo, coment string
	if err := db.QueryRow(`SELECT COALESCE(gabarito,''),tipo,COALESCE(comentario,'') FROM questoes WHERE id=?`, r.PathValue("id")).Scan(&gab, &tipo, &coment); err != nil {
		falha(w, fmt.Errorf("questão não encontrada"), 404)
		return
	}
	var correta any
	if gab != "" {
		c := 0
		if strings.EqualFold(normGabarito(b.Resposta, tipo), gab) {
			c = 1
		}
		correta = c
	}
	if b.TempoSeg < 0 || b.TempoSeg > 3*3600 {
		b.TempoSeg = 0
	}
	db.Exec(`INSERT INTO respostas(questao_id,resposta,correta,tempo_seg) VALUES(?,?,?,NULLIF(?,0))`, r.PathValue("id"), b.Resposta, correta, b.TempoSeg)
	responder(w, map[string]any{"correta": correta, "gabarito": gab, "comentario": coment})
}

// ==================== EDITAL ====================

const instrucaoEdital = `Você é especialista em editais de concursos públicos brasileiros. Leia o edital e devolva SOMENTE um JSON com:
{
 "orgao": "", "banca": "", "concurso": "", "resumo": "3 a 5 frases com o essencial",
 "taxa_inscricao": "", "link_inscricao": "",
 "inscricao": {"periodo":"", "taxa":"", "isencao":"quem tem direito e como pedir", "como_se_inscrever":""},
 "cargos": [{"nome":"","vagas":"","cadastro_reserva":"","vagas_pcd":"","vagas_negros":"","salario":"","requisitos":"","escolaridade":"","carga_horaria":"","local":""}],
 "remuneracao": {"resumo":"ex.: R$ 5.000,00 de subsídio + auxílios ≈ R$ 6.200,00", "itens":[{"cargo":"","item":"subsídio, vencimento básico, gratificação, auxílio-alimentação, auxílio-fardamento, adicional etc.","valor":"","observacao":""}], "durante_curso_formacao":"bolsa/remuneração durante o curso de formação, se houver", "total_estimado":"", "observacoes":""},
 "requisitos_gerais": ["idade, escolaridade, CNH, altura, aptidão física, nacionalidade, quitação eleitoral/militar etc."],
 "cronograma": [{"evento":"","data":"AAAA-MM-DD ou vazio","data_texto":"como está no edital","observacao":""}],
 "etapas": [{"nome":"","carater":"eliminatório/classificatório","data_texto":"","pontuacao_maxima":"","nota_minima":"","descricao":""}],
 "prova_objetiva": {"questoes_total":"","tipo":"múltipla escolha ou certo/errado","alternativas":"","duracao":"","penalidade":"ex.: uma errada anula uma certa","criterio_aprovacao":"","disciplinas":[{"nome":"","questoes":"","peso":"","pontos":"","minimo":"nota/acertos mínimos na disciplina, se houver"}]},
 "prova_discursiva": {"existe": false, "descricao":"", "pontuacao":"", "criterio":""},
 "taf": {"existe": false, "data_texto":"", "provas":[{"nome":"","masculino":"","feminino":"","tentativas":"","observacao":""}], "observacoes":""},
 "outras_etapas": [{"nome":"","descricao":""}],
 "conteudo_programatico": [{"disciplina":"","topicos":["",""]}],
 "criterios_desempate": [""],
 "documentos_exigidos": [""],
 "pontos_de_atencao": ["prazos curtos, exigências fáceis de perder, eliminações, regras de vestimenta/objetos proibidos etc."]
}
Use apenas o que está no edital; se algo não existir, deixe vazio. No TAF, copie os índices mínimos por sexo (e idade, se houver).
Na remuneração, separe cada parcela (subsídio/vencimento, gratificações, auxílios, adicionais) com o valor de cada uma e o total; se os valores mudarem por cargo, classe ou fase (curso de formação), diga em qual.
Na prova objetiva, informe por disciplina o número de questões, o peso e os pontos (questões × peso).
Liste TODAS as datas do cronograma em ordem. No conteúdo programático, separe os tópicos de cada disciplina.`

var reDataNum = regexp.MustCompile(`\b(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})\b`)
var reDataExt = regexp.MustCompile(`(?i)\b(\d{1,2})\s+de\s+(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(\s+de\s+\d{4})?`)

// datasNoTexto: sem IA, ao menos lista as frases do edital que têm datas.
func datasNoTexto(texto string) []map[string]string {
	var out []map[string]string
	vistos := map[string]bool{}
	for _, re := range []*regexp.Regexp{reDataNum, reDataExt} {
		for _, m := range re.FindAllStringIndex(texto, -1) {
			a, b := m[0]-140, m[1]+140
			if a < 0 {
				a = 0
			}
			if b > len(texto) {
				b = len(texto)
			}
			for a > 0 && !utf8Inicio(texto[a]) {
				a--
			}
			for b < len(texto) && !utf8Inicio(texto[b]) {
				b++
			}
			trecho := strings.Join(strings.Fields(texto[a:b]), " ")
			d := texto[m[0]:m[1]]
			if vistos[d+trecho[:min(40, len(trecho))]] {
				continue
			}
			vistos[d+trecho[:min(40, len(trecho))]] = true
			out = append(out, map[string]string{"data": d, "trecho": trecho})
			if len(out) >= 120 {
				return out
			}
		}
	}
	return out
}

func utf8Inicio(b byte) bool { return b&0xC0 != 0x80 }

func analisarEdital(id int64) error {
	var texto string
	if err := db.QueryRow(`SELECT COALESCE(texto,'') FROM editais WHERE id=?`, id).Scan(&texto); err != nil {
		return err
	}
	if strings.TrimSpace(texto) == "" {
		return fmt.Errorf("não consegui ler o texto do PDF do edital (pode ser escaneado/imagem)")
	}
	resp, err := chamarGemini(instrucaoEdital, []conteudoIA{{"user", []parteIA{{Text: "EDITAL:\n" + cortar(texto, 700000)}}}}, true, 300*time.Second)
	if err != nil {
		return err
	}
	resp = limparJSON(resp)
	var teste map[string]any
	if err := json.Unmarshal([]byte(resp), &teste); err != nil {
		return fmt.Errorf("a IA respondeu num formato inesperado: %v", err)
	}
	_, err = db.Exec(`UPDATE editais SET analise=? WHERE id=?`, resp, id)
	return err
}

func postEdital(w http.ResponseWriter, r *http.Request) {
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
	pasta := filepath.Join(dadosDir, "editais")
	os.MkdirAll(pasta, 0o755)
	ext := strings.ToLower(filepath.Ext(cab.Filename))
	if ext == "" {
		ext = ".pdf"
	}
	nome := nomeSeguro(strings.TrimSuffix(cab.Filename, filepath.Ext(cab.Filename)))
	rel := filepath.Join("editais", time.Now().Format("2006-01-02 ")+nome+ext)
	out, err := os.Create(filepath.Join(dadosDir, rel))
	if err != nil {
		falha(w, err, 500)
		return
	}
	io.Copy(out, f)
	out.Close()
	texto := extrairTexto(filepath.Join(dadosDir, rel))
	res, err := db.Exec(`INSERT INTO editais(nome,caminho,texto) VALUES(?,?,?)`, nome, filepath.ToSlash(rel), texto)
	if err != nil {
		falha(w, err, 500)
		return
	}
	id, _ := res.LastInsertId()
	guardarAnaliseLocal(id, texto)
	// a interface relê o PDF com o pdf.js (texto melhor) e então pede a análise
	responder(w, map[string]any{"ok": true, "id": id, "caminho": filepath.ToSlash(rel), "caracteres": len(texto), "ia": getConfig("gemini_chave") != ""})
}

func postAnalisarEdital(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err := analisarEdital(id); err != nil {
		falha(w, err, 502)
		return
	}
	responder(w, map[string]any{"ok": true})
}

func getEditais(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT id,nome,caminho,criado_em,
		json_extract(COALESCE(analise,analise_local),'$.orgao') AS orgao, json_extract(COALESCE(analise,analise_local),'$.concurso') AS concurso,
		json_extract(COALESCE(analise,analise_local),'$.banca') AS banca, analise IS NOT NULL AS analisado, analise_local IS NOT NULL AS lido FROM editais ORDER BY id DESC`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func getEdital(w http.ResponseWriter, r *http.Request) {
	var nome, caminho, texto, analise, local, criado string
	if err := db.QueryRow(`SELECT nome,caminho,COALESCE(texto,''),COALESCE(analise,''),COALESCE(analise_local,''),criado_em FROM editais WHERE id=?`, r.PathValue("id")).
		Scan(&nome, &caminho, &texto, &analise, &local, &criado); err != nil {
		falha(w, fmt.Errorf("edital não encontrado"), 404)
		return
	}
	resp := map[string]any{"id": r.PathValue("id"), "nome": nome, "caminho": caminho, "criado_em": criado, "datas": datasNoTexto(texto), "caracteres": len(texto)}
	resp["ia"] = analise != ""
	if analise == "" && local == "" && len(texto) > 200 {
		guardarAnaliseLocal(r.PathValue("id"), texto)
		db.QueryRow(`SELECT COALESCE(analise_local,'') FROM editais WHERE id=?`, r.PathValue("id")).Scan(&local)
	}
	if analise == "" {
		analise = local
	}
	if analise != "" {
		var a any
		json.Unmarshal([]byte(analise), &a)
		resp["analise"] = a
	}
	responder(w, resp)
}

func delEdital(w http.ResponseWriter, r *http.Request) {
	var caminho string
	db.QueryRow(`SELECT caminho FROM editais WHERE id=?`, r.PathValue("id")).Scan(&caminho)
	if caminho != "" {
		os.Remove(filepath.Join(dadosDir, filepath.FromSlash(caminho)))
	}
	db.Exec(`DELETE FROM editais WHERE id=?`, r.PathValue("id"))
	responder(w, map[string]any{"ok": true})
}

var reLinhaNums = regexp.MustCompile(`^\s*(\d{1,3}\s+)*\d{1,3}\s*$`)
var reLinhaLetras = regexp.MustCompile(`(?i)^\s*((certo|errado|[A-E]|anulada|x)\s+)*(certo|errado|[A-E]|anulada|x)\s*$`)

// gabaritoEmTabela lê o formato de tabela do Word:
//
//	1 2 3 4 5
//	C B D A C
func gabaritoEmTabela(bloco string) map[int]string {
	ls := strings.Split(bloco, "\n")
	g := map[int]string{}
	for i := 0; i+1 < len(ls); i++ {
		if !reLinhaNums.MatchString(ls[i]) || strings.TrimSpace(ls[i]) == "" {
			continue
		}
		j := i + 1
		for j < len(ls) && strings.TrimSpace(ls[j]) == "" {
			j++
		}
		if j >= len(ls) || !reLinhaLetras.MatchString(ls[j]) {
			continue
		}
		nums, letras := strings.Fields(ls[i]), strings.Fields(ls[j])
		if len(nums) != len(letras) {
			continue
		}
		for k := range nums {
			n, _ := strconv.Atoi(nums[k])
			if l := strings.ToUpper(letras[k]); l != "X" && l != "ANULADA" {
				g[n] = letras[k]
			}
		}
		i = j
	}
	return g
}

// ==================== TEXTO LIDO PELO NAVEGADOR (pdf.js) ====================

func getTextoPendentes(w http.ResponseWriter, r *http.Request) {
	l, err := linhas(db.Query(`SELECT 'arquivo' AS tipo, id, caminho FROM arquivos
		WHERE lower(caminho) LIKE '%.pdf' AND COALESCE(texto_fonte,'')<>'pdfjs'
		UNION ALL SELECT 'edital', id, caminho FROM editais WHERE lower(caminho) LIKE '%.pdf' AND COALESCE(texto_fonte,'')<>'pdfjs'
		LIMIT 200`))
	if err != nil {
		falha(w, err, 500)
		return
	}
	responder(w, l)
}

func postTexto(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Texto string `json:"texto"`
		Erro  string `json:"erro"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	texto := limparTexto(b.Texto)
	fonte := "pdfjs"
	switch r.PathValue("tipo") {
	case "arquivo":
		if b.Erro != "" || texto == "" {
			// PDF que nem o pdf.js lê (escaneado): marca para não tentar de novo
			db.Exec(`UPDATE arquivos SET texto_fonte=? WHERE id=?`, fonte, id)
			responder(w, map[string]any{"ok": true})
			return
		}
		var nome, materia, tipo string
		if err := db.QueryRow(`SELECT nome,materia,tipo FROM arquivos WHERE id=?`, id).Scan(&nome, &materia, &tipo); err != nil {
			falha(w, err, 404)
			return
		}
		db.Exec(`DELETE FROM arquivos_fts WHERE rowid=?`, id)
		db.Exec(`INSERT INTO arquivos_fts(rowid,nome,materia,texto) VALUES(?,?,?,?)`, id, nome, materia, texto)
		db.Exec(`UPDATE arquivos SET texto_fonte=? WHERE id=?`, fonte, id)
		nq := 0
		if tipo == "Exercícios" {
			// refaz as questões automáticas que ainda não foram respondidas, agora com o texto bom
			db.Exec(`DELETE FROM questoes WHERE arquivo_id=? AND origem='auto' AND NOT EXISTS (SELECT 1 FROM respostas WHERE questao_id=questoes.id)`, id)
			nq, _ = extrairDoArquivo(id, false)
		}
		responder(w, map[string]any{"ok": true, "questoes": nq})
	case "edital":
		if texto != "" {
			db.Exec(`UPDATE editais SET texto=? WHERE id=?`, texto, id)
			guardarAnaliseLocal(id, texto)
		}
		db.Exec(`UPDATE editais SET texto_fonte=? WHERE id=?`, fonte, id)
		responder(w, map[string]any{"ok": true, "caracteres": len(texto)})
	default:
		falha(w, fmt.Errorf("tipo inválido"), 400)
	}
}

func definirNomeDownload(w http.ResponseWriter, nome string) {
	ascii := strings.Map(func(r rune) rune {
		if r < 32 || r > 126 || r == '"' || r == '\\' {
			return '_'
		}
		return r
	}, nome)
	w.Header().Set("Content-Disposition", `attachment; filename="`+ascii+`"; filename*=UTF-8''`+urlEscape(nome))
}

// tempoAlvoQuestao: tempo ideal por questão, em segundos (padrão 2 minutos).
func tempoAlvoQuestao() int {
	if n := atoi(getConfig("tempo_alvo_questao")); n > 0 {
		return n
	}
	return 120
}

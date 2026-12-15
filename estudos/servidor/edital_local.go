package main

// Análise do edital SEM IA: lê o texto do PDF e monta o mesmo formato que a IA devolve
// (cronograma, vagas, salário, prova objetiva, TAF, etapas, conteúdo programático...).
// Assim o painel visual do edital funciona mesmo sem chave do Gemini ou sem internet,
// e a linha do tempo mostra só os eventos do cronograma (não um monte de datas soltas).

import (
	"encoding/json"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
)

var mesesPT = map[string]int{"janeiro": 1, "fevereiro": 2, "marco": 3, "março": 3, "abril": 4, "maio": 5, "junho": 6, "julho": 7, "agosto": 8, "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12}

var (
	reDataQualquer = regexp.MustCompile(`(?i)\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2,4}))?\b|\b(\d{1,2})(?:º)?\s+de\s+(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?:\s+de\s+(\d{4}))?`)
	reAno          = regexp.MustCompile(`\b(20[2-4]\d)\b`)
	reDinheiro     = regexp.MustCompile(`R\$\s?(\d{1,3}(?:\.\d{3})*,\d{2})`)
	reVagas        = regexp.MustCompile(`(?i)\b(\d{1,3}(?:\.\d{3})+|\d{1,5})\s*(?:\([^)]{2,60}\)\s*)?vagas\b`)
	reQuestoes     = regexp.MustCompile(`(?i)\b(\d{2,3})\s*(?:\([^)]{2,40}\)\s*)?quest[õo]es\b`)
	reDuracao      = regexp.MustCompile(`(?i)dura[cç][aã]o\s+(?:total\s+|m[aá]xima\s+)?(?:de\s+)?(\d{1,2}(?:h\d{2})?)\s*(?:\([^)]{2,30}\)\s*)?(horas?|h\b)?|(\d{1,2})\s*(?:\([^)]{2,30}\)\s*)?horas?\s+de\s+dura[cç][aã]o`)
	reAlternativas = regexp.MustCompile(`(?i)\b(\d)\s*(?:\([a-z]+\)\s*)?(?:op[cç][oõ]es|alternativas)\b`)
	reNumeracao    = regexp.MustCompile(`^[\s\-–—•·*>)(\divxIVX.]{0,8}\s*`)
)

// eventos típicos de cronograma (o primeiro que casar dá nome à categoria)
var eventosEdital = []struct {
	re   *regexp.Regexp
	nome string
}{
	{regexp.MustCompile(`(?i)isen[cç][aã]o`), "Pedido de isenção da taxa"},
	{regexp.MustCompile(`(?i)inscri[cç][oõ]es|per[ií]odo de inscri|inscri[cç][aã]o`), "Inscrições"},
	{regexp.MustCompile(`(?i)pagamento|boleto|recolhimento da taxa`), "Pagamento da taxa"},
	{regexp.MustCompile(`(?i)local(?:is)?\s+de\s+prova|cart[aã]o de (?:confirma|inscri)|ensalamento`), "Local de prova"},
	{regexp.MustCompile(`(?i)prova(?:s)?\s+objetiva|aplica[cç][aã]o d[ao]s? prova|prova escrita`), "Prova objetiva"},
	{regexp.MustCompile(`(?i)discursiva|reda[cç][aã]o`), "Prova discursiva"},
	{regexp.MustCompile(`(?i)gabarito`), "Gabarito"},
	{regexp.MustCompile(`(?i)aptid[aã]o f[ií]sica|\bTAF\b|teste f[ií]sico|capacidade f[ií]sica`), "Teste de aptidão física"},
	{regexp.MustCompile(`(?i)psicol[oó]gic|psicot[eé]cnic`), "Avaliação psicológica"},
	{regexp.MustCompile(`(?i)m[eé]dic|sa[uú]de|toxicol`), "Exame médico"},
	{regexp.MustCompile(`(?i)investiga[cç][aã]o social|vida pregressa`), "Investigação social"},
	{regexp.MustCompile(`(?i)t[ií]tulos`), "Avaliação de títulos"},
	{regexp.MustCompile(`(?i)recurso`), "Recursos"},
	{regexp.MustCompile(`(?i)resultado|classifica[cç][aã]o`), "Resultado"},
	{regexp.MustCompile(`(?i)homologa`), "Homologação"},
	{regexp.MustCompile(`(?i)curso de forma[cç][aã]o|matr[ií]cula|convoca[cç][aã]o|posse|nomea[cç][aã]o`), "Convocação / curso de formação"},
	{regexp.MustCompile(`(?i)publica[cç][aã]o do edital|edital de abertura`), "Publicação do edital"},
}

var bancasConhecidas = []struct {
	re   *regexp.Regexp
	nome string
}{
	{regexp.MustCompile(`(?i)cebraspe|\bcespe\b`), "Cebraspe"},
	{regexp.MustCompile(`(?i)funda[cç][aã]o getulio vargas|\bFGV\b`), "FGV"},
	{regexp.MustCompile(`(?i)vunesp`), "Vunesp"},
	{regexp.MustCompile(`(?i)funda[cç][aã]o carlos chagas|\bFCC\b`), "FCC"},
	{regexp.MustCompile(`(?i)cesgranrio`), "Cesgranrio"},
	{regexp.MustCompile(`(?i)instituto aocp|\bAOCP\b`), "Instituto AOCP"},
	{regexp.MustCompile(`(?i)\bIBFC\b`), "IBFC"},
	{regexp.MustCompile(`(?i)quadrix`), "Quadrix"},
	{regexp.MustCompile(`(?i)idecan`), "Idecan"},
	{regexp.MustCompile(`(?i)consulplan`), "Consulplan"},
	{regexp.MustCompile(`(?i)fundatec`), "Fundatec"},
	{regexp.MustCompile(`(?i)\bIBADE\b`), "Ibade"},
	{regexp.MustCompile(`(?i)fepese`), "Fepese"},
	{regexp.MustCompile(`(?i)fumarc`), "Fumarc"},
	{regexp.MustCompile(`(?i)\bIADES\b`), "Iades"},
	{regexp.MustCompile(`(?i)instituto access|\bACCESS\b`), "Instituto Access"},
	{regexp.MustCompile(`(?i)selecon`), "Selecon"},
	{regexp.MustCompile(`(?i)\bIDIB\b`), "IDIB"},
	{regexp.MustCompile(`(?i)\bFAPEC\b`), "Fapec"},
	{regexp.MustCompile(`(?i)\bUPENET\b|\bIAUPE\b`), "UPENET/IAUPE"},
	{regexp.MustCompile(`(?i)nucepe`), "Nucepe"},
	{regexp.MustCompile(`(?i)\bFAFIPA\b`), "Fafipa"},
	{regexp.MustCompile(`(?i)instituto avalia`), "Instituto Avalia"},
	{regexp.MustCompile(`(?i)\bIGEDUC\b`), "Igeduc"},
	{regexp.MustCompile(`(?i)objetiva concursos`), "Objetiva Concursos"},
	{regexp.MustCompile(`(?i)legalle`), "Legalle"},
	{regexp.MustCompile(`(?i)\bFUNCAB\b`), "Funcab"},
	{regexp.MustCompile(`(?i)\bCETRO\b`), "Cetro"},
	{regexp.MustCompile(`(?i)\bAMEOSC\b`), "Ameosc"},
	{regexp.MustCompile(`(?i)universidade federal|comperve|copeve|coperve|\bCOPESE\b`), "Universidade (banca própria)"},
}

var reOrgao = regexp.MustCompile(`(?i)(pol[ií]cia\s+(?:militar|civil|penal|federal|rodovi[aá]ria\s+federal|cient[ií]fica)(?:\s+d[aoe]\s+[A-ZÁ-Úa-zá-ú ]{3,30})?|corpo\s+de\s+bombeiros\s+militar(?:\s+d[aoe]\s+[A-ZÁ-Úa-zá-ú ]{3,30})?|tribunal\s+[A-ZÁ-Úa-zá-ú ]{4,60}|prefeitura\s+municipal\s+de\s+[A-ZÁ-Úa-zá-ú ]{3,40}|munic[ií]pio\s+de\s+[A-ZÁ-Úa-zá-ú ]{3,40}|secretaria\s+d[aoe]s?\s+[A-ZÁ-Úa-zá-ú ]{3,60}|minist[eé]rio\s+(?:p[uú]blico\s+)?d[aoe]s?\s+[A-ZÁ-Úa-zá-ú ]{3,50}|c[aâ]mara\s+municipal\s+de\s+[A-ZÁ-Úa-zá-ú ]{3,40}|assembleia\s+legislativa[A-ZÁ-Úa-zá-ú ]{0,40}|guarda\s+(?:civil\s+)?municipal[A-ZÁ-Úa-zá-ú ]{0,40}|departamento\s+[A-ZÁ-Úa-zá-ú ]{4,60}|universidade\s+[A-ZÁ-Úa-zá-ú ]{4,60}|instituto\s+federal[A-ZÁ-Úa-zá-ú ]{0,40}|banco\s+(?:do\s+brasil|central|do\s+nordeste)|caixa\s+econ[oô]mica\s+federal|receita\s+federal|ag[eê]ncia\s+[A-ZÁ-Úa-zá-ú ]{4,40})`)

const nomeDisciplina = `(?:L[ií]ngua\s+Portuguesa|Portugu[eê]s|Matem[aá]tica(?:\s+Financeira)?|Racioc[ií]nio\s+L[oó]gico(?:[\s-]+(?:e\s+)?Matem[aá]tico)?|(?:No[cç][oõ]es\s+de\s+)?Inform[aá]tica|(?:No[cç][oõ]es\s+de\s+)?Direito\s+[A-ZÁ-Úa-zá-ú]+(?:\s+(?:e\s+|d[aoe]s?\s+)?[A-ZÁ-Úa-zá-ú]+){0,3}|Direitos\s+Humanos|Legisla[cç][aã]o\s+[A-ZÁ-Úa-zá-ú]+(?:\s+(?:e\s+|d[aoe]s?\s+)?[A-ZÁ-Úa-zá-ú]+){0,4}|Conhecimentos\s+(?:Gerais|Espec[ií]ficos|B[aá]sicos|Regionais|Pedag[oó]gicos|Banc[aá]rios)(?:\s+(?:e\s+|d[aoe]s?\s+)?[A-ZÁ-Úa-zá-ú]+){0,3}|Atualidades|Realidade\s+[A-ZÁ-Úa-zá-ú]+(?:\s+[A-ZÁ-Úa-zá-ú]+){0,3}|Hist[oó]ria(?:\s+(?:d[aoe]\s+)?[A-ZÁ-Úa-zá-ú]+){0,3}|Geografia(?:\s+(?:d[aoe]\s+)?[A-ZÁ-Úa-zá-ú]+){0,3}|Criminologia|Medicina\s+Legal|Contabilidade(?:\s+[A-ZÁ-Úa-zá-ú]+){0,2}|Administra[cç][aã]o(?:\s+[A-ZÁ-Úa-zá-ú]+){1,3}|L[ií]ngua\s+Inglesa|Ingl[eê]s|Espanhol|Estat[ií]stica|[EÉ]tica(?:\s+(?:e\s+|no\s+|na\s+)?[A-ZÁ-Úa-zá-ú]+){0,3}|F[ií]sica|Qu[ií]mica|Biologia|Arquivologia|Reda[cç][aã]o\s+Oficial|Economia|Finan[cç]as\s+P[uú]blicas|Auditoria|Seguran[cç]a\s+P[uú]blica|Primeiros\s+Socorros)`

var (
	reLinhaDisc  = regexp.MustCompile(`(?i)^(?:[\s\-–—•·*\d.)]{0,6})(` + nomeDisciplina + `)\s*[:\-–—|]?\s+(\d{1,3})\b(?:\s*[|]?\s*(\d{1,2}(?:[,.]\d{1,2})?))?(?:\s*[|]?\s*(\d{1,3}(?:[,.]\d{1,2})?))?`)
	reCabDisc    = regexp.MustCompile(`(?i)^(?:[\s\-–—•·*\d.)]{0,6})(` + nomeDisciplina + `)\s*(?::|\.|–|-)?\s*(.*)$`)
	reTopico     = regexp.MustCompile(`(?:^|\s|;)\d{1,2}(?:\.\d{1,2}){0,3}\.?\s+|;\s*|\.\s+(?:[–-]\s*)?`)
	reAtencao    = regexp.MustCompile(`(?i)ser[aá]\s+eliminad|n[aã]o\s+ser[aá]\s+permitid|vedad[oa]|proibid[oa]|[eé]\s+obrigat[oó]ri|sob\s+pena|n[aã]o\s+haver[aá]\s+segunda\s+chamada|port[õo]es|documento\s+(?:original\s+)?de\s+identidade|caneta\s+esferogr[aá]fica|atestado\s+m[eé]dico`)
	reTAF        = regexp.MustCompile(`(?i)aptid[aã]o\s+f[ií]sica|\bTAF\b|teste\s+f[ií]sico|capacidade\s+f[ií]sica|exame\s+f[ií]sico`)
	reMasc       = regexp.MustCompile(`(?i)(?:masculino|homens?|\(M\))\s*[:\-–]?\s*([^;\n]{1,45}?\d[^;\n]{0,25}?)(?:[;\n]|feminino|mulheres|$)`)
	reFem        = regexp.MustCompile(`(?i)(?:feminino|mulheres?|\(F\))\s*[:\-–]?\s*([^;\n]{1,45}?\d[^;\n]{0,25}?)(?:[;\n.]|masculino|homens|$)`)
	reCargoDe    = regexp.MustCompile(`(?i)\bcargos?\s+(?:de|p[uú]blicos?\s+de)\s+([A-ZÁ-Úa-zá-ú][A-ZÁ-Úa-zá-ú ]{2,45}?)(?:\s*[,.;:(\n–-]|\s+(?:d[aoe]s?|para|no|na|ser[aá]|que|com|e|é|ter[aá]|em)(?:\s|$)|$)`)
	reEspacos    = regexp.MustCompile(`[ \t\x{00a0}]+`)
	reSoNumeros  = regexp.MustCompile(`^[\d\s/.,:hH–\-a]*$`)
	reLimpaLinha = regexp.MustCompile(`(?i)\b(?:at[eé]|das|dos|de|a|às|as|em|no|na|dia|data|prov[aá]vel|previst[ao])\s*$`)
)

var tafProvas = []struct {
	re   *regexp.Regexp
	nome string
}{
	{regexp.MustCompile(`(?i)corrida(?:\s+de\s+\d+\s*(?:minutos|metros|m\b))?|teste\s+de\s+cooper`), "Corrida"},
	{regexp.MustCompile(`(?i)barra\s+fixa|flexão\s+na\s+barra|suspens[aã]o\s+na\s+barra`), "Barra fixa"},
	{regexp.MustCompile(`(?i)flex[aã]o\s+(?:de\s+)?(?:bra[cç]os|abdominal)?|apoio\s+de\s+frente`), "Flexão de braços"},
	{regexp.MustCompile(`(?i)abdominal|remador`), "Abdominal"},
	{regexp.MustCompile(`(?i)nata[cç][aã]o|nado\s+livre`), "Natação"},
	{regexp.MustCompile(`(?i)salto\s+(?:em\s+)?(?:distância|horizontal|vertical)|impuls[aã]o\s+horizontal`), "Salto"},
	{regexp.MustCompile(`(?i)shuttle\s*run|corrida\s+de\s+vai\s*e\s*vem|meio\s+sugado`), "Shuttle run"},
}

var etapasConhecidas = []struct {
	re   *regexp.Regexp
	nome string
}{
	{regexp.MustCompile(`(?i)prova(?:s)?\s+objetiva`), "Prova objetiva"},
	{regexp.MustCompile(`(?i)prova\s+discursiva|reda[cç][aã]o\b`), "Prova discursiva / redação"},
	{regexp.MustCompile(`(?i)aptid[aã]o\s+f[ií]sica|\bTAF\b|capacidade\s+f[ií]sica`), "Teste de aptidão física"},
	{regexp.MustCompile(`(?i)avalia[cç][aã]o\s+psicol[oó]gica|exame\s+psicot[eé]cnico`), "Avaliação psicológica"},
	{regexp.MustCompile(`(?i)exame(?:s)?\s+m[eé]dico|inspe[cç][aã]o\s+de\s+sa[uú]de|avalia[cç][aã]o\s+m[eé]dica|exame\s+de\s+sa[uú]de`), "Exame médico"},
	{regexp.MustCompile(`(?i)exame\s+toxicol[oó]gico`), "Exame toxicológico"},
	{regexp.MustCompile(`(?i)investiga[cç][aã]o\s+social|vida\s+pregressa`), "Investigação social"},
	{regexp.MustCompile(`(?i)prova\s+oral`), "Prova oral"},
	{regexp.MustCompile(`(?i)avalia[cç][aã]o\s+de\s+t[ií]tulos|prova\s+de\s+t[ií]tulos`), "Avaliação de títulos"},
	{regexp.MustCompile(`(?i)curso\s+de\s+forma[cç][aã]o`), "Curso de formação"},
}

func limparEspacos(s string) string { return strings.TrimSpace(reEspacos.ReplaceAllString(s, " ")) }

func tituloPT(s string) string {
	pequenas := map[string]bool{"de": true, "da": true, "do": true, "das": true, "dos": true, "e": true, "em": true, "a": true, "o": true}
	ps := strings.Fields(strings.ToLower(s))
	for i, p := range ps {
		if i > 0 && pequenas[p] {
			continue
		}
		r := []rune(p)
		r[0] = unicode.ToUpper(r[0])
		ps[i] = string(r)
	}
	return strings.Join(ps, " ")
}

// datasDaLinha devolve as datas (AAAA-MM-DD) de uma linha; anoBase completa "15/03".
func datasDaLinha(l string, anoBase int) []string {
	var out []string
	for _, m := range reDataQualquer.FindAllStringSubmatch(l, -1) {
		var d, mes, ano int
		if m[1] != "" {
			d, _ = strconv.Atoi(m[1])
			mes, _ = strconv.Atoi(m[2])
			ano, _ = strconv.Atoi(m[3])
		} else {
			d, _ = strconv.Atoi(m[4])
			mes = mesesPT[strings.ToLower(strings.ReplaceAll(m[5], "ç", "c"))]
			if mes == 0 {
				mes = mesesPT[strings.ToLower(m[5])]
			}
			ano, _ = strconv.Atoi(m[6])
		}
		if ano > 0 && ano < 100 {
			ano += 2000
		}
		if ano == 0 {
			ano = anoBase
		}
		if d < 1 || d > 31 || mes < 1 || mes > 12 || ano < 2015 || ano > 2045 {
			continue
		}
		t := time.Date(ano, time.Month(mes), d, 12, 0, 0, 0, time.Local)
		if t.Day() != d {
			continue
		}
		out = append(out, t.Format("2006-01-02"))
	}
	return out
}

func anoMaisComum(texto string) int {
	cont := map[string]int{}
	for _, m := range reAno.FindAllString(texto, -1) {
		cont[m]++
	}
	melhor, n := time.Now().Year(), 0
	for a, c := range cont {
		if c > n {
			v, _ := strconv.Atoi(a)
			melhor, n = v, c
		}
	}
	return melhor
}

func linhasDoTexto(texto string) []string {
	var out []string
	for _, l := range strings.Split(strings.ReplaceAll(texto, "\r", ""), "\n") {
		if l = limparEspacos(l); l != "" {
			out = append(out, l)
		}
	}
	return out
}

func dinheiroParaFloat(s string) float64 {
	v, _ := strconv.ParseFloat(strings.ReplaceAll(strings.ReplaceAll(s, ".", ""), ",", "."), 64)
	return v
}

func numeroTexto(s string) int {
	v, _ := strconv.Atoi(strings.ReplaceAll(s, ".", ""))
	return v
}

// cronogramaLocal pega os eventos com data. Prefere o quadro "CRONOGRAMA"; fora dele só aceita
// linhas com palavras de evento (inscrição, prova, gabarito...), para não encher de datas soltas.
func cronogramaLocal(linhas []string, ano int) []map[string]any {
	ini := -1
	for i, l := range linhas {
		if regexp.MustCompile(`(?i)^(?:anexo\s+[ivxlc\d]+\s*[-–—:]?\s*)?cronograma`).MatchString(l) {
			ini = i // o último quadro "cronograma" costuma ser o anexo completo
		}
	}
	type ev struct{ evento, data, texto, obs string }
	var evs []ev
	vistos := map[string]bool{}
	ler := func(de, ate int, exigirPalavra bool) {
		for i := de; i < ate && i < len(linhas); i++ {
			l := linhas[i]
			ds := datasDaLinha(l, ano)
			if len(ds) == 0 || len(l) > 260 {
				continue
			}
			rot := reDataQualquer.ReplaceAllString(l, " ")
			rot = regexp.MustCompile(`(?i)\b\d{1,2}h\d{0,2}(?:min)?\b|\(\s*\)|\b(?:segunda|ter[cç]a|quarta|quinta|sexta)(?:-feira)?\b|\bs[aá]bado\b|\bdomingo\b`).ReplaceAllString(rot, " ")
			rot = limparEspacos(reNumeracao.ReplaceAllString(rot, ""))
			for k := 0; k < 3 && reLimpaLinha.MatchString(rot); k++ {
				rot = strings.TrimSpace(reLimpaLinha.ReplaceAllString(rot, ""))
			}
			rot = strings.Trim(rot, " :–-|,;")
			if (len([]rune(rot)) < 5 || reSoNumeros.MatchString(rot)) && i > 0 {
				rot = strings.Trim(limparEspacos(reNumeracao.ReplaceAllString(linhas[i-1], "")), " :–-|") // quadro: nome na linha de cima
			}
			cat := ""
			for _, e := range eventosEdital {
				if e.re.MatchString(rot) {
					cat = e.nome
					break
				}
			}
			if exigirPalavra && cat == "" || len([]rune(rot)) < 4 || len(datasDaLinha(rot, ano)) > 0 {
				continue
			}
			if len([]rune(rot)) > 90 {
				if cat == "" {
					continue
				}
				rot = cat
			}
			rot = strings.ToUpper(string([]rune(rot)[:1])) + string([]rune(rot)[1:])
			chave := strings.ToLower(rot) + ds[0]
			if vistos[chave] {
				continue
			}
			vistos[chave] = true
			txt := ""
			obs := ""
			if len(ds) > 1 && ds[1] != ds[0] {
				txt = dataBR(ds[0]) + " a " + dataBR(ds[1])
				obs = "até " + dataBR(ds[1])
			}
			evs = append(evs, ev{rot, ds[0], txt, obs})
			// período (inscrições, isenção, pagamento): o último dia também vira um evento
			if len(ds) > 1 && ds[1] != ds[0] && regexp.MustCompile(`(?i)inscri|isen|pagamento|boleto|recurso|envio`).MatchString(rot) {
				evs = append(evs, ev{"Último dia: " + rot, ds[1], "", ""})
			}
		}
	}
	if ini >= 0 {
		ler(ini+1, ini+220, false)
	}
	if len(evs) < 3 {
		ler(0, len(linhas), true)
	}
	sort.SliceStable(evs, func(i, j int) bool { return evs[i].data < evs[j].data })
	if len(evs) > 40 {
		evs = evs[:40]
	}
	out := make([]map[string]any, 0, len(evs))
	for _, e := range evs {
		out = append(out, map[string]any{"evento": e.evento, "data": e.data, "data_texto": e.texto, "observacao": e.obs})
	}
	return out
}

func dataBR(iso string) string {
	if t, err := time.Parse("2006-01-02", iso); err == nil {
		return t.Format("02/01/2006")
	}
	return iso
}

func analiseLocal(texto string) map[string]any {
	linhas := linhasDoTexto(texto)
	plano := limparEspacos(strings.ReplaceAll(texto, "\n", " "))
	ano := anoMaisComum(plano)
	a := map[string]any{"automatica": true}

	// banca: a mais citada
	melhor, nMelhor := "", 0
	for _, b := range bancasConhecidas {
		if n := len(b.re.FindAllStringIndex(plano, -1)); n > nMelhor {
			melhor, nMelhor = b.nome, n
		}
	}
	a["banca"] = melhor

	// órgão: o primeiro citado no começo do edital
	orgao := ""
	for _, l := range linhas[:min(len(linhas), 60)] {
		if m := reOrgao.FindString(l); m != "" {
			orgao = tituloPT(strings.TrimSpace(m))
			break
		}
	}
	a["orgao"] = orgao

	// cargos
	var cargos []string
	vistoCargo := map[string]bool{}
	var achados [][]string
	for _, l := range linhas {
		achados = append(achados, reCargoDe.FindAllStringSubmatch(l, 5)...)
	}
	for _, m := range achados {
		c := tituloPT(strings.TrimSpace(m[1]))
		if len(c) < 4 || vistoCargo[strings.ToLower(c)] || regexp.MustCompile(`(?i)provimento|n[ií]vel|acordo|cada|que|este|todos|nomea`).MatchString(c) {
			continue
		}
		vistoCargo[strings.ToLower(c)] = true
		cargos = append(cargos, c)
		if len(cargos) >= 6 {
			break
		}
	}

	// vagas: o número de vagas mais citado (o total costuma se repetir); empate fica com o maior
	contVagas := map[int]int{}
	for _, m := range reVagas.FindAllStringSubmatch(plano, -1) {
		if v := numeroTexto(m[1]); v > 0 && v < 100000 {
			contVagas[v]++
		}
	}
	vagas := 0
	for v, n := range contVagas {
		if n > contVagas[vagas] || (n == contVagas[vagas] && v > vagas) {
			vagas = v
		}
	}

	// salário e taxa pelo contexto do valor
	salario, taxa := 0.0, ""
	for _, m := range reDinheiro.FindAllStringSubmatchIndex(plano, -1) {
		ctx := strings.ToLower(plano[max(0, m[0]-220):m[0]])
		v := dinheiroParaFloat(plano[m[2]:m[3]])
		if regexp.MustCompile(`taxa|valor da inscri|inscri[cç][aã]o ser[aá]`).MatchString(ctx[max(0, len(ctx)-120):]) && taxa == "" && v < 1000 {
			taxa = "R$ " + plano[m[2]:m[3]]
		} else if regexp.MustCompile(`remunera|vencimento|subs[ií]dio|sal[aá]rio|soldo|bolsa`).MatchString(ctx) && v > salario && v < 100000 {
			salario = v
		}
	}
	salTxt := ""
	if salario > 0 {
		salTxt = "R$ " + formatarReais(salario)
	}
	var lc []map[string]any
	if len(cargos) == 0 {
		cargos = []string{"Cargo"}
	}
	for i, c := range cargos {
		x := map[string]any{"nome": c, "salario": salTxt}
		if i == 0 && vagas > 0 {
			x["vagas"] = strconv.Itoa(vagas)
		}
		if i == 0 {
			if m := regexp.MustCompile(`(?i)(\d{1,2}\s*%)[^.%]{0,80}?(?:pessoas?\s+com\s+defici[eê]ncia|\bPcD\b)`).FindStringSubmatch(plano); m != nil {
				x["vagas_pcd"] = strings.ReplaceAll(m[1], " ", "")
			}
			if m := regexp.MustCompile(`(?i)(\d{1,2}\s*%)[^.%]{0,80}?(?:negr[oa]s|pretos?\s+e\s+pardos)`).FindStringSubmatch(plano); m != nil {
				x["vagas_negros"] = strings.ReplaceAll(m[1], " ", "")
			}
			if regexp.MustCompile(`(?i)cadastro\s+(?:de\s+)?reserva`).MatchString(plano) {
				x["cadastro_reserva"] = "sim"
			}
		}
		lc = append(lc, x)
	}
	a["cargos"] = lc
	a["taxa_inscricao"] = taxa

	// concurso
	nome := orgao
	if nome == "" {
		nome = "Concurso público"
	}
	if cargos[0] != "Cargo" {
		nome += " — " + cargos[0]
	}
	a["concurso"] = strings.TrimSpace(nome + " " + strconv.Itoa(ano))

	// prova objetiva
	po := map[string]any{}
	totQ := 0
	for _, m := range reQuestoes.FindAllStringSubmatch(plano, -1) {
		if v, _ := strconv.Atoi(m[1]); v > totQ && v <= 200 {
			totQ = v
		}
	}
	var discs []map[string]any
	vistoDisc := map[string]bool{}
	soma := 0
	for _, l := range linhas {
		m := reLinhaDisc.FindStringSubmatch(l)
		if m == nil || len(l) > 140 {
			continue
		}
		n, _ := strconv.Atoi(m[2])
		chave := strings.ToLower(limparEspacos(m[1]))
		if n < 1 || n > 120 || vistoDisc[chave] {
			continue
		}
		vistoDisc[chave] = true
		d := map[string]any{"nome": tituloPT(limparEspacos(m[1])), "questoes": strconv.Itoa(n), "peso": m[3], "pontos": m[4]}
		discs = append(discs, d)
		soma += n
	}
	if totQ > 0 && soma > totQ*2 { // pegou números que não eram de questões
		discs = nil
	}
	if totQ == 0 {
		totQ = soma
	}
	if totQ > 0 {
		po["questoes_total"] = strconv.Itoa(totQ)
	}
	if regexp.MustCompile(`(?i)certo\s+ou\s+errado|\bC\s+ou\s+E\b|julgue\s+os\s+itens`).MatchString(plano) {
		po["tipo"] = "certo/errado"
		po["penalidade"] = map[bool]string{true: "uma errada anula uma certa", false: ""}[regexp.MustCompile(`(?i)anula|desconta|item\s+marcado\s+em\s+desacordo`).MatchString(plano)]
	} else {
		po["tipo"] = "múltipla escolha"
		if m := reAlternativas.FindStringSubmatch(plano); m != nil {
			po["alternativas"] = m[1]
		}
	}
	if m := reDuracao.FindStringSubmatch(plano); m != nil {
		if m[1] != "" {
			po["duracao"] = strings.TrimSuffix(m[1], "h") + "h"
			if strings.Contains(m[1], "h") {
				po["duracao"] = m[1]
			}
		} else {
			po["duracao"] = m[3] + "h"
		}
	}
	po["disciplinas"] = discs
	a["prova_objetiva"] = po

	// TAF
	taf := map[string]any{"existe": false}
	if reTAF.MatchString(plano) {
		taf["existe"] = true
		var provas []map[string]any
		for _, p := range tafProvas {
			loc := p.re.FindAllStringIndex(plano, -1)
			var melhor map[string]any
			for _, l := range loc {
				janela := plano[l[0]:min(len(plano), l[1]+320)]
				x := map[string]any{"nome": p.nome}
				if m := reMasc.FindStringSubmatch(janela); m != nil {
					x["masculino"] = limparEspacos(m[1])
				}
				if m := reFem.FindStringSubmatch(janela); m != nil {
					x["feminino"] = limparEspacos(m[1])
				}
				if x["masculino"] != nil || x["feminino"] != nil {
					melhor = x
					break
				}
				if melhor == nil {
					melhor = x
				}
			}
			if melhor != nil {
				provas = append(provas, melhor)
			}
		}
		taf["provas"] = provas
	}
	a["taf"] = taf

	// etapas, com caráter (eliminatório/classificatório) pelo que vem perto
	var etapas []map[string]any
	for _, e := range etapasConhecidas {
		loc := e.re.FindStringIndex(plano)
		if loc == nil {
			continue
		}
		car := ""
		for _, l := range e.re.FindAllStringIndex(plano, 8) {
			j := strings.ToLower(plano[l[0]:min(len(plano), l[1]+160)])
			el, cl := strings.Contains(j, "eliminat"), strings.Contains(j, "classificat")
			if el && cl {
				car = "eliminatório e classificatório"
				break
			} else if el {
				car = "eliminatório"
			} else if cl && car == "" {
				car = "classificatório"
			}
		}
		etapas = append(etapas, map[string]any{"nome": e.nome, "carater": car})
	}
	a["etapas"] = etapas
	pd := map[string]any{"existe": false}
	if regexp.MustCompile(`(?i)prova\s+discursiva|reda[cç][aã]o\b`).MatchString(plano) {
		pd["existe"] = true
		pd["descricao"] = "O edital prevê prova discursiva/redação. Confira os critérios no PDF."
	}
	a["prova_discursiva"] = pd

	// cronograma
	crono := cronogramaLocal(linhas, ano)
	for _, c := range crono {
		if c["evento"] == "Teste de aptidão física" || reTAF.MatchString(c["evento"].(string)) {
			taf["data_texto"] = dataBR(c["data"].(string))
			break
		}
	}
	a["cronograma"] = crono

	// conteúdo programático
	a["conteudo_programatico"] = conteudoLocal(linhas)

	// pontos de atenção: frases curtas com proibições, eliminações, obrigações
	var atencao []string
	vistoAt := map[string]bool{}
	for _, f := range regexp.MustCompile(`[.;]\s+|\n`).Split(texto, -1) {
		f = limparEspacos(f)
		f = strings.TrimSpace(reNumeracao.ReplaceAllString(f, ""))
		if len(f) < 30 || len(f) > 230 || !reAtencao.MatchString(f) {
			continue
		}
		k := strings.ToLower(f[:min(40, len(f))])
		if vistoAt[k] {
			continue
		}
		vistoAt[k] = true
		atencao = append(atencao, f)
		if len(atencao) >= 8 {
			break
		}
	}
	a["pontos_de_atencao"] = atencao

	// desempate
	if i := regexp.MustCompile(`(?i)crit[eé]rios?\s+de\s+desempate|em\s+caso\s+de\s+empate`).FindStringIndex(plano); i != nil {
		trecho := plano[i[1]:min(len(plano), i[1]+900)]
		var crit []string
		if j := regexp.MustCompile(`(?i)\banexo\b`).FindStringIndex(trecho); j != nil {
			trecho = trecho[:j[0]]
		}
		sep := regexp.MustCompile(`\s[a-h]\)\s`)
		if !sep.MatchString(" " + trecho) {
			sep = regexp.MustCompile(`\s(?:[IVX]{1,4}|\d{1,2})\s*[-–.)]\s`)
		}
		for _, p := range sep.Split(" "+trecho, 8)[1:] {
			p = strings.TrimSpace(p)
			if j := strings.IndexAny(p, ";"); j > 0 {
				p = p[:j]
			}
			if j := strings.Index(p, ". "); j > 0 {
				p = p[:j]
			}
			if len(p) > 8 && len(p) < 200 {
				crit = append(crit, strings.TrimRight(p, ". "))
			}
		}
		a["criterios_desempate"] = crit
	}

	// resumo de uma frase
	var partes []string
	if vagas > 0 {
		partes = append(partes, strconv.Itoa(vagas)+" vagas")
	}
	if salTxt != "" {
		partes = append(partes, "salário de até "+salTxt)
	}
	if totQ > 0 {
		partes = append(partes, strconv.Itoa(totQ)+" questões na prova objetiva")
	}
	res := a["concurso"].(string)
	if melhor != "" {
		res += " (banca " + melhor + ")"
	}
	if len(partes) > 0 {
		res += ": " + strings.Join(partes, ", ") + "."
	}
	if len(etapas) > 0 {
		var ns []string
		for _, e := range etapas {
			ns = append(ns, strings.ToLower(e["nome"].(string)))
		}
		res += " Etapas: " + strings.Join(ns, ", ") + "."
	}
	a["resumo"] = res + " (Leitura automática, sem IA: confira os detalhes no PDF.)"
	return a
}

func formatarReais(v float64) string {
	s := strconv.FormatFloat(v, 'f', 2, 64)
	inteiro, dec := s[:len(s)-3], s[len(s)-2:]
	var b strings.Builder
	for i, c := range inteiro {
		if i > 0 && (len(inteiro)-i)%3 == 0 {
			b.WriteByte('.')
		}
		b.WriteRune(c)
	}
	return b.String() + "," + dec
}

func conteudoLocal(linhas []string) []map[string]any {
	ini := -1
	for i, l := range linhas {
		if regexp.MustCompile(`(?i)conte[uú]dos?\s+program[aá]tico|objetos?\s+de\s+avalia[cç][aã]o|conhecimentos\s+exigidos`).MatchString(l) {
			ini = i
		}
	}
	if ini < 0 {
		return nil
	}
	var out []map[string]any
	var atual map[string]any
	var buf strings.Builder
	fechar := func() {
		if atual == nil {
			return
		}
		var tops []string
		for _, t := range reTopico.Split(buf.String(), -1) {
			t = strings.Trim(limparEspacos(t), " .;:-–")
			if len([]rune(t)) >= 3 && len([]rune(t)) <= 220 && !reSoNumeros.MatchString(t) {
				tops = append(tops, t)
			}
			if len(tops) >= 80 {
				break
			}
		}
		if len(tops) > 0 {
			atual["topicos"] = tops
			out = append(out, atual)
		}
		atual = nil
		buf.Reset()
	}
	for _, l := range linhas[ini+1:] {
		if m := reCabDisc.FindStringSubmatch(l); m != nil && (len(l) < 90 || strings.Contains(l[:min(len(l), 60)], ":")) {
			nome := tituloPT(limparEspacos(m[1]))
			fechar()
			atual = map[string]any{"disciplina": nome}
			buf.WriteString(" " + m[2])
			continue
		}
		if atual != nil {
			buf.WriteString(" " + l)
		}
		if len(out) >= 25 {
			break
		}
	}
	fechar()
	return out
}

// guardarAnaliseLocal calcula e guarda a leitura automática do edital (chamada quando o texto chega)
func guardarAnaliseLocal(id any, texto string) {
	if len(strings.TrimSpace(texto)) < 200 {
		return
	}
	if j, err := json.Marshal(analiseLocal(texto)); err == nil {
		db.Exec(`UPDATE editais SET analise_local=? WHERE id=?`, string(j), id)
	}
}

// refazAnalisesLocais: editais antigos (de antes desta versão) ganham a leitura automática
func refazAnalisesLocais() {
	l, _ := linhas(db.Query(`SELECT id, texto FROM editais WHERE analise_local IS NULL AND COALESCE(texto,'')<>''`))
	for _, x := range l {
		if t, ok := x["texto"].(string); ok {
			guardarAnaliseLocal(x["id"], t)
		}
	}
}

package main

import (
	"regexp"
	"strings"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

var (
	reNaoAlnum = regexp.MustCompile(`[^a-z0-9]+`)
	reZeros    = regexp.MustCompile(`\b0+(\d)`)
)

// normTitulo: "Povoamento de Santa Catarina | Parte 01" == "povoamento de santa catarina parte 1"
func normTitulo(s string) string {
	t := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	r, _, err := transform.String(t, strings.ToLower(s))
	if err != nil {
		r = strings.ToLower(s)
	}
	r = reNaoAlnum.ReplaceAllString(r, " ")
	r = reZeros.ReplaceAllString(r, "$1")
	return strings.TrimSpace(r)
}

// semelhanca entre o título da página da aula e o título do cronograma (0 a 1)
func semelhanca(pagina, crono string) float64 {
	p, c := normTitulo(pagina), normTitulo(crono)
	if p == "" || c == "" {
		return 0
	}
	if p == c {
		return 1
	}
	// cronograma costuma ser "Matéria | Assunto" e a página mostra só o assunto (ou o contrário)
	if partes := strings.Split(crono, "|"); len(partes) > 1 {
		resto := normTitulo(strings.Join(partes[1:], " "))
		if resto != "" && resto == p {
			return 0.98
		}
	}
	if len(p) >= 12 && strings.Contains(c, p) || len(c) >= 12 && strings.Contains(p, c) {
		return 0.9
	}
	tp, tc := strings.Fields(p), strings.Fields(c)
	conj := map[string]bool{}
	for _, w := range tc {
		conj[w] = true
	}
	iguais := 0
	for _, w := range tp {
		if conj[w] {
			iguais++
		}
	}
	menor := len(tp)
	if len(tc) < menor {
		menor = len(tc)
	}
	if menor == 0 {
		return 0
	}
	// todas as palavras do menor estão no maior, e números (parte 1/parte 2) precisam bater
	f := float64(iguais) / float64(menor)
	if numerosDiferentes(tp, tc) {
		f *= 0.5
	}
	return f * 0.85
}

func numerosDiferentes(a, b []string) bool {
	nums := func(l []string) string {
		var x []string
		for _, w := range l {
			if w != "" && w[0] >= '0' && w[0] <= '9' {
				x = append(x, w)
			}
		}
		return strings.Join(x, ",")
	}
	na, nb := nums(a), nums(b)
	return na != "" && nb != "" && na != nb
}

// aulaPorTitulo: no Prodez o cronograma não tem o link da aula, então liga pelo título (com tolerância:
// acentos, "Parte 01"/"Parte 1", "Matéria | Assunto", pontuação). Prefere o curso aberto e aulas ainda não estudadas.
func aulaPorTitulo(titulo, cursoURL string) (id int64, materia, tit string, semana int) {
	t := strings.TrimSpace(titulo)
	if normTitulo(t) == "" {
		return
	}
	rows, err := db.Query(`SELECT a.id,COALESCE(a.materia,''),COALESCE(a.titulo,''),COALESCE(a.semana,0),COALESCE(c.url,''),a.estudada_em IS NULL
		FROM aulas a JOIN cursos c ON c.id=a.curso_id`)
	if err != nil {
		return
	}
	defer rows.Close()
	melhor := 0.0
	for rows.Next() {
		var i int64
		var m, ti, cu string
		var s int
		var pendente bool
		if rows.Scan(&i, &m, &ti, &s, &cu, &pendente) != nil {
			continue
		}
		n := semelhanca(t, ti)
		if n < 0.8 {
			continue
		}
		if cursoURL != "" && cu == cursoURL {
			n += 0.05
		}
		if pendente {
			n += 0.01
		}
		if n > melhor || (n == melhor && s < semana) {
			melhor, id, materia, tit, semana = n, i, m, ti, s
		}
	}
	return
}

// acharAula junta tudo o que a extensão sabe: id da aula (já reconhecida), endereço da página e título.
func acharAula(id int64, url, titulo, cursoURL string) (aulaID int64, materia, tit string, semana int) {
	if id > 0 && db.QueryRow(`SELECT id,COALESCE(materia,''),COALESCE(titulo,''),COALESCE(semana,0) FROM aulas WHERE id=?`, id).Scan(&aulaID, &materia, &tit, &semana) == nil {
		return
	}
	if aulaID, materia, tit, semana = aulaPorURL(url); aulaID != 0 {
		return
	}
	return aulaPorTitulo(titulo, cursoURL)
}

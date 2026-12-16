package main

import "testing"

func TestSemelhanca(t *testing.T) {
	casos := []struct {
		p, c string
		liga bool
	}{
		{"Povoamento de Santa Catarina | Parte 01", "Conhecimentos Gerais e Atualidades | Povoamento de Santa Catarina | Parte 01", true},
		{"Povoamento de Santa Catarina - Parte 1", "Conhecimentos Gerais e Atualidades | Povoamento de Santa Catarina | Parte 01", true},
		{"Crase", "Língua Portuguesa | Crase", true},
		{"Lei Penal no Tempo e Espaço", "Conhecimentos Específicos | Lei Penal no Tempo e Espaco", true},
		{"Povoamento de Santa Catarina | Parte 02", "Conhecimentos Gerais | Povoamento de Santa Catarina | Parte 01", false},
		{"Excel", "Informática | Windows 10", false},
	}
	for _, x := range casos {
		if got := semelhanca(x.p, x.c) >= 0.8; got != x.liga {
			t.Errorf("%q x %q = %.2f", x.p, x.c, semelhanca(x.p, x.c))
		}
	}
}

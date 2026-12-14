package main

import (
	"os"
	"testing"
)

func TestExtrairQuestoesME(t *testing.T) {
	txt := `LISTA DE EXERCÍCIOS - DIREITO PENAL
1. (FGV - 2023) Sobre a lei penal no tempo, assinale a alternativa correta.
a) A lei posterior que beneficia o réu não retroage.
b) A lei excepcional perde a ultratividade.
c) A lei posterior mais benéfica retroage, mesmo após o trânsito em julgado.
d) Abolitio criminis não extingue a punibilidade.
e) Nenhuma das anteriores.
2. (VUNESP) Considera-se praticado o crime no momento:
(A) do resultado.
(B) da ação ou omissão, ainda que outro seja o momento do resultado.
(C) da consumação.
(D) do exaurimento.
GABARITO
1-C 2-B`
	qs := extrairQuestoes(txt)
	if len(qs) != 2 {
		t.Fatalf("esperava 2, veio %d: %+v", len(qs), qs)
	}
	if qs[0].Tipo != "ME" || len(qs[0].Alternativas) != 5 || qs[0].Gabarito != "C" {
		t.Fatalf("q1 errada: %+v", qs[0])
	}
	if len(qs[1].Alternativas) != 4 || qs[1].Gabarito != "B" {
		t.Fatalf("q2 errada: %+v", qs[1])
	}
}

func TestExtrairQuestoesCE(t *testing.T) {
	txt := `Questão 01 (CESPE/2022) Julgue o item: a lei penal brasileira aplica-se ao crime cometido no território nacional.
Gabarito: Certo
Comentário: princípio da territorialidade, art. 5º do CP.
Questão 02 (CESPE) O tempo do crime adota a teoria do resultado.
Gabarito: Errado
Comentário: adota-se a teoria da atividade (art. 4º).`
	qs := extrairQuestoes(txt)
	if len(qs) != 2 || qs[0].Tipo != "CE" || qs[0].Gabarito != "Certo" || qs[1].Gabarito != "Errado" || qs[1].Comentario == "" {
		t.Fatalf("CE errado: %+v", qs)
	}
}

func TestListaRealProdez(t *testing.T) {
	b, err := os.ReadFile("/tmp/claude-0/s/676808001337/scratchpad/teste/76b8372e-Exerc_cios.pdf.txt")
	if err != nil {
		t.Skip("sem arquivo de exemplo")
	}
	qs := extrairQuestoes(string(b))
	esperado := []string{"C", "B", "D", "A", "C"}
	if len(qs) != 5 {
		t.Fatalf("esperava 5 questões, veio %d", len(qs))
	}
	for i, q := range qs {
		if q.Gabarito != esperado[i] || q.Tipo != "ME" || len(q.Alternativas) < 4 {
			t.Errorf("q%d: gab=%q tipo=%s alts=%d enun=%.60q", q.Numero, q.Gabarito, q.Tipo, len(q.Alternativas), q.Enunciado)
		}
	}
	t.Logf("q4 alternativas: %+v", qs[3].Alternativas)
}

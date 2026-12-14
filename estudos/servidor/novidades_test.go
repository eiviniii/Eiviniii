package main

import (
	"strings"
	"testing"
)

func TestMateriaParecida(t *testing.T) {
	sim := [][2]string{{"Língua Portuguesa", "Português"}, {"Direito Penal", "Noções de Direito Penal"}, {"Informática", "Noções de informática"}}
	nao := [][2]string{{"Direito Penal", "Direito Constitucional"}, {"Matemática", "Português"}}
	for _, p := range sim {
		if !materiaParecida(p[0], p[1]) {
			t.Errorf("%q deveria parecer %q", p[0], p[1])
		}
	}
	for _, p := range nao {
		if materiaParecida(p[0], p[1]) {
			t.Errorf("%q não deveria parecer %q", p[0], p[1])
		}
	}
}

func TestICS(t *testing.T) {
	s := gerarICS([]eventoAgenda{{Chave: "a", Titulo: "Prova objetiva, PM; turno; " + strings.Repeat("é", 60), Data: "2027-02-21", Grupo: "edital"}}, 2)
	for _, l := range strings.Split(strings.TrimSuffix(s, "\r\n"), "\r\n") {
		if len(l) > 75 {
			t.Fatalf("linha longa demais (%d): %q", len(l), l)
		}
	}
	for _, x := range []string{"DTSTART;VALUE=DATE:20270221", "DTEND;VALUE=DATE:20270222", `Prova objetiva\, PM\; turno`, "TRIGGER:-P2D"} {
		if !strings.Contains(strings.ReplaceAll(s, "\r\n ", ""), x) {
			t.Errorf("faltou %q", x)
		}
	}
	if !strings.Contains(linkGoogle("x", "2027-02-21", ""), "dates=20270221%2F20270222") {
		t.Error("link do Google errado")
	}
}

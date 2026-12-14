package main

import "testing"

func TestOffsetDia(t *testing.T) {
	casos := map[string]int{"Segunda": 0, "Terça-feira": 1, "terca": 1, "Quarta": 2, "QUINTA": 3, "Sexta-feira": 4, "Sábado": 5, "Dia 3": 2, "Seg": 0}
	for d, esperado := range casos {
		if got, ok := offsetDia(d); !ok || got != esperado {
			t.Errorf("%s: %d %v", d, got, ok)
		}
	}
}

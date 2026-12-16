package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// os modelos da mesma matéria vêm primeiro, e as anotações da aula entram no resumo
func TestModelosEAnotacoes(t *testing.T) {
	bancoTeste(t)
	for i, m := range []string{"LEP", "Direito Administrativo", "Português"} {
		rel := filepath.Join("materias", m, "m.pdf")
		os.MkdirAll(filepath.Join(dadosDir, filepath.Dir(rel)), 0o755)
		os.WriteFile(filepath.Join(dadosDir, rel), []byte("%PDF-1.4 modelo "+m), 0o644)
		db.Exec(`INSERT INTO arquivos(id,materia,tipo,nome,caminho,origem) VALUES(?,?,'pdf',?,?,'meu')`, i+1, m, m+".pdf", filepath.ToSlash(rel))
		db.Exec(`INSERT INTO modelos_estilo(nome,caminho,tamanho,arquivo_id) VALUES(?,?,10,?)`, m+".pdf", filepath.ToSlash(rel), i+1)
	}
	mods := anexosModelos("direito administrativo")
	if len(mods) != 3 || !strings.Contains(mods[0].rotulo, "Direito Administrativo") {
		t.Fatalf("ordem dos modelos: %+v", mods)
	}
	db.Exec(`INSERT INTO cursos(id,nome,url) VALUES(1,'C','u')`)
	db.Exec(`INSERT INTO aulas(id,curso_id,semana,dia,ordem,materia,titulo) VALUES(7,1,1,'Segunda',1,'LEP','Execução penal')`)
	db.Exec(`INSERT INTO arquivos(id,aula_id,materia,tipo,nome,caminho) VALUES(9,7,'LEP','pdf','a.pdf','x/a.pdf')`)
	db.Exec(`INSERT INTO anotacoes(aula_id,texto) VALUES(7,'Remição: 1 dia a cada 3 trabalhados')`)
	db.Exec(`INSERT INTO anotacoes(materia,titulo,texto) VALUES('LEP','Mnemônico','PRD = prestação, restrição, direitos')`)
	db.Exec(`INSERT INTO anotacoes(materia,texto) VALUES('Português','nada a ver')`)
	n := anotacoesDoAluno(9, "LEP")
	if !strings.Contains(n, "(desta aula) Remição") || !strings.Contains(n, "Mnemônico: PRD") || strings.Contains(n, "nada a ver") {
		t.Fatalf("anotações: %q", n)
	}
}

func TestTranscricaoSuspeita(t *testing.T) {
	inventada := strings.Repeat("o mandado de segurança coletivo caiu na prova ", 30)
	if !transcricaoSuspeita(inventada, 20) {
		t.Fatal("texto enorme para 20 s deveria ser suspeito")
	}
	if transcricaoSuspeita(inventada, 600) {
		t.Fatal("o mesmo texto em 10 min é normal")
	}
	if !transcricaoSuspeita("Não foi enviado ou anexado nenhum conteúdo em áudio para transcrição.", 600) {
		t.Fatal("resposta de quem não recebeu o áudio")
	}
}

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReligarESugerir(t *testing.T) {
	bancoTeste(t)
	db.Exec(`INSERT INTO cursos(id,nome,url) VALUES(1,'PC','u')`)
	db.Exec(`INSERT INTO aulas(id,curso_id,semana,dia,ordem,materia,titulo) VALUES
		(1,1,5,'Segunda',1,'Direito Administrativo','Direito Administrativo | Organização Administrativa - Parte 01'),
		(2,1,5,'Segunda',2,'Direito Administrativo','Direito Administrativo | Organização Administrativa - Parte 02'),
		(3,1,5,'Terça',1,'Português','Crase')`)
	db.Exec(`INSERT INTO videos(id,materia,titulo,caminho,finalizado) VALUES(10,'Direito Administrativo','Organização Administrativa - Parte 02','v.webm',1)`)
	db.Exec(`INSERT INTO arquivos(id,materia,tipo,nome,caminho,origem) VALUES(20,'Português','pdf','Apresentação - Crase.pdf','x.pdf','prodez'),(21,'LEP','pdf','Exercícios - Crase.pdf','y.pdf','meu')`)
	v, a := religarOrfaos()
	var va, fa, fm any
	db.QueryRow(`SELECT aula_id FROM videos WHERE id=10`).Scan(&va)
	db.QueryRow(`SELECT aula_id FROM arquivos WHERE id=20`).Scan(&fa)
	db.QueryRow(`SELECT aula_id FROM arquivos WHERE id=21`).Scan(&fm)
	if v != 1 || a != 1 || va != int64(2) || fa != int64(3) || fm != nil {
		t.Fatalf("religar: v=%d a=%d video->%v arquivo->%v meu->%v", v, a, va, fa, fm)
	}
	s := sugerirAulas("Aula 01 - Organização da Administração", "Direito Administrativo", 3)
	if len(s) == 0 || s[0].ID != 1 || !s[0].MesmaMateria {
		t.Fatalf("sugestões: %+v", s)
	}
}

func TestExtPeloConteudo(t *testing.T) {
	d := t.TempDir()
	for nome, cab := range map[string]string{"download": "%PDF-1.7", "img": "\x89PNG\r\n", "pag": "<html>"} {
		os.WriteFile(filepath.Join(d, nome), []byte(cab), 0o644)
	}
	if extPeloConteudo(filepath.Join(d, "download")) != ".pdf" || extPeloConteudo(filepath.Join(d, "img")) != ".png" || extPeloConteudo(filepath.Join(d, "pag")) != "" {
		t.Fatal("tipo pelo conteúdo")
	}
}

func TestRecusaDoSiteEFalsos(t *testing.T) {
	if e := recusaDoSite([]byte(`{"message":"aula_paga","error":"Forbidden","statusCode":403}`), ".pdf"); e == nil || !strings.Contains(e.Error(), "aula_paga") {
		t.Fatalf("json: %v", e)
	}
	if recusaDoSite([]byte("%PDF-1.7 ..."), ".pdf") != nil || recusaDoSite([]byte("PK\x03\x04"), ".pptx") != nil {
		t.Fatal("arquivo bom recusado")
	}
	if recusaDoSite([]byte("lixo"), ".pdf") == nil {
		t.Fatal("pdf falso aceito")
	}
	bancoTeste(t)
	db.Exec(`INSERT INTO cursos(id,nome,url) VALUES(1,'PC','u')`)
	db.Exec(`INSERT INTO aulas(id,curso_id,titulo,sem_material) VALUES(7,1,'Crase',1)`)
	os.MkdirAll(filepath.Join(dadosDir, "m"), 0o755)
	os.WriteFile(filepath.Join(dadosDir, "m", "falso.pdf"), []byte(`{"message":"aula_paga","statusCode":403}`), 0o644)
	os.WriteFile(filepath.Join(dadosDir, "m", "bom.pdf"), []byte("%PDF-1.4 bom"), 0o644)
	db.Exec(`INSERT INTO arquivos(id,aula_id,materia,tipo,nome,caminho,origem,tamanho) VALUES(30,7,'P','x','falso.pdf','m/falso.pdf','prodez',40),(31,7,'P','x','bom.pdf','m/bom.pdf','prodez',12)`)
	if n := separarFalsos(); n != 1 {
		t.Fatalf("separados: %d", n)
	}
	var c, sem int
	db.QueryRow(`SELECT COUNT(*) FROM arquivos`).Scan(&c)
	db.QueryRow(`SELECT sem_material FROM aulas WHERE id=7`).Scan(&sem)
	if _, err := os.Stat(filepath.Join(dadosDir, "diagnostico", "arquivos-invalidos", "30-falso.pdf.txt")); err != nil || c != 1 || sem != 0 {
		t.Fatalf("c=%d sem=%d err=%v", c, sem, err)
	}
}

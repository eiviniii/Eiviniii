package main

import (
	"archive/zip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAgendar(t *testing.T) {
	i, r, f := agendar(0, 0, 2.5, 2) // primeiro "bom": amanhã
	if i != 1 || r != 1 {
		t.Fatalf("bom inicial: %d %d", i, r)
	}
	i, r, f = agendar(i, r, f, 2) // segundo "bom": 3 dias
	if i != 3 {
		t.Fatalf("segundo bom: %d", i)
	}
	i, r, f = agendar(i, r, f, 2) // depois multiplica pela facilidade
	if i < 7 || i > 8 {
		t.Fatalf("terceiro bom: %d", i)
	}
	i, r, f2 := agendar(i, r, f, 0) // errou: volta hoje e fica mais difícil
	if i != 0 || r != 0 || f2 >= f {
		t.Fatalf("errei: %d %d %.2f", i, r, f2)
	}
	if i, _, _ := agendar(0, 0, 2.5, 3); i < 2 {
		t.Fatalf("fácil inicial deveria pular mais: %d", i)
	}
}

func escreverZip(t *testing.T, caminho string, arquivos map[string]string) {
	f, err := os.Create(caminho)
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(f)
	for nome, conteudo := range arquivos {
		w, _ := z.Create(nome)
		w.Write([]byte(conteudo))
	}
	z.Close()
	f.Close()
}

func TestTextoOffice(t *testing.T) {
	dir := t.TempDir()
	docx := filepath.Join(dir, "resumo.docx")
	escreverZip(t, docx, map[string]string{
		"word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>
<w:p><w:r><w:t>Princípio da </w:t></w:r><w:r><w:t>legalidade</w:t></w:r></w:p>
<w:p><w:r><w:t>Art. 37 da CF</w:t></w:r></w:p></w:body></w:document>`,
	})
	txt := extrairTexto(docx)
	if !strings.Contains(txt, "Princípio da legalidade\nArt. 37 da CF") {
		t.Fatalf("docx: %q", txt)
	}
	pptx := filepath.Join(dir, "aula.pptx")
	slide := func(s string) string {
		return `<p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>` + s + `</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
	}
	escreverZip(t, pptx, map[string]string{
		"ppt/slides/slide10.xml": slide("Décimo"),
		"ppt/slides/slide2.xml":  slide("Segundo"),
		"ppt/slides/slide1.xml":  slide("Primeiro"),
	})
	txt = extrairTexto(pptx)
	a, b, c := strings.Index(txt, "Primeiro"), strings.Index(txt, "Segundo"), strings.Index(txt, "Décimo")
	if a < 0 || !(a < b && b < c) {
		t.Fatalf("pptx fora de ordem: %q", txt)
	}
}

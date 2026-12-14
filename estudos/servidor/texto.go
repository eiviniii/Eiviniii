package main

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"

	"github.com/ledongthuc/pdf"
)

// extrairTexto lê o texto de PDFs e arquivos de texto para a busca por conteúdo.
// Imagens (alguns mapas mentais) não têm texto: ficam pesquisáveis pelo nome e matéria.
func extrairTexto(caminho string) (texto string) {
	defer func() {
		if recover() != nil {
			texto = ""
		}
	}()
	ext := strings.ToLower(filepath.Ext(caminho))
	switch ext {
	case ".pdf":
		f, err := os.Open(caminho)
		if err != nil {
			return ""
		}
		defer f.Close()
		st, _ := f.Stat()
		r, err := pdf.NewReader(f, st.Size())
		if err != nil {
			return ""
		}
		rd, err := r.GetPlainText()
		if err != nil {
			return ""
		}
		var buf bytes.Buffer
		_, _ = io.Copy(&buf, io.LimitReader(rd, 20<<20))
		return limparTexto(buf.String())
	case ".txt", ".md", ".csv", ".html", ".htm":
		b, err := os.ReadFile(caminho)
		if err != nil {
			return ""
		}
		s := string(b)
		if ext == ".html" || ext == ".htm" {
			s = regexp.MustCompile(`(?s)<[^>]*>`).ReplaceAllString(s, " ")
		}
		return limparTexto(s)
	}
	return ""
}

var espacos = regexp.MustCompile(`[ \t]+`)
var linhasVazias = regexp.MustCompile(`\n{3,}`)

func limparTexto(s string) string {
	s = strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' || !unicode.IsControl(r) {
			return r
		}
		return -1
	}, s)
	s = espacos.ReplaceAllString(s, " ")
	return strings.TrimSpace(linhasVazias.ReplaceAllString(s, "\n\n"))
}

var invalidos = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f]`)

// nomeSeguro gera nomes de pasta/arquivo válidos no Windows (FAT32/exFAT do pendrive).
func nomeSeguro(s string) string {
	s = strings.TrimSpace(invalidos.ReplaceAllString(s, "_"))
	s = strings.Trim(s, ". ")
	if s == "" {
		s = "Sem nome"
	}
	if r := []rune(s); len(r) > 80 {
		s = string(r[:80])
	}
	return s
}

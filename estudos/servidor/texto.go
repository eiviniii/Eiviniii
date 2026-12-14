package main

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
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
	case ".docx", ".pptx", ".xlsx", ".odt", ".odp":
		return limparTexto(textoOffice(caminho, ext))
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

// textoOffice lê o texto de documentos do Word, PowerPoint, Excel e LibreOffice (são ZIPs com XML dentro).
func textoOffice(caminho, ext string) string {
	z, err := zip.OpenReader(caminho)
	if err != nil {
		return ""
	}
	defer z.Close()
	var partes []*zip.File
	numero := func(nome string) int {
		n, _ := strconv.Atoi(strings.TrimSuffix(regexp.MustCompile(`\d+\.xml$`).FindString(nome), ".xml"))
		return n
	}
	for _, f := range z.File {
		n := f.Name
		switch ext {
		case ".docx":
			if n == "word/document.xml" || strings.HasPrefix(n, "word/footnotes") {
				partes = append(partes, f)
			}
		case ".pptx":
			if (strings.HasPrefix(n, "ppt/slides/slide") || strings.HasPrefix(n, "ppt/notesSlides/notesSlide")) && strings.HasSuffix(n, ".xml") {
				partes = append(partes, f)
			}
		case ".xlsx":
			if n == "xl/sharedStrings.xml" {
				partes = append(partes, f)
			}
		default:
			if n == "content.xml" {
				partes = append(partes, f)
			}
		}
	}
	// slides em ordem numérica (slide2 antes de slide10); anotações do orador no fim
	sort.SliceStable(partes, func(i, j int) bool {
		ni, nj := strings.Contains(partes[i].Name, "notes"), strings.Contains(partes[j].Name, "notes")
		if ni != nj {
			return !ni
		}
		return numero(partes[i].Name) < numero(partes[j].Name)
	})
	var out strings.Builder
	for _, f := range partes {
		rc, err := f.Open()
		if err != nil {
			continue
		}
		dec := xml.NewDecoder(io.LimitReader(rc, 50<<20))
		odf := ext == ".odt" || ext == ".odp"
		emTexto := 0 // no Office (OOXML) o texto fica só dentro de <w:t>/<a:t>/<t>
		for {
			tok, err := dec.Token()
			if err != nil {
				break
			}
			switch t := tok.(type) {
			case xml.CharData:
				if emTexto > 0 || (odf && strings.TrimSpace(string(t)) != "") {
					out.Write(t)
				}
			case xml.StartElement:
				if t.Name.Local == "t" {
					emTexto++
				}
				switch t.Name.Local {
				case "tab":
					out.WriteByte('\t')
				case "br", "line-break":
					out.WriteByte('\n')
				}
			case xml.EndElement:
				if t.Name.Local == "t" && emTexto > 0 {
					emTexto--
				}
				// fim de parágrafo / célula / linha vira quebra de linha
				switch t.Name.Local {
				case "p", "h", "si", "tr":
					out.WriteByte('\n')
				case "tc":
					out.WriteByte('\t')
				}
			}
		}
		rc.Close()
		out.WriteString("\n\n")
	}
	return out.String()
}

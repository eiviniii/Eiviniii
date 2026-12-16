package main

// Tira só o áudio de um vídeo WebM gravado pelo navegador (trilha Opus) e monta um arquivo
// Ogg Opus. Uma hora de aula vira ~30–60 MB em vez de centenas de MB: é isso que vai para a
// IA transcrever o que o professor falou. Não precisa de ffmpeg.

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math/bits"
	"os"
)

// elementos do Matroska/WebM que interessam
const (
	ebmlSegment      = 0x18538067
	ebmlCluster      = 0x1F43B675
	ebmlTracks       = 0x1654AE6B
	ebmlTrackEntry   = 0xAE
	ebmlBlockGroup   = 0xA0
	ebmlTrackNumber  = 0xD7
	ebmlTrackType    = 0x83
	ebmlCodecID      = 0x86
	ebmlCodecPrivate = 0x63A2
	ebmlSimpleBlock  = 0xA3
	ebmlBlock        = 0xA1
)

var errSemAudio = errors.New("o vídeo não tem áudio em Opus")

type leitorEBML struct {
	r *bufio.Reader
}

// vint lê um número de tamanho variável; com marca=false tira o bit marcador (tamanhos).
// desconhecido = todos os bits de valor em 1 (o navegador usa isso em gravações ao vivo).
func (l *leitorEBML) vint(marca bool) (v uint64, n int, desconhecido bool, err error) {
	b, err := l.r.ReadByte()
	if err != nil {
		return 0, 0, false, err
	}
	if b == 0 {
		return 0, 0, false, fmt.Errorf("WebM inválido")
	}
	n = bits.LeadingZeros8(b) + 1
	v = uint64(b)
	if !marca {
		v &= 0xFF >> n
	}
	for i := 1; i < n; i++ {
		c, err := l.r.ReadByte()
		if err != nil {
			return 0, 0, false, err
		}
		v = v<<8 | uint64(c)
	}
	if !marca {
		desconhecido = v == (uint64(1)<<(7*n))-1
	}
	return v, n, desconhecido, nil
}

type trilhaWebm struct {
	numero  uint64
	tipo    uint64
	codec   string
	privado []byte
}

// audioDoWebm devolve o áudio do vídeo como Ogg Opus e a duração em segundos.
func audioDoWebm(caminho string) ([]byte, float64, error) {
	f, err := os.Open(caminho)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()
	l := &leitorEBML{r: bufio.NewReaderSize(f, 1<<20)}
	var trilhas []*trilhaWebm
	var atual *trilhaWebm
	var audio *trilhaWebm
	var og *escritorOgg
	lerNum := func(tam uint64) (uint64, error) {
		var v uint64
		for i := uint64(0); i < tam; i++ {
			c, err := l.r.ReadByte()
			if err != nil {
				return 0, err
			}
			v = v<<8 | uint64(c)
		}
		return v, nil
	}
	ler := func(tam uint64) ([]byte, error) {
		if tam > 64<<20 {
			return nil, fmt.Errorf("WebM inválido")
		}
		b := make([]byte, tam)
		_, err := io.ReadFull(l.r, b)
		return b, err
	}
	for {
		id, _, _, err := l.vint(true)
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, 0, err
		}
		tam, _, desconhecido, err := l.vint(false)
		if err != nil {
			break // fim cortado (gravação interrompida): fica com o que deu para ler
		}
		switch id {
		case ebmlSegment, ebmlCluster, ebmlTracks, ebmlBlockGroup:
			continue // desce: os filhos vêm em seguida
		case ebmlTrackEntry:
			atual = &trilhaWebm{}
			trilhas = append(trilhas, atual)
			continue
		}
		if desconhecido {
			return nil, 0, fmt.Errorf("WebM com elemento de tamanho desconhecido (%x)", id)
		}
		switch {
		case id == ebmlTrackNumber && atual != nil:
			atual.numero, err = lerNum(tam)
		case id == ebmlTrackType && atual != nil:
			atual.tipo, err = lerNum(tam)
		case id == ebmlCodecID && atual != nil:
			var b []byte
			b, err = ler(tam)
			atual.codec = string(b)
		case id == ebmlCodecPrivate && atual != nil:
			atual.privado, err = ler(tam)
		case id == ebmlSimpleBlock || id == ebmlBlock:
			if audio == nil {
				for _, t := range trilhas {
					if t.codec == "A_OPUS" && len(t.privado) >= 19 {
						audio = t
						break
					}
				}
				if audio == nil {
					return nil, 0, errSemAudio
				}
				og = novoOgg(audio.privado)
			}
			num, n, _, e := l.vint(false)
			if e != nil {
				err = e
				break
			}
			resto := tam - uint64(n)
			if num != audio.numero || resto < 3 {
				_, err = l.r.Discard(int(resto))
				break
			}
			var cab []byte
			if cab, err = ler(3); err != nil {
				break
			}
			if cab[2]&0x06 != 0 {
				return nil, 0, fmt.Errorf("WebM com áudio agrupado (lacing), não suportado")
			}
			var pacote []byte
			if pacote, err = ler(resto - 3); err == nil {
				og.pacote(pacote)
			}
		default:
			_, err = l.r.Discard(int(tam))
		}
		if err != nil {
			break // arquivo cortado no fim: usa o que já foi lido
		}
	}
	if og == nil || og.amostras == 0 {
		return nil, 0, errSemAudio
	}
	return og.fechar(), float64(og.amostras) / 48000, nil
}

// ---------------------------------------------------------------- Ogg Opus (RFC 7845)

type escritorOgg struct {
	buf      bytes.Buffer
	serie    uint32
	seq      uint32
	amostras int64
	pend     [][]byte
	segs     int
}

func novoOgg(opusHead []byte) *escritorOgg {
	o := &escritorOgg{serie: 0x45535455}
	o.pagina([][]byte{opusHead}, 0, 0x02)
	tags := []byte("OpusTags")
	vendor := []byte("Estudos Pendrive")
	tags = binary.LittleEndian.AppendUint32(tags, uint32(len(vendor)))
	tags = append(tags, vendor...)
	tags = binary.LittleEndian.AppendUint32(tags, 0)
	o.pagina([][]byte{tags}, 0, 0)
	return o
}

func (o *escritorOgg) pacote(p []byte) {
	s := len(p)/255 + 1
	if o.segs+s > 255 || len(o.pend) >= 50 {
		o.descarregar(0)
	}
	o.pend = append(o.pend, p)
	o.segs += s
	o.amostras += int64(amostrasOpus(p))
}

func (o *escritorOgg) descarregar(flags byte) {
	if len(o.pend) == 0 && flags == 0 {
		return
	}
	o.pagina(o.pend, o.amostras, flags)
	o.pend, o.segs = nil, 0
}

func (o *escritorOgg) fechar() []byte {
	o.descarregar(0x04)
	return o.buf.Bytes()
}

func (o *escritorOgg) pagina(pacotes [][]byte, granulo int64, flags byte) {
	var tabela []byte
	var dados []byte
	for _, p := range pacotes {
		n := len(p)
		for n >= 255 {
			tabela = append(tabela, 255)
			n -= 255
		}
		tabela = append(tabela, byte(n))
		dados = append(dados, p...)
	}
	cab := make([]byte, 27, 27+len(tabela))
	copy(cab, "OggS")
	cab[5] = flags
	binary.LittleEndian.PutUint64(cab[6:], uint64(granulo))
	binary.LittleEndian.PutUint32(cab[14:], o.serie)
	binary.LittleEndian.PutUint32(cab[18:], o.seq)
	cab[26] = byte(len(tabela))
	cab = append(cab, tabela...)
	pag := append(cab, dados...)
	binary.LittleEndian.PutUint32(pag[22:], crcOgg(pag))
	o.buf.Write(pag)
	o.seq++
}

// amostras (a 48 kHz) de um pacote Opus, pelo byte TOC (RFC 6716, 3.1)
func amostrasOpus(p []byte) int {
	if len(p) == 0 {
		return 0
	}
	toc := p[0]
	cfg := toc >> 3
	var porQuadro int
	switch {
	case cfg < 12:
		porQuadro = []int{480, 960, 1920, 2880}[cfg&3]
	case cfg < 16:
		porQuadro = []int{480, 960}[cfg&1]
	default:
		porQuadro = []int{120, 240, 480, 960}[cfg&3]
	}
	quadros := 1
	switch toc & 3 {
	case 1, 2:
		quadros = 2
	case 3:
		if len(p) < 2 {
			return 0
		}
		quadros = int(p[1] & 0x3F)
	}
	return porQuadro * quadros
}

var tabelaCRCOgg = func() (t [256]uint32) {
	for i := range t {
		r := uint32(i) << 24
		for k := 0; k < 8; k++ {
			if r&0x80000000 != 0 {
				r = r<<1 ^ 0x04C11DB7
			} else {
				r <<= 1
			}
		}
		t[i] = r
	}
	return
}()

func crcOgg(b []byte) uint32 {
	var c uint32
	for _, x := range b {
		c = c<<8 ^ tabelaCRCOgg[byte(c>>24)^x]
	}
	return c
}

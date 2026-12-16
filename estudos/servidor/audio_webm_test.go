package main

import (
	"os"
	"testing"
)

// WEBM_TESTE=arquivo.webm go test -run TestAudioDoWebm (com um vídeo gravado pelo navegador)
func TestAudioDoWebm(t *testing.T) {
	cam := os.Getenv("WEBM_TESTE")
	if cam == "" {
		t.Skip("sem WEBM_TESTE")
	}
	ogg, seg, err := audioDoWebm(cam)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d bytes, %.2f s", len(ogg), seg)
	if s := os.Getenv("OGG_SAIDA"); s != "" {
		os.WriteFile(s, ogg, 0o644)
	}
}

func TestCRCOgg(t *testing.T) {
	// CRC do Ogg de "OggS" + zeros conhecido pela especificação: só confere que não é o CRC32 comum
	if crcOgg([]byte("123456789")) != 0x89A1897F {
		t.Fatalf("crc %x", crcOgg([]byte("123456789")))
	}
}

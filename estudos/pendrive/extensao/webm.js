// compartilhado entre o fundo (gravação do quadro do vídeo) e o offscreen (gravação da aba)
// O WebM do MediaRecorder sai sem "Duration", e aí o player não deixa avançar/voltar.
// Inserimos um campo Duration vazio no cabeçalho; no fim o servidor grava o valor real nesse lugar.
function inserirDuracao(buf) {
  const lerVint = (p, comMarca) => {
    const b = buf[p]; let len = 1, mask = 0x80;
    while (len <= 8 && !(b & mask)) { len++; mask >>= 1; }
    let v = comMarca ? b : b & (mask - 1);
    for (let i = 1; i < len; i++) v = v * 256 + buf[p + i];
    return { v, len };
  };
  try {
    let p = 0;
    const ebml = lerVint(p, true); p += ebml.len;
    const ebmlTam = lerVint(p); p += ebmlTam.len + ebmlTam.v;
    const seg = lerVint(p, true); if (seg.v !== 0x18538067) return null; p += seg.len;
    const segTam = lerVint(p); p += segTam.len;
    while (p < buf.length - 8) {
      const id = lerVint(p, true);
      const tam = lerVint(p + id.len);
      const inicioDados = p + id.len + tam.len;
      if (id.v === 0x1549a966) { // Info
        const novo = tam.v + 11;
        if (novo >= 2 ** (7 * tam.len) - 1) return null;
        const elemento = new Uint8Array(11);
        elemento.set([0x44, 0x89, 0x88]); // ID Duration, tamanho 8 (float64), valor 0
        const saida = new Uint8Array(buf.length + 11);
        saida.set(buf.subarray(0, inicioDados));
        // reescreve o tamanho do Info com o mesmo número de bytes
        let v = novo;
        for (let i = tam.len - 1; i >= 0; i--) { saida[p + id.len + i] = v & 0xff; v = Math.floor(v / 256); }
        saida[p + id.len] |= 0x80 >> (tam.len - 1);
        saida.set(elemento, inicioDados);
        saida.set(buf.subarray(inicioDados), inicioDados + 11);
        return { bytes: saida, offset: inicioDados + 3 };
      }
      if (id.v === 0x1f43b675) return null; // chegou nos Clusters sem achar Info
      p = inicioDados + tam.v;
    }
  } catch {}
  return null;
}

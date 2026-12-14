// Documento invisível que grava a aba (vídeo + áudio) e manda os pedaços direto para o pendrive.
let gravador = null, stream = null, audioCtx = null;
let fila = Promise.resolve();
let estado = null; // { id, servidor, inicio, offsetDuracao, primeiro }

chrome.runtime.onMessage.addListener((msg, _r, responder) => {
  if (msg.alvo !== 'offscreen') return false;
  if (msg.tipo === 'iniciar') iniciar(msg).then(responder, (e) => responder({ ok: false, erro: e.message }));
  else if (msg.tipo === 'parar') parar().then(responder, (e) => responder({ ok: false, erro: e.message }));
  return true;
});

async function iniciar({ streamId, servidor, meta, qualidade = 'media' }) {
  if (gravador) throw new Error('Já existe uma gravação em andamento');
  const alturas = { baixa: 480, media: 720, alta: 1080 };
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxHeight: alturas[qualidade] || 720, maxWidth: 1920, maxFrameRate: 30 } },
  });
  // a captura silencia a aba: devolve o som para você continuar ouvindo a aula
  audioCtx = new AudioContext();
  audioCtx.createMediaStreamSource(stream).connect(audioCtx.destination);

  const r = await fetch(servidor + '/api/videos/iniciar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...meta, ext: '.webm' }) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.erro || 'servidor recusou');
  estado = { id: d.id, servidor, inicio: performance.now(), offsetDuracao: -1, primeiro: true, bytes: 0 };

  const tipo = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const bits = { baixa: 600e3, media: 1.2e6, alta: 2.5e6 }[qualidade] || 1.2e6; // aula = pouca mudança na tela, economiza pendrive
  gravador = new MediaRecorder(stream, { mimeType: tipo, videoBitsPerSecond: bits, audioBitsPerSecond: 96e3 });
  gravador.ondataavailable = (e) => { if (e.data.size) enfileirar(e.data); };
  stream.getVideoTracks()[0].addEventListener('ended', () => parar()); // aba fechada / navegou
  gravador.start(4000);
  return { ok: true, id: d.id, caminho: d.caminho };
}

function enfileirar(blob) {
  const st = estado;
  fila = fila.then(async () => {
    let corpo = blob;
    if (st.primeiro) {
      st.primeiro = false;
      const buf = new Uint8Array(await blob.arrayBuffer());
      const p = inserirDuracao(buf);
      if (p) { corpo = p.bytes; st.offsetDuracao = p.offset; }
    }
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        const r = await fetch(`${st.servidor}/api/videos/${st.id}/parte`, { method: 'POST', body: corpo });
        if (r.ok) { st.bytes += corpo.size ?? corpo.length; return; }
      } catch {}
      await new Promise((ok) => setTimeout(ok, 1000));
    }
  });
}

async function parar() {
  if (!gravador) return { ok: true };
  const st = estado;
  const g = gravador;
  gravador = null;
  if (g.state !== 'inactive') {
    await new Promise((ok) => { g.onstop = ok; g.stop(); });
  }
  stream?.getTracks().forEach((t) => t.stop());
  audioCtx?.close();
  await fila;
  const duracaoMs = performance.now() - st.inicio;
  await fetch(`${st.servidor}/api/videos/${st.id}/fim`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duracao_ms: duracaoMs, offset: st.offsetDuracao }),
  }).catch(() => {});
  const min = Math.round(duracaoMs / 60000);
  chrome.runtime.sendMessage({ tipo: 'gravacaoTerminou', info: `${min} min · ${(st.bytes / 1e6).toFixed(0)} MB` });
  estado = null;
  return { ok: true, minutos: min };
}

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

// Documento invisível que grava a ABA (usado quando o vídeo não pode ser gravado direto do player).
// Grava só o pedaço da tela onde está o player (recorte) e acompanha play/pausa/fim do vídeo.
let stream = null, audioCtx = null, saida = null; // captura da aba (fica aberta entre uma aula e outra)
let gravador = null, fila = Promise.resolve();
let estado = null; // arquivo atual: { id, servidor, ativoMs, desde, offsetDuracao, primeiro, bytes }
let recorte = null; // { x, y, w, h, vw, vh } em pixels da página (o player)
let opcoes = {};

chrome.runtime.onMessage.addListener((msg, _r, responder) => {
  if (msg.alvo !== 'offscreen') return false;
  const f = { iniciar, parar: pararTudo, controle, recorte: (m) => { recorte = m.recorte; return { ok: true }; } }[msg.tipo];
  if (!f) return false;
  Promise.resolve(f(msg)).then(responder, (e) => responder({ ok: false, erro: e.message }));
  return true;
});

async function iniciar({ streamId, servidor, meta, qualidade = 'media', armado = false, recorte: rec = null }) {
  if (stream) throw new Error('Já existe uma gravação em andamento');
  const alturas = { baixa: 480, media: 720, alta: 1080 };
  opcoes = { servidor, qualidade };
  recorte = rec;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxHeight: Math.max(1080, alturas[qualidade] || 720), maxWidth: 3840, maxFrameRate: 30 } },
  });
  // a captura silencia a aba: devolve o som para você continuar ouvindo a aula
  audioCtx = new AudioContext();
  audioCtx.createMediaStreamSource(stream).connect(audioCtx.destination);
  saida = new MediaStream([recortar(stream.getVideoTracks()[0]), ...stream.getAudioTracks()]);
  stream.getVideoTracks()[0].addEventListener('ended', () => pararTudo()); // aba fechada
  if (!armado) await comecarArquivo(meta);
  return { ok: true };
}

// recorta cada quadro da aba para ficar só o player (sem o resto do site)
function recortar(track) {
  if (typeof MediaStreamTrackProcessor === 'undefined' || typeof MediaStreamTrackGenerator === 'undefined') return track;
  const proc = new MediaStreamTrackProcessor({ track });
  const ger = new MediaStreamTrackGenerator({ kind: 'video' });
  let fixo = null;
  const par = (n) => Math.max(2, Math.floor(n / 2) * 2);
  proc.readable.pipeThrough(new TransformStream({
    transform(frame, ctl) {
      const r = recorte;
      if (!r || !r.vw || !r.w) return ctl.enqueue(frame);
      const W = frame.codedWidth, H = frame.codedHeight, ex = W / r.vw, ey = H / (r.vh || r.vw * H / W);
      const x = par(Math.max(0, r.x * ex)), y = par(Math.max(0, r.y * ey));
      const w = par(Math.min(W - x, r.w * ex)), h = par(Math.min(H - y, r.h * ey));
      if (w < 64 || h < 64) return ctl.enqueue(frame);
      fixo = fixo || { w, h };
      try {
        const novo = new VideoFrame(frame, { visibleRect: { x, y, width: w, height: h }, displayWidth: fixo.w, displayHeight: fixo.h });
        frame.close();
        ctl.enqueue(novo);
      } catch { ctl.enqueue(frame); }
    },
  })).pipeTo(ger.writable).catch(() => {});
  return ger;
}

async function comecarArquivo(meta) {
  if (gravador) return;
  const r = await fetch(opcoes.servidor + '/api/videos/iniciar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...meta, ext: '.webm' }) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.erro || 'servidor recusou');
  estado = { id: d.id, servidor: opcoes.servidor, ativoMs: 0, desde: performance.now(), offsetDuracao: -1, primeiro: true, bytes: 0, aula_id: d.aula_id };
  const tipo = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const bits = { baixa: 700e3, media: 1.5e6, alta: 3e6 }[opcoes.qualidade] || 1.5e6;
  gravador = new MediaRecorder(saida, { mimeType: tipo, videoBitsPerSecond: bits, audioBitsPerSecond: 128e3 });
  gravador.ondataavailable = (e) => { if (e.data.size) enfileirar(e.data); };
  gravador.start(4000);
}

// play / pausa / fim do vídeo (avisados pela página)
async function controle({ acao, meta }) {
  if (!stream) return { ok: false };
  if (acao === 'play') {
    if (!gravador) await comecarArquivo(meta);
    else if (gravador.state === 'paused') { gravador.resume(); estado.desde = performance.now(); }
  } else if (acao === 'pausa') {
    if (gravador?.state === 'recording') { gravador.pause(); estado.ativoMs += performance.now() - estado.desde; estado.desde = 0; }
  } else if (acao === 'fim') {
    return fecharArquivo(true);
  }
  return { ok: true, estado: gravador?.state || 'esperando' };
}

function enfileirar(blob) {
  const st = estado;
  fila = fila.then(async () => {
    let corpo = blob;
    if (st.primeiro) {
      st.primeiro = false;
      const p = inserirDuracao(new Uint8Array(await blob.arrayBuffer()));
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

async function fecharArquivo(acabou = false) {
  if (!gravador) return { ok: true };
  const st = estado, g = gravador;
  gravador = null;
  if (g.state !== 'inactive') await new Promise((ok) => { g.onstop = ok; g.stop(); });
  if (st.desde) st.ativoMs += performance.now() - st.desde;
  await fila;
  await fetch(`${st.servidor}/api/videos/${st.id}/fim`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duracao_ms: st.ativoMs, offset: st.offsetDuracao }),
  }).catch(() => {});
  const min = Math.round(st.ativoMs / 60000);
  chrome.runtime.sendMessage({ tipo: 'arquivoGravado', acabou, videoId: st.id, aula_id: st.aula_id, minutos: min, info: `${min} min · ${(st.bytes / 1e6).toFixed(0)} MB` }).catch(() => {});
  estado = null;
  return { ok: true, minutos: min };
}

async function pararTudo() {
  const r = await fecharArquivo(false);
  stream?.getTracks().forEach((t) => t.stop());
  saida?.getTracks().forEach((t) => t.stop());
  audioCtx?.close().catch(() => {});
  stream = saida = audioCtx = null;
  chrome.runtime.sendMessage({ tipo: 'gravacaoTerminou' }).catch(() => {});
  return r;
}

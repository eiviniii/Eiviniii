// Gravador "só o quadro do vídeo": roda dentro do quadro (frame) onde está o player.
// Grava direto do elemento <video> (captureStream): sai só a imagem da aula, na resolução do vídeo,
// sem o resto do site, sem o mouse e sem o que você abrir por cima.
// Acompanha o player: começa no play, pausa junto, continua junto e termina quando o vídeo acaba.
(() => {
  if (window.__estGravador) return;

  const area = (v) => { const r = v.getBoundingClientRect(); return Math.max(0, r.width) * Math.max(0, r.height); };
  // o vídeo da aula: o maior, e com mais de 1 min (ignora prévias/propagandas curtinhas)
  function videoPrincipal() {
    const l = [...document.querySelectorAll('video')].filter((v) => area(v) > 20000);
    const longos = l.filter((v) => !(v.duration > 0) || !isFinite(v.duration) || v.duration > 60);
    return (longos.length ? longos : l).sort((a, b) => area(b) - area(a))[0] || null;
  }
  const tocando = (v) => v && !v.paused && !v.ended && v.readyState > 2;

  // o vídeo pode ser gravado direto? (mesma origem/blob: e sem proteção DRM)
  function sondar() {
    const v = videoPrincipal();
    if (!v) return { tem: false };
    const src = v.currentSrc || v.src || '';
    let origemOk = !src || /^(blob|data|mediastream):/.test(src) || !!v.crossOrigin;
    try { if (!origemOk) origemOk = new URL(src, location.href).origin === location.origin; } catch {}
    return { tem: true, area: area(v), duracao: isFinite(v.duration) ? v.duration : 0, tocando: tocando(v), origemOk, drm: !!v.mediaKeys, podeGravar: typeof v.captureStream === 'function' };
  }

  let G = null; // gravação deste quadro

  function armar(opc = {}) {
    if (G) return { ok: true, ja: true, gravando: !!G.mr };
    const v = videoPrincipal();
    if (!v) return { ok: false, erro: 'Não achei o vídeo nesta página.' };
    const porta = chrome.runtime.connect({ name: 'gravador' });
    G = { v, porta, mr: null, ativoMs: 0, desde: 0, opc, fim: false };
    const enviar = (m) => { try { G?.porta.postMessage(m); } catch {} };
    const bits = { baixa: 700e3, media: 1.5e6, alta: 3e6 }[opc.qualidade] || 1.5e6;
    const tipo = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));

    const comecar = () => {
      let stream;
      try { stream = v.captureStream(); } catch (e) { enviar({ t: 'falhou', erro: e.message }); return desarmar(); }
      try {
        G.mr = new MediaRecorder(stream, { mimeType: tipo, videoBitsPerSecond: bits, audioBitsPerSecond: 128e3 });
      } catch (e) { enviar({ t: 'falhou', erro: e.message }); return desarmar(); }
      G.mr.ondataavailable = (e) => {
        if (!e.data.size) return;
        const fr = new FileReader();
        fr.onload = () => { const u = String(fr.result); enviar({ t: 'parte', dados: u.slice(u.indexOf(';base64,') + 8) }); }; // (o tipo tem vírgula: "vp9,opus")
        fr.readAsDataURL(e.data);
      };
      G.mr.onerror = () => terminar(false);
      enviar({ t: 'inicio', largura: v.videoWidth, altura: v.videoHeight });
      try { G.mr.start(4000); } catch (e) { enviar({ t: 'falhou', erro: e.message }); return desarmar(); }
      G.desde = performance.now();
    };
    const somar = () => { if (G?.desde) { G.ativoMs += performance.now() - G.desde; G.desde = 0; } };

    const aoTocar = () => {
      if (!G || G.fim) return;
      if (!G.mr) return comecar();
      if (G.mr.state === 'paused') { G.mr.resume(); G.desde = performance.now(); enviar({ t: 'retoma' }); }
    };
    const aoPausar = () => {
      if (!G?.mr || G.fim || v.ended) return;
      if (G.mr.state === 'recording') { G.mr.pause(); somar(); enviar({ t: 'pausa' }); }
    };
    const aoAcabar = () => terminar(true);
    v.addEventListener('play', aoTocar);
    v.addEventListener('playing', aoTocar);
    v.addEventListener('pause', aoPausar);
    v.addEventListener('ended', aoAcabar);

    // o vídeo sumiu (trocou de aula no site) ou a mensagem para manter a extensão acordada
    G.vigia = setInterval(() => {
      if (!G) return;
      if (!document.contains(v)) return terminar(false);
      // assistiu quase tudo e o player não dispara "ended" (alguns players param 1 s antes do fim)
      if (G.mr && v.duration > 60 && v.currentTime >= v.duration - 1.5 && v.paused) return terminar(true);
      enviar({ t: 'pulso', tocando: tocando(v), posicao: v.currentTime, duracao: v.duration });
    }, 15000);

    function terminar(acabou) {
      if (!G || G.fim) return;
      G.fim = true;
      somar();
      const fechar = () => { enviar({ t: 'fim', ms: Math.round(G.ativoMs), acabou, assistido: v.duration > 0 ? v.currentTime / v.duration : 0 }); desarmar(); };
      if (G.mr && G.mr.state !== 'inactive') { G.mr.addEventListener('stop', () => setTimeout(fechar, 300), { once: true }); G.mr.stop(); }
      else if (G.mr) fechar();
      else desarmar(); // nem chegou a começar
    }
    function desarmar() {
      if (!G) return;
      clearInterval(G.vigia);
      v.removeEventListener('play', aoTocar); v.removeEventListener('playing', aoTocar);
      v.removeEventListener('pause', aoPausar); v.removeEventListener('ended', aoAcabar);
      const p = G.porta; G = null;
      setTimeout(() => { try { p.disconnect(); } catch {} }, 1500);
    }
    G.terminar = terminar;
    porta.onMessage.addListener((m) => { if (m.t === 'parar') terminar(false); });
    porta.onDisconnect.addListener(() => { if (G && !G.fim) { /* extensão reiniciou: reconecta */ try { G.porta = chrome.runtime.connect({ name: 'gravador' }); G.porta.onMessage.addListener((m) => { if (m.t === 'parar') terminar(false); }); } catch {} } });

    if (tocando(v)) comecar(); // já estava tocando: começa agora
    return { ok: true, gravando: !!G?.mr };
  }

  function parar() { G?.terminar?.(false); return { ok: true }; }
  function estado() { return { armado: !!G, gravando: !!G?.mr && G.mr.state === 'recording', pausado: G?.mr?.state === 'paused' }; }

  window.__estGravador = { sondar, armar, parar, estado, videoPrincipal };
})();

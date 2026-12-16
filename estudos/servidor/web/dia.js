// Versão 1.7.4: "Resumo do dia" — terminou as aulas do dia, um clique e a IA junta o que o professor
// falou nos vídeos gravados (transcrição grátis pelo Gemini), os PDFs e as suas anotações numa revisão só.

async function cardResumoDia(data) {
  const d = await api('dia/estudo?data=' + (data || '')).catch(() => null);
  if (!d) return '';
  const nVid = d.aulas.reduce((t, a) => t + a.videos.length, 0);
  const nPdf = d.aulas.reduce((t, a) => t + a.arquivos.filter((f) => /\.pdf$/i.test(f.nome)).length, 0);
  const min = d.aulas.reduce((t, a) => t + (a.minutos || 0), 0);
  const lista = d.aulas.map((a) => `<div class="dia-aula">${a.estudada_em ? '✅' : '🎬'} <b>${esc(a.materia || '')}</b> — ${esc(a.titulo)}
      <span class="dica">${a.minutos ? fmtHoras(a.minutos) + ' · ' : ''}${a.videos.length ? `🎬 ${a.videos.length} vídeo${a.videos.length > 1 ? 's' : ''}${a.videos.every((v) => v.transcrito) ? ' (já transcrito)' : ''}` : '<span title="Grave a aula com a extensão para a IA ouvir o professor">sem vídeo gravado</span>'} · 📄 ${a.arquivos.length} · ✍️ ${a.anotacoes}</span></div>`).join('');
  return `<div class="card" id="cardDia"><h2>📅 Resumo do dia ${d.dia_completo ? '<span class="tag" style="background:var(--ok);color:#fff">🎉 aulas de hoje concluídas</span>' : ''}</h2>
    <p class="dica">Junta tudo o que você estudou no dia numa revisão só, no seu estilo: <b>o que o professor falou nos vídeos gravados</b> (a IA ouve o áudio e transcreve — inclusive o que não está no PDF), os PDFs das aulas e as suas anotações.</p>
    <div class="linha"><label>Dia <input type="date" id="diaData" value="${d.data}"></label>
      <span class="dica">${d.aulas.length} aula(s)${min ? ' · ' + fmtHoras(min) + ' de aula' : ''} · ${nVid} vídeo(s) · ${nPdf} PDF(s)</span></div>
    ${d.aulas.length ? `<div style="margin:8px 0">${lista}</div>` : '<div class="vazio">Nenhuma aula marcada como estudada (ou gravada) neste dia.</div>'}
    ${d.aulas.length ? `
    <label style="display:flex;gap:8px;align-items:flex-start;font-weight:normal;margin:6px 0"><input type="checkbox" id="diaVideos" style="width:auto;margin-top:4px" ${nVid && d.gemini_ok ? 'checked' : ''} ${nVid ? '' : 'disabled'}>
      <span>🎙️ Usar os vídeos gravados (o áudio vai para o <b>Gemini</b>, grátis, que transcreve a fala do professor; vídeo sem fala é ignorado)</span></label>
    ${nVid && !d.gemini_ok ? '<div class="aviso">Para ouvir os vídeos, coloque a chave grátis do Gemini em <a href="#/config">Configurações</a>.</div>' : ''}
    <label>Pedido especial <span class="dica">(opcional)</span><input type="text" id="diaPedido" placeholder="Ex.: capriche nas questões; mais tabelas; foque em Direito Penal"></label>
    <p class="linha"><button class="btn pri" id="bResumoDia">✨ Gerar resumo do dia</button>
      ${d.resumo_id ? `<a class="btn" href="/resumo/${d.resumo_id}" target="_blank">📖 Ver o último resumo deste dia</a>` : ''}
      <span class="dica" id="msgDia">A IA dos resumos (${d.provedor === 'claude' ? 'Claude' : 'Gemini'}) monta a revisão; leva de 5 a 20 min. Pode continuar usando o sistema.</span></p>` : ''}</div>`;
}

function ligarCardDia() {
  const dt = $('#diaData');
  if (dt) dt.onchange = async () => { $('#cardDia').outerHTML = await cardResumoDia(dt.value); ligarCardDia(); };
  const b = $('#bResumoDia');
  if (b) b.onclick = async () => {
    b.disabled = true;
    try {
      await api('dia/resumo', { json: { data: $('#diaData').value, videos: !!$('#diaVideos')?.checked, pedido: $('#diaPedido').value } });
      $('#msgDia').innerHTML = '<b class="ia-ok">✔ Na fila!</b> Acompanhe na lista de resumos aqui embaixo.';
      setTimeout(() => rotas.resumos(), 1200);
    } catch (e) { $('#msgDia').textContent = '⚠️ ' + e.message; b.disabled = false; }
  };
}

const _resumosOrigDia = rotas.resumos;
rotas.resumos = async (...args) => {
  await _resumosOrigDia(...args);
  const diaEscolhido = args[0] === 'dia' ? args[1] || '' : '';
  const card = await cardResumoDia(diaEscolhido);
  const hero = app.querySelector('.res-hero');
  if (card && hero) { hero.insertAdjacentHTML('afterend', card); ligarCardDia(); }
  if (diaEscolhido && $('#cardDia')) $('#cardDia').scrollIntoView({ behavior: 'smooth' });
};

const _painelOrigDia = rotas.painel;
rotas.painel = async (...args) => {
  await _painelOrigDia(...args);
  const d = await api('dia/estudo').catch(() => null);
  if (!d || !d.aulas.length || !d.dia_completo || d.resumo_id) return;
  const h1 = app.querySelector('h1');
  (h1 || app.firstElementChild)?.insertAdjacentHTML('afterend', `<div class="card" style="border-left:6px solid var(--ok)">
    <h2>🎉 Você terminou as aulas de hoje!</h2>
    <p>${d.aulas.length} aula(s) estudadas. Quer uma revisão de tudo, com o que o professor falou nos vídeos?</p>
    <a class="btn pri" href="#/resumos/dia/${d.data}">✨ Gerar o resumo do dia</a></div>`);
};

// primeira tela: só depois que todos os scripts (este é o último) ligaram as suas partes
navegar();

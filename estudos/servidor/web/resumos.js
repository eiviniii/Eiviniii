// ======================= RESUMOS NO MEU ESTILO (v1.7) =======================
// O aluno manda modelos do jeito que gosta de estudar e a IA recria os PDFs nesse estilo.

let _resumoTimer = null;
const STATUS_RES = { fila: ['⏳', 'Na fila'], gerando: ['✍️', 'Escrevendo…'], pronto: ['✅', 'Pronto'], erro: ['⚠️', 'Não deu certo'] };

rotas.resumos = async () => {
  clearInterval(_resumoTimer);
  const [est, resumos, arqs] = await Promise.all([api('estilo'), api('resumos'), api('arquivos')]);
  const pdfs = arqs.filter((f) => /\.pdf$/i.test(f.caminho || ''));
  const mats = [...new Set(pdfs.map((f) => f.materia))].sort();
  const semIA = !est.gemini_ok && !est.claude_ok;
  const jaModelo = new Set(est.modelos.map((m) => m.arquivo_id).filter(Boolean));
  const meusFora = arqs.filter((f) => f.origem === 'meu' && /\.(pdf|png|jpe?g|webp)$/i.test(f.caminho || '') && !jaModelo.has(f.id));
  app.innerHTML = `<div class="res-hero">
    <div><h1>✨ Resumos no meu estilo</h1>
    <p>Mostre como você gosta de estudar (um resumo, um mapa, um print) e a IA recria os seus materiais do Prodez — ou os que você subir — <b>desse mesmo jeito</b>: visual, didático e completo. Dá para ler na tela ou salvar em PDF.</p>
    <div class="res-passos"><span>🎨 1. Seu estilo</span><span>🤖 2. Qual IA</span><span>✨ 3. Escolha o material</span></div></div>
  </div>
  ${semIA ? '<div class="aviso">Para gerar resumos, coloque a chave grátis do Gemini em <a href="#/config">Configurações</a> ou a do Claude aqui embaixo.</div>' : ''}
  <div class="duas">
    <div class="card"><h2>🎨 1. Meu estilo</h2>
      <p class="dica">Suba <b>modelos</b> de material no estilo que você gosta (PDF ou print). A IA imita as cores, as caixas, as tabelas e o jeito de explicar — sem copiar o conteúdo deles.</p>
      <div class="res-modelos">${est.modelos.map((m) => `<span class="res-modelo">${/\.pdf$/i.test(m.nome) ? '📄' : '🖼️'} <a href="${url(m.caminho)}" target="_blank">${esc(m.nome)}</a>${m.arquivo_id ? ' <span class="dica" title="Está em Meus materiais">📚</span>' : ''}
        <button title="Tirar este modelo" onclick="apagarModeloEstilo(${m.id})">✕</button></span>`).join('') || '<span class="dica">Nenhum modelo ainda.</span>'}</div>
      <div class="soltar" id="soltarModelo">📥 Arraste aqui seus modelos ou <b>clique para escolher</b><br><span class="dica">PDF, PNG ou JPG · até 6 por resumo (os da mesma matéria primeiro)</span></div>
      ${meusFora.length ? `<div class="aviso" style="margin-top:10px">📚 Você tem <b>${meusFora.length}</b> material(is) em <b>Meus materiais</b> que ainda não são modelo de estilo:
        <div style="margin:6px 0">${meusFora.map((f) => `<label style="display:block;font-weight:normal"><input type="checkbox" class="meuModelo" value="${f.id}" checked> ${esc(f.nome)} <span class="dica">${esc(f.materia || '')}</span></label>`).join('')}</div>
        <button class="btn pri peq" id="bUsarMeus">✅ Usar estes como base do meu estilo</button></div>` : ''}
      <p class="dica">✍️ As <b>anotações</b> que você fez na aula e na matéria entram sozinhas no resumo, numa caixa “Minha anotação”.</p>
      <input type="file" id="arqModelo" accept=".pdf,.png,.jpg,.jpeg,.webp" multiple hidden>
      <label style="margin-top:12px">Como você gosta de estudar? <span class="dica">(opcional, ajuda muito)</span>
        <textarea id="estDesc" rows="3" placeholder="Ex.: muitas tabelas comparativas, cores azul e laranja, caixas de 'cai na prova', mnemônicos, frases curtas, mapa mental no fim…">${esc(est.descricao)}</textarea></label>
      <p class="linha"><button class="btn" id="bAnalisarEstilo" ${est.modelos.length ? '' : 'disabled title="Envie um modelo primeiro"'}>🔍 Ler meus modelos e montar meu guia de estilo</button></p>
      <details ${est.guia ? 'open' : ''}><summary><b>📐 Meu guia de estilo</b> <span class="dica">— a IA segue isto em todo resumo (pode editar)</span></summary>
        <textarea id="estGuia" rows="9" placeholder="Clique em “Ler meus modelos” para a IA escrever, ou escreva você mesmo.">${esc(est.guia)}</textarea></details>
      <p class="linha"><button class="btn pri" id="bSalvarEstilo">💾 Salvar meu estilo</button><span id="msgEstilo" class="dica"></span></p>
    </div>

    <div class="card"><h2>🤖 2. Qual IA faz os resumos</h2>
      <div class="ia-opcoes">
        <label class="ia-opcao ${est.provedor_cfg !== 'claude' ? 'sel' : ''}"><input type="radio" name="prov" value="gemini" ${est.provedor_cfg !== 'claude' ? 'checked' : ''}>
          <b>Gemini</b><span class="tag">grátis</span><small>A mesma chave do resto do sistema. Bom e sem custo, mas resume mais curto.${est.gemini_ok ? '' : ' <b style="color:#e03131">Sem chave ainda.</b>'}</small></label>
        <label class="ia-opcao ${est.provedor_cfg === 'claude' ? 'sel' : ''}"><input type="radio" name="prov" value="claude" ${est.provedor_cfg === 'claude' ? 'checked' : ''}>
          <b>Claude</b><span class="tag t-dif">mais completo · pago</span><small>A IA que fez este sistema. Resumos mais completos e caprichados. Precisa de uma chave da Anthropic com créditos.</small></label>
      </div>
      <div id="cfgClaude" ${est.provedor_cfg === 'claude' ? '' : 'hidden'}>
        <label>Chave da Anthropic (Claude)<input type="password" id="claudeChave" placeholder="sk-ant-…" value="${esc(est.claude_chave)}" autocomplete="off"></label>
        <label>Modelo<select id="claudeModelo">${est.claude_lista.map((m) => `<option value="${m.id}" ${m.id === est.claude_modelo ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select></label>
        <p class="linha"><button class="btn" id="bTestarClaude">🧪 Testar a chave</button><span id="msgClaude" class="dica"></span></p>
        <details class="dica"><summary>Como conseguir a chave e quanto custa</summary>
          <ol><li>Entre em <a href="https://console.anthropic.com" target="_blank">console.anthropic.com</a> e crie a conta (é diferente da assinatura do Claude.ai).</li>
          <li>Em <b>Billing</b>, coloque créditos (ex.: US$ 5).</li><li>Em <b>API Keys</b>, clique em <b>Create Key</b>, copie e cole aqui.</li></ol>
          <p>Você paga só o que usar. Uma aula em PDF de ~50 páginas custa em torno de <b>US$ 0,50 a US$ 1,50</b> no Opus e menos da metade no Sonnet. O custo exato de cada resumo aparece na lista.</p></details>
      </div>
      <label style="margin-top:12px">Resumir sozinho os PDFs novos que chegarem do Prodez
        <select id="resAuto"><option value="">Não, eu escolho</option><option value="teoria" ${est.auto === 'teoria' ? 'selected' : ''}>Sim, só os de teoria (sem listas de exercícios)</option><option value="todos" ${est.auto === 'todos' ? 'selected' : ''}>Sim, todos os PDFs</option></select></label>
      <p class="linha"><button class="btn pri" id="bSalvarIA">💾 Salvar</button><span id="msgIA" class="dica"></span></p>
    </div>
  </div>

  <div class="card"><h2>✨ 3. Fazer um resumo</h2>
    <div class="linha">
      <select id="resMat" style="max-width:220px"><option value="">Todas as matérias</option>${mats.map((m) => `<option>${esc(m)}</option>`).join('')}</select>
      <input type="search" id="resBusca" placeholder="Procurar PDF pelo nome…" style="max-width:260px">
      <select id="resArq" style="flex:2;min-width:260px"></select>
    </div>
    <div class="linha" style="margin-top:8px">
      <input type="text" id="resPedido" placeholder="Pedido especial (opcional): ex. foque em prazos e exceções; mais tabelas; menos texto…" style="flex:3">
      <button class="btn pri" id="bGerar">✨ Gerar resumo</button>
    </div>
    <details style="margin-top:10px"><summary><b>📤 Ou suba um PDF seu</b> (apostila, anotações, lei…)</summary>
      <div class="linha" style="margin-top:8px"><input type="text" id="resUpMat" list="dlMaterias" placeholder="Matéria"><button class="btn" id="bUpRes">📤 Escolher PDF e resumir</button><span id="msgUp" class="dica"></span></div>
      <input type="file" id="arqRes" accept=".pdf" multiple hidden></details>
  </div>

  <div class="card"><h2>📚 Meus resumos <span class="dica">(${resumos.length})</span></h2><div id="listaResumos"></div></div>`;

  // --- material a resumir
  const montarArqs = () => {
    const m = $('#resMat').value, q = $('#resBusca').value.toLowerCase();
    const l = pdfs.filter((f) => (!m || f.materia === m) && (!q || f.nome.toLowerCase().includes(q)));
    const feitos = new Set(resumos.map((r) => r.arquivo_id));
    $('#resArq').innerHTML = l.length ? l.map((f) => `<option value="${f.id}">${feitos.has(f.id) ? '✅ ' : ''}${esc(f.nome)} — ${esc(f.materia)}${f.semana ? ' · S' + f.semana : ''}</option>`).join('') : '<option value="">Nenhum PDF encontrado</option>';
  };
  montarArqs();
  $('#resMat').onchange = montarArqs; $('#resBusca').oninput = montarArqs;
  $('#bGerar').onclick = async () => {
    const id = +$('#resArq').value;
    if (!id) return;
    try { await api('resumos', { json: { arquivo_id: id, pedido: $('#resPedido').value } }); $('#resPedido').value = ''; rotas.resumos(); }
    catch (e) { alert(e.message); }
  };
  $('#bUpRes').onclick = () => { if (!$('#resUpMat').value.trim()) { alert('Digite a matéria primeiro.'); $('#resUpMat').focus(); return; } $('#arqRes').click(); };
  $('#arqRes').onchange = async () => {
    const fs = [...$('#arqRes').files]; let ok = 0;
    for (const f of fs) {
      $('#msgUp').textContent = `⏳ Enviando ${f.name}…`;
      const fd = new FormData();
      fd.append('arquivo', f); fd.append('materia', $('#resUpMat').value.trim()); fd.append('tipo', 'Apostila/Livro'); fd.append('origem', 'meu');
      try { const r = await api('arquivos', { method: 'POST', body: fd }); await api('resumos', { json: { arquivo_id: r.id } }); ok++; }
      catch (e) { alert(f.name + ': ' + e.message); }
    }
    $('#msgUp').textContent = `✅ ${ok} PDF(s) na fila.`;
    lerPDFsPendentes?.();
    rotas.resumos();
  };

  // --- estilo
  if ($('#bUsarMeus')) $('#bUsarMeus').onclick = async () => {
    const ids = [...document.querySelectorAll('.meuModelo:checked')].map((c) => +c.value);
    if (!ids.length) return;
    await api('estilo', { json: { estilo_descricao: $('#estDesc').value, estilo_guia: $('#estGuia').value } });
    await api('estilo/modelos/meus', { json: { ids } });
    rotas.resumos();
  };
  const soltar = $('#soltarModelo'), inp = $('#arqModelo');
  soltar.onclick = () => inp.click();
  inp.onchange = () => enviarModelos([...inp.files]);
  soltar.ondragover = (e) => { e.preventDefault(); soltar.classList.add('sobre'); };
  soltar.ondragleave = () => soltar.classList.remove('sobre');
  soltar.ondrop = (e) => { e.preventDefault(); soltar.classList.remove('sobre'); enviarModelos([...e.dataTransfer.files]); };
  $('#bSalvarEstilo').onclick = async () => {
    await api('estilo', { json: { estilo_descricao: $('#estDesc').value, estilo_guia: $('#estGuia').value } });
    $('#msgEstilo').textContent = 'Salvo ✔';
  };
  $('#bAnalisarEstilo').onclick = async (ev) => {
    const b = ev.target; b.disabled = true; b.innerHTML = '<span class="girando">🔍</span> Lendo seus modelos… (pode levar alguns minutos)';
    try {
      await api('estilo', { json: { estilo_descricao: $('#estDesc').value } });
      const r = await api('estilo/analisar', { method: 'POST' });
      $('#estGuia').value = r.guia; $('#estGuia').closest('details').open = true;
      $('#msgEstilo').textContent = '✅ Guia pronto. Leia, ajuste se quiser e salve.';
    } catch (e) { $('#msgEstilo').textContent = '⚠️ ' + e.message; }
    b.disabled = false; b.textContent = '🔍 Ler meus modelos e montar meu guia de estilo';
  };

  // --- IA
  document.querySelectorAll('input[name=prov]').forEach((r) => { r.onchange = () => {
    document.querySelectorAll('.ia-opcao').forEach((l) => l.classList.toggle('sel', l.querySelector('input').checked));
    $('#cfgClaude').hidden = r.value !== 'claude' || !r.checked;
  }; });
  const salvarIA = async () => {
    const prov = document.querySelector('input[name=prov]:checked').value;
    const b = { resumo_provedor: prov, resumo_auto: $('#resAuto').value };
    if (prov === 'claude') { b.claude_chave = $('#claudeChave').value; b.claude_modelo = $('#claudeModelo').value; }
    await api('estilo', { json: b });
  };
  $('#bSalvarIA').onclick = async () => {
    await salvarIA();
    const prov = document.querySelector('input[name=prov]:checked').value;
    $('#msgIA').textContent = prov === 'claude' && !$('#claudeChave').value ? '⚠️ Falta a chave do Claude.' : 'Salvo ✔';
  };
  $('#bTestarClaude').onclick = async () => {
    $('#msgClaude').textContent = '⏳ Testando…';
    try { await salvarIA(); const r = await api('estilo/testar-claude', { method: 'POST' }); $('#msgClaude').textContent = `✅ Funcionando (${r.modelo}). Teste custou ${r.custo}.`; }
    catch (e) { $('#msgClaude').textContent = '⚠️ ' + e.message; }
  };

  desenharResumos(resumos);
  if (resumos.some((r) => r.status === 'fila' || r.status === 'gerando')) {
    _resumoTimer = setInterval(async () => {
      if (!location.hash.startsWith('#/resumos')) { clearInterval(_resumoTimer); return; }
      const l = await api('resumos');
      desenharResumos(l);
      if (!l.some((r) => r.status === 'fila' || r.status === 'gerando')) clearInterval(_resumoTimer);
    }, 5000);
  }
};

function desenharResumos(l) {
  const el = $('#listaResumos');
  if (!el) return;
  el.innerHTML = l.length ? l.map((r) => {
    const [ic, txt] = STATUS_RES[r.status] || ['❔', r.status];
    const min = r.status === 'gerando' && r.inicio_em ? Math.max(0, Math.round((Date.now() - new Date(r.inicio_em.replace(' ', 'T'))) / 6e4)) : null;
    return `<div class="res-item ${r.status}"><div class="res-ic">${ic}</div>
      <div style="flex:1;min-width:0"><b>${esc(r.titulo)}</b> <span class="tag">${esc(r.materia || '')}</span>${r.automatico ? ' <span class="tag" title="Feito sozinho quando o PDF chegou">auto</span>' : ''}
        <div class="dica">${txt}${min !== null ? ` há ${min} min (um PDF grande leva de 2 a 10 min)` : ''}${r.status === 'pronto' ? ` · ${esc(r.modelo || '')} · ${esc(r.custo || '')} · ${fmtData(r.pronto_em)}` : ''}
        ${r.pedido ? ` · pedido: “${esc(r.pedido)}”` : ''}</div>
        ${r.etapa && r.status !== 'erro' ? `<div class="dica" style="${r.etapa.startsWith('⚠️') ? 'color:#e8590c' : ''}">${r.status === 'gerando' ? '⏳ ' : ''}${esc(r.etapa)}</div>` : ''}
        ${r.status === 'erro' ? `<div class="dica" style="color:#e03131">${esc(r.erro || '')}</div>` : ''}</div>
      <div class="linha" style="flex:none">
        ${r.status === 'pronto' ? `<a class="btn pri peq" href="/resumo/${r.id}" target="_blank">📖 Abrir</a><button class="btn peq" onclick="pdfResumo(${r.id})">🖨️ PDF</button>` : ''}
        ${r.status !== 'gerando' ? `<button class="btn peq" title="Fazer de novo (pode pedir um ajuste)" onclick="refazerResumo(${r.id})">🔁</button>` : ''}
        ${r.status !== 'gerando' ? `<button class="btn peq perigo" title="Apagar" onclick="apagarResumo(${r.id})">🗑️</button>` : ''}</div></div>`;
  }).join('') : '<div class="vazio">Nenhum resumo ainda. Escolha um PDF aí em cima e clique em ✨ Gerar resumo.</div>';
}

async function enviarModelos(arquivos) {
  for (const f of arquivos) {
    const fd = new FormData(); fd.append('arquivo', f);
    try { await api('estilo/modelos', { method: 'POST', body: fd }); } catch (e) { alert(f.name + ': ' + e.message); }
  }
  // guarda o que já foi digitado antes de redesenhar
  await api('estilo', { json: { estilo_descricao: $('#estDesc').value, estilo_guia: $('#estGuia').value } });
  rotas.resumos();
}
async function apagarModeloEstilo(id) {
  if (!confirm('Tirar este modelo do seu estilo?')) return;
  await api('estilo/modelos/' + id, { method: 'DELETE' }); rotas.resumos();
}
async function refazerResumo(id) {
  const pedido = prompt('Quer pedir algum ajuste para a nova versão? (opcional)\nEx.: mais curto; mais tabelas; explique melhor a parte de prazos', '');
  if (pedido === null) return;
  try { await api(`resumos/${id}/refazer`, { json: { pedido } }); rotas.resumos(); } catch (e) { alert(e.message); }
}
async function apagarResumo(id) {
  if (!confirm('Apagar este resumo? (o PDF original continua no pendrive)')) return;
  await api('resumos/' + id, { method: 'DELETE' }); rotas.resumos();
}
function pdfResumo(id) {
  const w = window.open('/resumo/' + id, '_blank');
  if (w) w.addEventListener('load', () => setTimeout(() => w.print(), 400));
}
// botão ✨ nas listas de arquivos (Matérias e Meus materiais)
async function resumirArquivo(id, botao) {
  try {
    await api('resumos', { json: { arquivo_id: id } });
    if (botao) { botao.textContent = '⏳'; botao.title = 'Na fila — veja em ✨ Resumos'; botao.disabled = true; }
    if (confirm('Resumo na fila! Ele fica pronto em alguns minutos.\nQuer abrir a aba ✨ Resumos para acompanhar?')) location.hash = '#/resumos';
  } catch (e) { alert(e.message); }
}

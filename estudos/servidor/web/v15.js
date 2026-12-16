// Versão 1.5: aparência personalizável, Google Agenda automático, IA (modelo + teste),
// duração real das aulas e estatísticas do modo análise dos flashcards.

// ---------------- Configurações ----------------
const _configOrig = rotas.config;
rotas.config = async () => {
  await _configOrig();
  const [cfg, tema, goo] = await Promise.all([api('config'), api('tema'), api('google').catch(() => ({}))]);
  // IA: lista de modelos de verdade (da sua chave) + "automático" + teste
  const sel = $('#modelo');
  if (sel) {
    sel.innerHTML = `<option value="auto">✨ Automático (o melhor disponível)</option><option value="${esc(cfg.gemini_modelo)}" selected>${esc(cfg.gemini_modelo)}</option>`;
    sel.insertAdjacentHTML('afterend', '<button class="btn" id="bTestarIA" onclick="testarIA()">🧪 Testar IA</button>');
    $('#cfgMsg').insertAdjacentHTML('afterend', '<p class="dica" id="iaTeste"></p>');
    api('ia/modelos').then((d) => {
      const lista = [...new Set([cfg.gemini_modelo, ...(d.modelos || [])])].filter((m) => m && m !== 'auto');
      sel.innerHTML = `<option value="auto" ${cfg.gemini_modelo === 'auto' ? 'selected' : ''}>✨ Automático (o melhor disponível)</option>` +
        lista.map((m) => `<option ${m === cfg.gemini_modelo ? 'selected' : ''}>${esc(m)}</option>`).join('');
      if (d.online) $('#iaTeste').innerHTML = `${lista.length} modelos disponíveis para a sua chave. Se um modelo for desativado pelo Google, o sistema troca sozinho para outro.`;
    }).catch(() => {});
  }
  const primeiro = app.querySelector('.card');
  primeiro.insertAdjacentHTML('beforebegin', aparenciaHTML(tema));
  primeiro.insertAdjacentHTML('afterend', googleHTML(goo));
  ligarAparencia(tema);
  $('#cfgNome').value = cfg.nome || NOME_PADRAO;
  if (location.hash.includes('aparencia')) $('#cardAparencia').scrollIntoView();
  if (location.hash.includes('google')) $('#cardGoogle').scrollIntoView();
};

async function testarIA() {
  const b = $('#bTestarIA'), out = $('#iaTeste');
  b.disabled = true; out.innerHTML = '<span class="girando">⏳</span> Testando…';
  try {
    if ($('#chave').value.trim()) await api('config', { json: { gemini_chave: $('#chave').value.trim(), gemini_modelo: $('#modelo').value } });
    const r = await api('ia/testar', { method: 'POST' });
    out.innerHTML = `<span class="ia-ok">✔ A IA está funcionando</span> — modelo <b>${esc(r.modelo)}</b>, respondeu em ${(r.ms / 1000).toFixed(1)} s.`;
    const sel = $('#modelo');
    if (sel && sel.value !== 'auto' && r.modelo && sel.value !== r.modelo) {
      if (![...sel.options].some((o) => o.value === r.modelo)) sel.insertAdjacentHTML('beforeend', `<option>${esc(r.modelo)}</option>`);
      sel.value = r.modelo;
      out.innerHTML += ' (o modelo escolhido não estava disponível: troquei para este)';
    }
  } catch (e) {
    out.innerHTML = `<span class="ia-erro">✘ ${esc(e.message)}</span>`;
  } finally { b.disabled = false; }
}

// ---------------- Aparência ----------------
function aparenciaHTML({ tema: t = {}, cursos = [] }) {
  return `<div class="card" id="cardAparencia"><h2>🎨 Aparência</h2>
  <div class="linha" style="max-width:520px"><label class="dica" style="flex:none">👋 Seu nome</label><input type="text" id="cfgNome" maxlength="40" placeholder="Como devo te chamar?"><button class="btn" onclick="api('config',{json:{nome:$('#cfgNome').value}}).then(()=>{$('#cfgNomeMsg').textContent='✔';saudar()})">Salvar</button><span class="dica" id="cfgNomeMsg"></span></div>
  <p class="dica">Escolha as cores, o fundo e o jeito do sistema. A mudança aparece na hora; clique em <b>Salvar</b> para guardar no pendrive.</p>
  <div class="tema-presets">${Object.entries(TEMAS_PRONTOS).map(([k, p]) => `<button class="tema-preset ${(t.preset || 'indigo') === k && !t.pri ? 'ativo' : ''}" data-preset="${k}"><i style="background:linear-gradient(135deg,${p.g.join(',')})"></i><span>${p.nome}</span></button>`).join('')}</div>
  <div class="duas">
    <div>
      <h3>Cores</h3>
      <div class="tema-cores">
        <label>Principal<input type="color" id="tPri" value="${t.pri || TEMAS_PRONTOS[t.preset || 'indigo'].pri}"></label>
        <label>Degradê 1<input type="color" id="tG1" value="${t.g1 || TEMAS_PRONTOS[t.preset || 'indigo'].g[0]}"></label>
        <label>Degradê 2<input type="color" id="tG2" value="${t.g2 || TEMAS_PRONTOS[t.preset || 'indigo'].g[1]}"></label>
        <label>Degradê 3<input type="color" id="tG3" value="${t.g3 || TEMAS_PRONTOS[t.preset || 'indigo'].g[2]}"></label>
      </div>
      <h3>Modo</h3>
      <div class="linha"><select id="tModo" style="max-width:220px">
        <option value="auto" ${(t.modo || 'auto') === 'auto' ? 'selected' : ''}>🖥️ Igual ao computador</option>
        <option value="claro" ${t.modo === 'claro' ? 'selected' : ''}>☀️ Claro</option>
        <option value="escuro" ${t.modo === 'escuro' ? 'selected' : ''}>🌙 Escuro</option></select></div>
      <h3>Letra e cantos</h3>
      <div class="linha"><label class="dica">Tamanho da letra <input type="range" id="tFonte" min="13" max="19" value="${t.fonte || 15}"></label>
      <label class="dica">Cantos arredondados <input type="range" id="tRaio" min="2" max="22" value="${t.raio ?? 12}"></label></div>
      <h3>Cor do curso</h3>
      <label class="chip" style="display:inline-flex"><input type="checkbox" id="tSeguir" ${t.seguirCurso ? 'checked' : ''}> Usar a cor do curso que estou fazendo</label>
      <div class="linha" style="margin-top:8px"><select id="tCurso" style="max-width:280px"><option value="">— escolha o curso —</option>${cursos.map((c) => `<option value="${c.id}" ${String(t.cursoAtivo) === String(c.id) ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select>
      <input type="color" id="tCorCurso" value="${(cursos.find((c) => String(c.id) === String(t.cursoAtivo)) || {}).cor || '#3b5bdb'}" title="Cor deste curso"></div>
      <p class="dica">Cada curso pode ter a sua cor (também em <a href="#/cursos">Cursos</a>, na bolinha colorida).</p>
    </div>
    <div>
      <h3>Fundo</h3>
      <div class="linha"><select id="tFundo" style="max-width:260px">
        <option value="" ${!t.fundo ? 'selected' : ''}>Padrão</option>
        <option value="tema" ${t.fundo === 'tema' ? 'selected' : ''}>Suave, nas cores do tema</option>
        <option value="gradiente" ${t.fundo === 'gradiente' ? 'selected' : ''}>Degradê pronto</option>
        <option value="cor" ${t.fundo === 'cor' ? 'selected' : ''}>Uma cor</option>
        <option value="imagem" ${t.fundo === 'imagem' ? 'selected' : ''}>Minha imagem</option></select>
        <input type="color" id="tFundoCor" value="${t.fundoCor || '#eef2ff'}" ${t.fundo === 'cor' ? '' : 'hidden'}></div>
      <div class="tema-fundos" id="tFundos" ${t.fundo === 'gradiente' ? '' : 'hidden'}>${Object.entries(FUNDOS_PRONTOS).map(([k, g]) => `<button class="tema-fundo ${t.fundoGrad === k ? 'ativo' : ''}" data-grad="${k}" title="${k}" style="background:${g}"></button>`).join('')}</div>
      <div id="tImgBox" ${t.fundo === 'imagem' ? '' : 'hidden'}><input type="file" id="tImg" accept="image/*"><p class="dica">A imagem é reduzida e guardada no pendrive.</p></div>
      <label class="chip" style="display:inline-flex;margin-top:6px"><input type="checkbox" id="tVidro" ${t.vidro === false ? '' : 'checked'}> Cartões translúcidos sobre o fundo</label>
      <h3>Prévia</h3>
      <div class="tema-previa"><div class="mini-hero">📚 Estudos Pendrive</div>
        <div class="card" style="margin:10px 0 0"><b>Cartão</b> <span class="tag">tag</span> <button class="btn pri peq">Botão</button> <a href="#/config">link</a></div></div>
    </div>
  </div>
  <p class="linha" style="margin-top:14px"><button class="btn pri" id="tSalvar">💾 Salvar aparência</button><button class="btn" id="tPadrao">↺ Voltar ao padrão</button><span class="dica" id="tMsg"></span></p>
  </div>`;
}

function ligarAparencia({ tema: t0 = {}, cursos = [] }) {
  let t = { ...t0 };
  const ler = () => {
    t.pri = $('#tPri').value; t.g1 = $('#tG1').value; t.g2 = $('#tG2').value; t.g3 = $('#tG3').value;
    t.modo = $('#tModo').value; t.fonte = +$('#tFonte').value; t.raio = +$('#tRaio').value;
    t.fundo = $('#tFundo').value; t.fundoCor = $('#tFundoCor').value; t.vidro = $('#tVidro').checked;
    t.seguirCurso = $('#tSeguir').checked; t.cursoAtivo = $('#tCurso').value;
    $('#tFundoCor').hidden = t.fundo !== 'cor'; $('#tFundos').hidden = t.fundo !== 'gradiente'; $('#tImgBox').hidden = t.fundo !== 'imagem';
    if (t.fundo === 'gradiente' && !t.fundoGrad) t.fundoGrad = 'aurora';
    aplicarTema(t);
  };
  app.querySelectorAll('#cardAparencia input, #cardAparencia select').forEach((el) => { if (el.id !== 'tImg' && el.id !== 'tCorCurso') el.addEventListener('input', ler); });
  app.querySelectorAll('.tema-preset').forEach((b) => b.onclick = () => {
    const p = TEMAS_PRONTOS[b.dataset.preset];
    t.preset = b.dataset.preset;
    $('#tPri').value = p.pri; $('#tG1').value = p.g[0]; $('#tG2').value = p.g[1]; $('#tG3').value = p.g[2];
    app.querySelectorAll('.tema-preset').forEach((x) => x.classList.toggle('ativo', x === b));
    ler();
  });
  app.querySelectorAll('.tema-fundo').forEach((b) => b.onclick = () => {
    t.fundoGrad = b.dataset.grad;
    app.querySelectorAll('.tema-fundo').forEach((x) => x.classList.toggle('ativo', x === b));
    ler();
  });
  $('#tImg').onchange = async () => {
    const f = $('#tImg').files[0];
    if (!f) return;
    $('#tMsg').textContent = 'Preparando a imagem…';
    t.fundoImg = await reduzirImagem(f, 1920, 0.82);
    $('#tMsg').textContent = '';
    ler();
  };
  $('#tCurso').onchange = () => {
    const c = cursos.find((x) => String(x.id) === $('#tCurso').value);
    if (c?.cor) $('#tCorCurso').value = c.cor;
    ler();
  };
  $('#tCorCurso').oninput = async () => {
    const id = $('#tCurso').value;
    if (!id) { $('#tMsg').textContent = 'Escolha o curso primeiro.'; return; }
    coresCursos[id] = $('#tCorCurso').value;
    const c = cursos.find((x) => String(x.id) === id); if (c) c.cor = $('#tCorCurso').value;
    $('#tSeguir').checked = true;
    ler();
  };
  $('#tCorCurso').onchange = () => { const id = $('#tCurso').value; if (id) api(`cursos/${id}/cor`, { json: { cor: $('#tCorCurso').value } }); };
  $('#tSalvar').onclick = async () => {
    ler();
    try { await salvarTema(t); $('#tMsg').innerHTML = '<span class="ia-ok">✔ Aparência salva!</span>'; } catch (e) { $('#tMsg').textContent = '✘ ' + e.message; }
  };
  $('#tPadrao').onclick = async () => { t = {}; await salvarTema({}); rotas.config(); };
}

function reduzirImagem(arquivo, maxLado, qualidade) {
  return new Promise((ok, falhou) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxLado / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      ok(c.toDataURL('image/jpeg', qualidade));
    };
    img.onerror = () => falhou(new Error('imagem inválida'));
    img.src = URL.createObjectURL(arquivo);
  });
}

// ---------------- Google Agenda automático ----------------
function googleHTML(g = {}) {
  const o = g.opcoes || {};
  const ult = g.ultima ? JSON.parse(g.ultima) : null;
  const porta = location.port || '8765';
  return `<div class="card" id="cardGoogle"><h2>📆 Google Agenda — automático</h2>
  ${g.conectado ? `<p><span class="ia-ok">✔ Conectado</span>${g.conta ? ` à conta <b>${esc(g.conta)}</b>` : ''}. A agenda <b>"Estudos (pendrive)"</b> tem ${g.eventos || 0} eventos e se atualiza sozinha.
    ${ult ? `<br><span class="dica">Última sincronização: ${esc(ult.quando)} — ${ult.criados} novos, ${ult.atualizados} atualizados, ${ult.apagados} removidos${ult.erro ? ` · <span class="ia-erro">${esc(ult.erro)}</span>` : ''}</span>` : ''}</p>
    <p class="linha"><button class="btn pri" onclick="sincronizarGoogle(this)">🔄 Sincronizar agora</button><a class="btn" href="https://calendar.google.com" target="_blank">Abrir Google Agenda ↗</a><button class="btn perigo" onclick="desconectarGoogle()">Desconectar</button><span class="dica" id="gSyncMsg"></span></p>` :
  `<p class="dica">Coloca as <b>datas do edital</b>, as <b>aulas de cada dia do cronograma</b> (com a duração real) e as <b>revisões</b> numa agenda própria no seu Google Agenda, e mantém tudo atualizado sozinho. Precisa de internet só na hora de sincronizar. Configure uma vez (uns 5 minutos):</p>
  <details ${g.client_id ? '' : 'open'}><summary><b>Como configurar (passo a passo)</b></summary><ol class="passos">
    <li>Abra <a href="https://console.cloud.google.com/projectcreate" target="_blank">console.cloud.google.com</a> com sua conta Google e crie um projeto chamado <b>Estudos</b>.</li>
    <li>Ative a API: <a href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com" target="_blank">Google Calendar API</a> → <b>Ativar</b>.</li>
    <li>Em <a href="https://console.cloud.google.com/auth/overview" target="_blank">Google Auth Platform</a> → <b>Começar</b>: nome do app "Estudos", seu e-mail, público <b>Externo</b>. Depois em <b>Clientes</b> → <b>Criar cliente</b> → tipo <b>App para computador</b> → Criar. Copie o <b>ID do cliente</b> e a <b>Chave secreta</b> e cole abaixo.</li>
    <li>Em <b>Público-alvo</b>, clique em <b>Publicar app</b> (senão o Google desconecta a cada 7 dias). Na hora de entrar vai aparecer "o Google não verificou este app": é o seu próprio app, clique em <b>Avançado → Acessar Estudos</b>.</li>
    <li>Clique em <b>Conectar Google Agenda</b> e permita o acesso.</li></ol></details>
  <div class="linha" style="margin-top:8px"><input type="text" id="gCli" placeholder="ID do cliente (…apps.googleusercontent.com)" value="${esc(g.client_id || '')}">
    <input type="password" id="gSec" placeholder="${g.tem_segredo ? 'Chave secreta já salva' : 'Chave secreta do cliente'}"></div>
  <p class="linha"><button class="btn pri" onclick="conectarGoogle()">🔗 Conectar Google Agenda</button><span class="dica" id="gMsg"></span></p>
  <p class="dica">O sistema precisa estar aberto em <code>http://127.0.0.1:${porta}</code> ou <code>localhost:${porta}</code> na hora de conectar.</p>`}
  <h3>O que vai para a agenda</h3>
  <div class="linha">
    <label class="chip"><input type="checkbox" id="gEd" ${o.edital !== false ? 'checked' : ''}> 📋 Datas do edital</label>
    <label class="chip"><input type="checkbox" id="gPl" ${o.plano !== false ? 'checked' : ''}> 📚 Aulas do cronograma</label>
    <label class="chip"><input type="checkbox" id="gRv" ${o.revisoes !== false ? 'checked' : ''}> 🔁 Revisões</label>
    <label class="chip"><input type="checkbox" id="gAuto" ${o.auto !== false ? 'checked' : ''}> Sincronizar sozinho</label></div>
  <div class="linha" style="margin-top:8px"><label class="dica">Horário de estudo (aulas e revisões entram nesse horário, com a duração das aulas; vazio = dia inteiro)
    <input type="time" id="gHora" value="${esc(o.horario || '')}" style="max-width:130px"></label>
    <label class="dica">Aviso das datas do edital <select id="gLem" style="max-width:200px">${[[0, 'sem aviso'], [1, '1 dia antes'], [2, '2 dias antes'], [7, '1 semana antes']].map(([v, n]) => `<option value="${v}" ${(o.lembrete ?? 1) === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <button class="btn" onclick="salvarOpcoesGoogle()">Salvar opções</button><span class="dica" id="gOpMsg"></span></div>
  </div>`;
}
async function salvarOpcoesGoogle() {
  const opcoes = { edital: $('#gEd').checked, plano: $('#gPl').checked, revisoes: $('#gRv').checked, auto: $('#gAuto').checked, horario: $('#gHora').value, lembrete: +$('#gLem').value };
  try { await api('google', { json: { opcoes } }); $('#gOpMsg').innerHTML = '<span class="ia-ok">✔ Salvo</span>'; } catch (e) { $('#gOpMsg').textContent = '✘ ' + e.message; }
}
async function conectarGoogle() {
  const cli = $('#gCli').value.trim();
  if (!/apps\.googleusercontent\.com$/.test(cli)) { $('#gMsg').innerHTML = '<span class="ia-erro">Cole o ID do cliente (termina em .apps.googleusercontent.com).</span>'; return; }
  await api('google', { json: { client_id: cli, client_secret: $('#gSec').value.trim() } });
  await salvarOpcoesGoogle();
  const r = await api('google/conectar', { method: 'POST' });
  const jan = window.open(r.url, '_blank');
  $('#gMsg').innerHTML = '<span class="girando">⏳</span> Termine o login na aba do Google…';
  const t = setInterval(async () => {
    const g = await api('google').catch(() => ({}));
    if (g.conectado) { clearInterval(t); jan?.close?.(); rotas.config(); location.hash = '#/config/google'; }
  }, 2500);
  setTimeout(() => clearInterval(t), 5 * 60e3);
}
async function sincronizarGoogle(b) {
  b.disabled = true; $('#gSyncMsg').innerHTML = '<span class="girando">⏳</span> Sincronizando…';
  try {
    const r = await api('google/sincronizar', { method: 'POST' });
    $('#gSyncMsg').innerHTML = `<span class="ia-ok">✔ ${r.Criados} novos, ${r.Atualizados} atualizados, ${r.Apagados} removidos</span>${r.Erros ? ` · ${r.Erros} erros: ${esc(r.Erro)}` : ''}`;
  } catch (e) { $('#gSyncMsg').innerHTML = `<span class="ia-erro">✘ ${esc(e.message)}</span>`; }
  b.disabled = false;
}
async function desconectarGoogle() {
  if (!confirm('Desconectar o Google Agenda? A agenda "Estudos (pendrive)" continua lá, mas para de ser atualizada.')) return;
  await api('google/desconectar', { method: 'POST' });
  rotas.config();
}

// Agenda: mostra o status do Google automático no topo
const _agendaOrig = rotas.agenda;
rotas.agenda = async (editalId) => {
  await _agendaOrig(editalId);
  const g = await api('google').catch(() => null);
  if (!g) return;
  app.querySelector('h1')?.insertAdjacentHTML('afterend', g.conectado
    ? `<div class="card" style="border-left:4px solid var(--ok)"><b>✔ Google Agenda automático ligado</b> — edital, aulas do cronograma e revisões já vão sozinhos para a agenda "Estudos (pendrive)" (${g.eventos} eventos). <a href="#/config/google">opções</a> · <a href="#" onclick="event.preventDefault();api('google/sincronizar',{method:'POST'}).then(()=>rotas.agenda())">sincronizar agora</a></div>`
    : `<div class="card" style="border-left:4px solid var(--pri)">💡 <b>Quer que vá sozinho?</b> Conecte o Google Agenda uma vez em <a href="#/config/google">Configurações → Google Agenda</a>: edital, aulas do dia (com horário e duração) e revisões ficam sempre atualizados. Ou use o arquivo abaixo.</div>`);
};

// ---------------- Cursos: cor de cada curso e duração real ----------------
const _cursosOrig15 = rotas.cursos;
rotas.cursos = async (id) => {
  await _cursosOrig15(id);
  const { tema: t = {}, cursos } = await api('tema');
  if (id) {
    const pl = await api(`cursos/${id}/plano`).catch(() => null);
    if (pl && pl.total) {
      const medidas = pl.aulas_medidas || 0;
      app.querySelector('.card')?.insertAdjacentHTML('beforeend', `<p class="dica" style="margin:10px 0 0">⏱ <b>${medidas} de ${pl.total}</b> aulas com a duração real do vídeo${medidas < pl.total ? ` — as outras usam a média das aulas medidas da mesma matéria. Para completar: na extensão, aba <b>Curso</b>, clique em <b>🔁 Rever o que falta</b> (abre só as aulas sem duração ou sem PDF).` : '.'}</p>`);
    }
    return;
  }
  app.querySelectorAll('.lista-mat .card').forEach((c) => {
    const cid = +(c.getAttribute('onclick') || '').match(/#\/cursos\/(\d+)/)?.[1];
    const cu = cursos.find((x) => x.id === cid);
    if (!cu) return;
    if (cu.cor) c.style.borderTop = `5px solid ${cu.cor}`;
    const ativo = t.seguirCurso && String(t.cursoAtivo) === String(cid);
    c.querySelector('h2')?.insertAdjacentHTML('afterbegin', `<input type="color" class="curso-cor" value="${cu.cor || '#3b5bdb'}" title="Cor do curso" onclick="event.stopPropagation()" onchange="corDoCurso(${cid}, this.value)"> `);
    c.insertAdjacentHTML('beforeend', `<p style="margin:8px 0 0"><button class="btn peq ${ativo ? 'pri' : ''}" onclick="event.stopPropagation();usarTemaCurso(${cid})">${ativo ? '🎨 Tema deste curso (ativo)' : '🎨 Usar a cor deste curso no sistema'}</button></p>`);
  });
};
async function corDoCurso(id, cor) {
  await api(`cursos/${id}/cor`, { json: { cor } });
  coresCursos[String(id)] = cor;
  aplicarTema();
  rotas.cursos();
}
async function usarTemaCurso(id) {
  const t = { ...temaAtual, seguirCurso: true, cursoAtivo: String(id) };
  if (!coresCursos[String(id)]) { coresCursos[String(id)] = '#3b5bdb'; await api(`cursos/${id}/cor`, { json: { cor: '#3b5bdb' } }); }
  await salvarTema(t);
  rotas.cursos();
}

// ---------------- Flashcards: o que você estudou no Prodez (modo análise) ----------------
const _flashOrig = rotas.flashcards;
rotas.flashcards = async (modo, materia) => {
  await _flashOrig(modo, materia);
  if (modo) return;
  const e = await api('flashcards/estudo?dias=30').catch(() => null);
  const alvo = $('#resumoCards');
  if (!e || !alvo) return;
  if (!e.total) {
    alvo.insertAdjacentHTML('afterend', `<div class="card"><h2>🔬 Estudados no Prodez</h2><p class="dica">Ligue o <b>Modo análise</b> na extensão (aba <b>Curso</b> → Flashcards do Prodez) e estude os flashcards normalmente no site: cada card, a sua resposta e se acertou ficam anotados aqui, e os cards entram na sua revisão espaçada.</p></div>`);
    return;
  }
  const pct = e.pct ?? 0;
  alvo.insertAdjacentHTML('afterend', `<div class="card"><h2>🔬 Estudados no Prodez <span class="dica">(últimos 30 dias)</span></h2>
    <div class="grade">
      <div class="kpi"><div class="rot">Cards estudados</div><div class="val">${e.total}</div><div class="sub">${e.hoje} hoje</div></div>
      <div class="kpi ok"><div class="rot">Acertos</div><div class="val">${e.acertos}</div><div class="sub">${pct}% de acerto</div></div>
      <div class="kpi erro"><div class="rot">Erros</div><div class="val">${e.erros}</div><div class="sub">${e.so_vistos} só vistos</div></div>
    </div>
    ${e.por_assunto?.length ? `<h3>Por assunto</h3>${e.por_assunto.slice(0, 10).map((a) => { const t = a.acertos + a.erros; const p = t ? Math.round(100 * a.acertos / t) : 0; return `<div class="barra"><span title="${esc(a.materia)}">${esc(a.assunto)}</span><div class="trilho"><div class="enc" style="width:${p}%;background:${cor(p)}"></div></div><span class="num">${t ? p + '%' : '—'}</span></div>`; }).join('')}` : ''}
    ${e.mais_errados?.length ? `<h3>Os que você mais erra</h3><table class="tabela">${e.mais_errados.slice(0, 8).map((c) => `<tr><td>${esc(c.frente).slice(0, 160)}</td><td class="dica">${esc(c.verso).slice(0, 120)}</td><td><span class="tag t-dif">${c.erros}× errado</span></td></tr>`).join('')}</table>` : ''}
  </div>`);
};

// ---------------- saudação com o seu nome ----------------
const NOME_PADRAO = 'Vinícius';
async function saudar() {
  const cfg = await api('config').catch(() => ({}));
  const nome = (cfg.nome || NOME_PADRAO).trim();
  const h = new Date().getHours();
  const oi = h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const el = app.querySelector('h1');
  if (el && location.hash.replace(/^#\/?/, '').split('/')[0] in { '': 1, painel: 1 }) el.innerHTML = `${oi}, ${esc(nome)}! 👋 <small class="dica" style="font-size:14px;font-weight:500">vamos estudar?</small>`;
  const logo = $('.logo small'); if (logo) logo.textContent = 'Pendrive de ' + nome;
}
const _painelSaud = rotas.painel;
rotas.painel = async () => { await _painelSaud(); saudar(); };

// ---------------- Início (fica no fim: todas as abas já registradas) ----------------
verificar(); setInterval(verificar, 15000);
nivelNoMenu(); setInterval(nivelNoMenu, 120000);
saudar();

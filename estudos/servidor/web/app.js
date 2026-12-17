// Estudos Pendrive — interface (sem dependências, funciona offline)
const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const js = (v) => esc(JSON.stringify(String(v ?? ''))); // valor seguro dentro de onclick="..."
const url = (caminho) => '/arquivos/' + caminho.split('/').map(enc).join('/');

async function api(caminho, opcoes = {}) {
  if (opcoes.json !== undefined) {
    opcoes.method = opcoes.method || 'POST';
    opcoes.headers = { 'Content-Type': 'application/json' };
    opcoes.body = JSON.stringify(opcoes.json);
  }
  const r = await fetch('/api/' + caminho, opcoes);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Erro ' + r.status);
  return d;
}

const fmtMin = (m) => {
  if (m == null) return '—';
  const h = Math.floor(m / 60), mm = m % 60;
  return h ? `${h}h${String(mm).padStart(2, '0')}` : `${mm}min`;
};
const fmtData = (s) => s ? new Date(s.replace(' ', 'T')).toLocaleDateString('pt-BR') : '';
const fmtTam = (b) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round((b || 0) / 1e3) + ' KB';
const cor = (p) => p >= 80 ? 'var(--ok)' : p >= 60 ? 'var(--alerta)' : 'var(--erro)';
const tipoIcone = (t) => ({ 'Apresentação': '📊', 'Exercícios': '📝', 'Mapa mental': '🧠', 'Resumo': '📋', 'Lei seca': '⚖️', 'Apostila/Livro': '📚', 'Provas anteriores': '🗂️', 'Anotação': '🗒️' }[t] || '📄');

const fmtHoras = (m) => m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m || 0}min`;
const fmtSeg = (s) => { s = Math.round(s || 0); return s >= 3600 ? `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtDiaCurto = (d) => new Date(d + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });

function abrirModal(html) { $('#modal-corpo').innerHTML = html; $('#modal').hidden = false; }
function fecharModal() { $('#modal').hidden = true; $('#modal-corpo').innerHTML = ''; }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') fecharModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharModal(); });

function abrirArquivo(caminho, nome) {
  const ext = caminho.split('.').pop().toLowerCase();
  const u = url(caminho);
  let corpo;
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) corpo = `<img src="${u}" style="max-width:100%">`;
  else if (['pdf', 'txt', 'html', 'htm'].includes(ext)) corpo = `<iframe class="visualizador" src="${u}"></iframe>`;
  else corpo = `<p>Este tipo de arquivo não abre aqui dentro.</p>`;
  abrirModal(`<h2>${esc(nome)}</h2>${corpo}<p class="linha" style="margin-top:10px">
    <a class="btn" href="${u}" target="_blank">Abrir em nova aba</a>
    <a class="btn" href="${u}" download>Baixar</a></p>`);
}

function tocarVideo(caminho, titulo) {
  abrirModal(`<h2>${esc(titulo)}</h2><video src="${url(caminho)}" controls autoplay></video>
    <p class="dica">Dica: use as teclas ← → para voltar/avançar e ajuste a velocidade com o botão direito do mouse no vídeo.</p>`);
}

// ---------------- Rotas ----------------
const rotas = {};
async function navegar() {
  const [, rota = 'painel', ...resto] = location.hash.split('/');
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('ativo', a.dataset.r === rota));
  app.innerHTML = '<p class="dica">Carregando…</p>';
  try { await (rotas[rota] || rotas.painel)(...resto.map(decodeURIComponent)); }
  catch (e) { app.innerHTML = `<div class="aviso">Erro: ${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', () => { navegar(); if (typeof atualizarContadores === 'function') atualizarContadores(); });

// ---------------- Painel ----------------
rotas.painel = async () => {
  const [p, h, cr, planos] = await Promise.all([api('painel'), api('hoje'), api('sessoes/resumo'), api('plano')]);
  h.planos = planos;
  const a = p.atual || {};
  const resolvidas = a.questoes ?? ((a.acertos ?? 0) + (a.erros ?? 0) || null);
  const taxa = a.acertos != null && resolvidas ? Math.round((a.acertos / resolvidas) * 100) : null;
  const hist = [...(p.historico || [])].reverse().slice(-30);
  const maxMin = Math.max(1, ...hist.map((h) => h.tempo_hoje_min || 0));

  app.innerHTML = `
  <h1>Painel de estudos</h1>
  ${!p.atual ? `<div class="aviso">Ainda não há dados da plataforma. Entre no Prodez Concursos com a extensão instalada e clique em <b>Capturar painel</b>. Veja <a href="#/config">Configurações → Como usar</a>.</div>` :
    `<p class="dica">Última leitura da plataforma: ${esc(a.capturado_em)}</p>`}
  ${cardHoje(h)}
  <div class="grade">
    <div class="card kpi"><div class="rot">⏱️ Estudo hoje</div><div class="val">${fmtMin(a.tempo_hoje_min)}</div></div>
    <div class="card kpi"><div class="rot">⌛ Tempo total</div><div class="val">${fmtMin(a.tempo_total_min)}</div></div>
    <div class="card kpi"><div class="rot">🔥 Sequência</div><div class="val">${a.sequencia ?? '—'}</div><div class="sub">dias seguidos</div></div>
    <div class="card kpi"><div class="rot">✍️ Questões resolvidas</div><div class="val">${resolvidas ?? '—'}</div></div>
    <div class="card kpi ok"><div class="rot">✅ Acertos</div><div class="val">${a.acertos ?? '—'}</div><div class="sub">${taxa != null ? taxa + '% de acerto' : ''}</div></div>
    <div class="card kpi erro"><div class="rot">❌ Erros</div><div class="val">${a.erros ?? '—'}</div><div class="sub">${taxa != null ? 100 - taxa + '% de erro' : ''}</div></div>
    <div class="card kpi"><div class="rot">🎓 Aulas hoje</div><div class="val">${p.aulas_hoje}</div><div class="sub">marcadas como estudadas</div></div>
    <div class="card kpi"><div class="rot">📁 No pendrive</div><div class="val">${p.total_arquivos}</div><div class="sub">arquivos · ${p.total_videos} vídeos</div></div>
  </div>
  <div class="duas">
    <div class="card"><h2>Desempenho por matéria</h2>
      ${p.materias.length ? p.materias.map((m) => `
        <div class="barra"><span title="${esc(m.materia)}">${esc(m.materia)}</span>
        <div class="trilho"><div class="enc" style="width:${m.percentual || 0}%;background:${cor(m.percentual)}"></div></div>
        <span class="num">${m.percentual != null ? Math.round(m.percentual) + '%' : '—'}</span></div>`).join('') : '<div class="vazio">Sem dados ainda</div>'}
    </div>
    <div class="card"><h2>🎯 Tópicos para focar (onde você mais erra)</h2>
      ${p.topicos.length ? `<table class="tabela"><tr><th>Assunto</th><th>Acertos</th><th>Erros</th><th>Acerto</th></tr>
        ${p.topicos.map((t) => `<tr><td>${esc(t.topico)}${t.materia ? `<div class="dica">${esc(t.materia)}</div>` : ''}</td><td style="color:var(--ok)">${t.acertos ?? '—'}</td><td><b style="color:var(--erro)">${t.erros ?? '—'}</b></td>
        <td>${t.percentual != null ? Math.round(t.percentual) + '%' : '—'}</td></tr>`).join('')}</table>` : '<div class="vazio">Sem dados ainda</div>'}
    </div>
  </div>
  <div class="card"><h2>Tempo de estudo por dia (últimos ${hist.length || 0} dias com leitura)</h2>
    ${hist.length ? `<div class="sparks">${hist.map((h) => `<div title="${fmtData(h.data)}: ${fmtMin(h.tempo_hoje_min)}" style="height:${((h.tempo_hoje_min || 0) / maxMin) * 100}%"></div>`).join('')}</div>` : '<div class="vazio">O gráfico aparece conforme você captura o painel em dias diferentes.</div>'}
  </div>
  ${cardCronometro(cr)}`;
};

function cardHoje(h) {
  const dias = (d) => Math.round((new Date(d + 'T00:00') - new Date(new Date().toLocaleDateString('sv') + 'T00:00')) / 864e5);
  const meta = h.meta ? Math.min(100, Math.round((h.minutos / h.meta) * 100)) : null;
  return `<div class="card"><h2>📌 Para hoje</h2>
  <div class="hoje-grade">
    <a href="#/revisoes" class="${h.revisoes ? 'alerta' : ''}"><div class="n">${h.revisoes}</div><div class="dica">🔁 aulas para revisar</div></a>
    <a href="#/flashcards" class="${h.flashcards ? 'alerta' : ''}"><div class="n">${h.flashcards}</div><div class="dica">🃏 flashcards do dia</div></a>
    <a href="#/revisoes" class="${h.sugestoes ? 'alerta' : ''}"><div class="n">${h.sugestoes}</div><div class="dica">🧠 assuntos antigos ou difíceis</div></a>
    <a href="#/questoes/__todas/erradas"><div class="n">${h.questoes_erradas}</div><div class="dica">✍️ questões para refazer</div></a>
    <a href="javascript:void 0" onclick="$('#crMat').focus()"><div class="n">${fmtMin(h.minutos)}</div><div class="dica">🍅 no cronômetro${meta != null ? ` · ${meta}% da meta` : ''}</div>
      ${meta != null ? `<div class="progresso"><div style="width:${meta}%"></div></div>` : ''}</a>
  </div>
  ${(h.planos || []).map(planoResumoHTML).join('')}
  ${h.eventos.length ? `<div style="margin-top:14px">
    <div>${h.eventos.length ? `<h3>📜 Próximas datas do edital</h3><table class="tabela">${h.eventos.map((e) => `<tr><td>${esc(e.evento)}<div class="dica">${esc(e.concurso)}</div></td>
      <td class="dica">${fmtData(e.data)}</td><td class="contagem">${dias(e.data) === 0 ? 'hoje' : dias(e.data) + ' dias'}</td></tr>`).join('')}</table>` : ''}</div>
  </div>` : ''}</div>`;
}

// resumo do curso: % concluído, aulas de hoje + acumuladas, horas da semana e do curso
function planoResumoHTML(pl, noCurso) {
  const lista = pl.para_hoje.slice(0, 8);
  return `<div class="plano">
    <div class="linha" style="justify-content:space-between"><h3 style="margin:0">🎓 ${esc(pl.nome)} <span style="color:var(--ok)">${pl.pct}% concluído</span></h3>${noCurso ? '' : `<a class="btn peq" href="#/cursos/${pl.curso_id}">Abrir curso</a>`}</div>
    <div class="barra" style="grid-template-columns:1fr 70px"><div class="trilho"><div class="enc" style="width:${pl.pct}%;background:var(--ok)"></div></div><span class="num">${pl.pct}%</span></div>
    <div class="hoje-grade">
      <div class="${pl.atrasadas_qtd ? 'alerta' : ''}"><div class="n">${pl.hoje_qtd + pl.atrasadas_qtd}</div><div class="dica">aulas para hoje${pl.atrasadas_qtd ? ` (${pl.hoje_qtd} do dia + <b style="color:var(--erro)">${pl.atrasadas_qtd} acumuladas</b>)` : ''} · ~${fmtHoras(pl.para_hoje_min)}</div></div>
      <div><div class="n">${fmtHoras(pl.semana_min_com_atraso)}</div><div class="dica">faltam na semana ${pl.semana_atual > 0 ? pl.semana_atual : ''} (${pl.semana.restantes} aulas${pl.semana_min_com_atraso > pl.semana.minutos_restantes ? ' + atrasadas' : ''})</div></div>
      <div><div class="n">${fmtHoras(pl.min_restantes)}</div><div class="dica">faltam no curso (${pl.restantes} de ${pl.total} aulas)</div></div>
      <div><div class="n" style="font-size:18px">${pl.fim_no_ritmo ? fmtData(pl.fim_no_ritmo) : '—'}</div><div class="dica">término no seu ritmo${pl.fim_cronograma ? ` · cronograma: ${fmtData(pl.fim_cronograma)}` : ''}</div></div>
    </div>
    ${lista.length ? `<table class="tabela" style="margin-top:8px">${lista.map((a) => `<tr><td>${a.atrasada ? '<span class="tag t-dif">acumulada</span>' : '<span class="tag">hoje</span>'}</td>
      <td><b>${esc(a.materia)}</b> · ${esc(a.titulo)}</td><td class="dica">S${a.semana} ${esc(a.dia)}</td><td class="dica">~${fmtHoras(a.minutos)}</td></tr>`).join('')}
      ${pl.para_hoje.length > lista.length ? `<tr><td colspan="4" class="dica">+ ${pl.para_hoje.length - lista.length} aula(s)${noCurso ? ' — veja nas semanas abaixo' : ` — <a href="#/cursos/${pl.curso_id}">ver no curso</a>`}</td></tr>` : ''}</table>`
      : `<p class="dica">✅ Nada pendente para hoje neste curso.</p>`}
  </div>`;
}

function cardCronometro(cr) {
  if (!cr.dias.length) return `<div class="card"><h2>🍅 Cronômetro de estudo</h2><div class="vazio">Use o cronômetro na barra lateral (escolha a matéria e clique em <b>Começar</b>). Seu tempo por dia e por matéria aparece aqui.</div></div>`;
  const mapa = Object.fromEntries(cr.dias.map((d) => [d.data, d.minutos]));
  const ult = [...Array(30)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 29 + i); const k = d.toLocaleDateString('sv'); return [k, mapa[k] || 0]; });
  const max = Math.max(1, cr.meta || 0, ...ult.map((x) => x[1]));
  const maxMat = Math.max(1, ...cr.materias.map((m) => m.minutos));
  return `<div class="duas"><div class="card"><h2>🍅 Cronômetro — últimos 30 dias</h2>
    <div class="sparks">${ult.map(([d, m]) => `<div title="${fmtData(d)}: ${fmtMin(m)}" style="height:${(m / max) * 100}%;${cr.meta && m >= cr.meta ? 'background:var(--ok)' : ''}"></div>`).join('')}</div>
    <p class="dica">Esta semana: <b>${fmtMin(cr.semana)}</b>${cr.meta ? ` · meta diária ${fmtMin(cr.meta)} (barras verdes = meta batida)` : ' · defina uma meta diária em Configurações'}</p></div>
  <div class="card"><h2>Tempo por matéria (30 dias)</h2>${cr.materias.map((m) => `<div class="barra"><span title="${esc(m.materia)}">${esc(m.materia)}</span>
    <div class="trilho"><div class="enc" style="width:${(m.minutos / maxMat) * 100}%;background:var(--pri)"></div></div><span class="num">${fmtMin(m.minutos)}</span></div>`).join('')}</div></div>`;
}

// ---------------- Cursos ----------------
rotas.cursos = async (id) => {
  if (id) return cursoDetalhe(id);
  const [cursos, planos] = await Promise.all([api('cursos'), api('plano')]);
  const pl = Object.fromEntries(planos.map((p) => [p.curso_id, p]));
  app.innerHTML = `<h1>Meus cursos</h1>
  ${cursos.length ? `<div class="lista-mat">${cursos.map((c) => { const p = pl[c.id]; return `
    <div class="card" onclick="location.hash='#/cursos/${c.id}'"><h2>${esc(c.nome)}</h2>
    <div class="linha" style="justify-content:space-between"><b style="font-size:26px">${p ? p.pct : 0}%</b><span class="dica">concluído</span></div>
    <div class="progresso"><div style="width:${p ? p.pct : 0}%"></div></div>
    <div class="dica">${c.estudadas} de ${c.aulas} aulas · ${c.semanas || 0} semanas</div>
    ${p ? `<div class="dica">📌 Hoje: ${p.hoje_qtd + p.atrasadas_qtd} aulas${p.atrasadas_qtd ? ` (<b style="color:var(--erro)">${p.atrasadas_qtd} acumuladas</b>)` : ''} · faltam ${fmtHoras(p.min_restantes)} no curso</div>` : ''}</div>`; }).join('')}</div>` :
    `<div class="vazio">Nenhum curso ainda. Abra o cronograma do curso na plataforma e clique em <b>Capturar cronograma</b> na extensão.</div>`}`;
};

async function cursoDetalhe(id) {
  const [{ curso, aulas }, pl] = await Promise.all([api('cursos/' + id), api('cursos/' + id + '/plano')]);
  const hojeStr = new Date().toLocaleDateString('sv');
  const semanas = {};
  aulas.forEach((a) => ((semanas[a.semana || 0] ??= {})[a.dia || 'Sem dia'] ??= []).push(a));
  aulas.forEach((a) => { a.feita = !!(a.estudada_em || a.concluida); });
  const feitas = aulas.filter((a) => a.feita).length;
  aulas.forEach((a) => { a.min = (pl.minutos || {})[a.id] || a.duracao_min || 0; a.data = pl.datas[a.id]; a.atrasada = !a.feita && a.data && a.data < hojeStr; a.deHoje = a.data === hojeStr; });
  // abre a semana de hoje (e a primeira com aula atrasada)
  const semanaAtual = aulas.find((a) => a.atrasada)?.semana ?? (pl.semana_atual > 0 ? pl.semana_atual : aulas.find((a) => !a.feita && a.semana)?.semana);
  app.innerHTML = `<p><a href="#/cursos">← Cursos</a></p>
  <div class="linha" style="justify-content:space-between"><h1>${esc(curso.nome)}</h1>
    <button class="btn perigo peq" onclick="apagarCurso(${curso.id})">Apagar curso</button></div>
  <div class="card">${planoResumoHTML(pl, true)}
    <details style="margin-top:10px"><summary class="dica">⚙️ Ajustar o plano (início da Semana 1 e duração das aulas)</summary>
      <p class="dica">${pl.inicio_estimado ? '⚠️ A data de início foi <b>estimada</b>. Informe quando começou a Semana 1 para o sistema saber o que é de hoje e o que acumulou.' : 'A Semana 1 começou na segunda-feira ' + fmtData(pl.data_inicio) + '.'}
      Aulas sem duração usam a <b>média das aulas já medidas</b> da mesma matéria (ou ${pl.min_por_aula} min, se nenhuma foi medida). Se você preencher os minutos abaixo, esse valor passa a valer para todas as aulas sem duração.</p>
      <div class="linha"><label>Início da Semana 1 <input type="date" id="plInicio" value="${pl.data_inicio}"></label>
      <label>Minutos por aula <input type="text" inputmode="numeric" id="plMin" value="${pl.min_por_aula}" data-orig="${pl.min_por_aula}" style="max-width:90px"></label>
      <button class="btn pri" onclick="salvarPlano(${curso.id})">Salvar</button></div></details></div>
  <p class="dica">${feitas} de ${aulas.length} aulas estudadas. Clique numa aula para ver materiais, vídeo e anotações. <span class="tag t-dif">acumulada</span> = do dia que já passou e ainda não vista.</p>
  ${Object.keys(semanas).sort((a, b) => a - b).map((s) => {
    const dias = semanas[s];
    const total = Object.values(dias).flat();
    const atras = total.filter((a) => a.atrasada).length;
    return `<details class="semana" ${+s === semanaAtual || atras || +s === pl.semana_atual ? 'open' : ''}><summary>${+s ? 'Semana ' + s : 'Extras e bônus'}
      <span class="tag">${total.filter((a) => a.feita).length}/${total.length}</span>${tempoDoDia(total)}${atras ? `<span class="tag t-dif">${atras} acumuladas</span>` : ''}${+s === pl.semana_atual ? '<span class="tag">semana atual</span>' : ''}</summary>
      <div class="dias">${Object.entries(dias).map(([dia, lista]) => `
        <div class="dia ${lista.some((a) => a.deHoje) ? 'hoje' : ''}"><h4>${esc(dia)}${lista[0]?.data ? ` <span class="dica">${fmtData(lista[0].data)}</span>` : ''} <span class="tag">${lista.length} aulas</span>${tempoDoDia(lista)}${lista.some((a) => a.deHoje) ? '<span class="tag">hoje</span>' : ''}</h4>
        ${lista.map((a) => `<div class="aula ${a.feita ? 'feita' : ''} ${a.atrasada ? 'atrasada' : ''}" onclick="abrirAula(${a.id}, ${curso.id})">
          <div class="mat">${a.feita ? '✅ ' : a.atrasada ? '⏳ ' : ''}${esc(a.materia || 'Matéria?')}${a.duracao_min ? ` <span class="dica">${fmtHoras(a.duracao_min)}</span>` : ''}</div>
          <div>${esc(a.titulo)}</div>
          <div class="prof">${esc(a.professor || '')} ${a.arquivos ? `· 📄${a.arquivos}` : ''} ${a.videos ? `· 🎬${a.videos}` : ''}</div>
        </div>`).join('')}</div>`).join('')}</div></details>`;
  }).join('')}`;
  window._aulas = Object.fromEntries(aulas.map((a) => [a.id, a]));
}

// tempo de aula do dia: total e quanto falta (diminui conforme as aulas são marcadas)
function tempoDoDia(lista) {
  const total = lista.reduce((t, a) => t + (a.min || 0), 0);
  if (!total) return '';
  const falta = lista.filter((a) => !a.feita).reduce((t, a) => t + (a.min || 0), 0);
  if (!falta) return `<span class="tag" title="Tempo total de aula deste dia">⏱ ${fmtHoras(total)} · ✅ feito</span>`;
  return `<span class="tag" title="Tempo total de aula deste dia e quanto ainda falta assistir">⏱ ${fmtHoras(total)}${falta < total ? ` · faltam <b>${fmtHoras(falta)}</b>` : ''}</span>`;
}

async function salvarPlano(id) {
  const mudouMin = $('#plMin').value !== $('#plMin').dataset.orig;
  await api(`cursos/${id}/plano`, { json: { data_inicio: $('#plInicio').value, min_por_aula: mudouMin ? +$('#plMin').value : 0 } });
  cursoDetalhe(id);
}

async function abrirAula(id, cursoId) {
  const a = window._aulas[id];
  const [arqs, vids] = await Promise.all([api('arquivos?aula=' + id), api('videos?aula=' + id)]);
  abrirModal(`<h2>${esc(a.titulo)}</h2>
  <p class="dica">${esc(a.materia)} · ${esc(a.professor || '')} · Semana ${a.semana} · ${esc(a.dia)}</p>
  <p class="linha">
    <button class="btn ${a.estudada_em ? '' : 'pri'}" onclick="marcar(${id}, ${!a.estudada_em}, ${cursoId})">${a.estudada_em ? 'Desmarcar estudada' : '✅ Marcar como estudada hoje'}</button>
    ${a.concluida ? '<span class="tag">✔ concluída na plataforma</span>' : ''}
    ${/^https?:/.test(a.url || "") ? `<a class="btn" href="${esc(a.url)}" target="_blank">Abrir na plataforma ↗</a>` : ''}
    <a class="btn" href="#/ia" onclick="fecharModal()">🤖 Perguntar à IA</a>
  </p>
  <h3>Materiais</h3>${listaArquivos(arqs) || '<div class="vazio">Nenhum material baixado. Abra a aula na plataforma e clique em <b>Baixar materiais</b> na extensão.</div>'}
  <h3>Vídeo offline</h3>${vids.length ? vids.map((v) => `<p><button class="btn" onclick="tocarVideo(${js(v.caminho)},${js(v.titulo)})">▶ ${esc(v.titulo)}</button> <span class="dica">${fmtTam(v.tamanho)}</span></p>`).join('') : '<div class="vazio">Nenhum vídeo gravado para esta aula.</div>'}
  <h3>Anotação rápida</h3>
  <div class="linha"><input type="text" id="nota" placeholder="O que você aprendeu nesta aula?"><button class="btn" onclick="anotar(${id})">Salvar</button></div>`);
}

function listaArquivos(arqs, mostrarMateria = false) {
  if (!arqs.length) return '';
  return `<table class="tabela"><tr><th>Arquivo</th>${mostrarMateria ? '<th>Matéria</th>' : ''}<th>Tipo</th><th>Aula</th><th>Baixado</th><th></th></tr>
  ${arqs.map((f) => `<tr><td><a href="javascript:void 0" onclick="abrirArquivo(${js(f.caminho)},${js(f.nome)})">${tipoIcone(f.tipo)} ${esc(f.nome)}</a></td>
    ${mostrarMateria ? `<td>${esc(f.materia)}</td>` : ''}<td><span class="tag t-${esc((f.tipo || "").split(" ")[0])}">${esc(f.tipo)}</span></td>
    <td class="dica">${f.semana ? 'S' + f.semana + ' ' : ''}${esc(f.aula || '')}${!f.aula_id && f.origem !== 'meu' ? `<button class="btn peq" title="Este PDF não está em nenhuma aula: escolher a aula" onclick="ligarAula('arquivos',${f.id},${js(f.nome)},${js(f.materia || '')})">🔗 Ligar à aula</button>` : ''}</td><td class="dica">${fmtData(f.criado_em)}</td>
    <td style="white-space:nowrap"><a class="btn peq" href="#/ia/${f.id}" title="Perguntar à IA sobre este arquivo">🤖</a>
    <button class="btn peq" title="Criar flashcards com IA a partir deste arquivo" onclick="gerarCardsArquivo(${f.id}, this)">🃏</button>${/\.pdf$/i.test(f.caminho || '') ? `<button class="btn peq" title="Fazer um resumo deste PDF no meu estilo" onclick="resumirArquivo(${f.id}, this)">✨</button>` : ''}</td></tr>`).join('')}</table>`;
}

async function marcar(id, estudada, cursoId) {
  await api(`aulas/${id}/estudada`, { json: { estudada } });
  fecharModal(); cursoDetalhe(cursoId);
}
async function anotar(id) {
  const t = $('#nota').value.trim(); if (!t) return;
  await api(`aulas/${id}/anotacao`, { json: { texto: t } });
  $('#nota').value = ''; $('#nota').placeholder = 'Salvo! ✔';
}
async function apagarCurso(id) {
  if (!confirm('Apagar o curso e o cronograma? (os arquivos baixados continuam no pendrive)')) return;
  await api('cursos/' + id, { method: 'DELETE' }); location.hash = '#/cursos';
}

// ---------------- Matérias ----------------
rotas.materias = async (nome) => {
  if (nome) {
    const [arqs, vids] = await Promise.all([api('arquivos?materia=' + enc(nome)), api('videos?materia=' + enc(nome))]);
    const tipos = ['Apresentação', 'Exercícios', 'Mapa mental'];
    const meus = arqs.filter((f) => f.origem === 'meu');
    arqs.splice(0, arqs.length, ...arqs.filter((f) => f.origem !== 'meu'));
    const outros = arqs.filter((f) => !tipos.includes(f.tipo));
    app.innerHTML = `<p><a href="#/materias">← Matérias</a></p><h1>${esc(nome)}</h1>
    <div class="card"><h2>📚 Juntar a matéria inteira</h2>
      <p class="dica">Junta todas as apresentações desta matéria, em ordem de semana e aula, num arquivo só. Para um PDF de estudos personalizado, mande o PDF (ou o texto) para o Claude.</p>
      <p class="linha">
        <a class="btn pri" href="/api/juntar?materia=${enc(nome)}&tipo=${enc('Apresentação')}">📄 PDF único das apresentações</a>
        <a class="btn" href="/api/juntar?materia=${enc(nome)}&tipo=${enc('Apresentação')}&formato=txt">📝 Texto para IA (com pedido pronto)</a>
        <a class="btn" href="/api/juntar?materia=${enc(nome)}&tipo=${enc('Mapa mental')}">🧠 PDF dos mapas mentais</a>
        <a class="btn" href="/api/juntar?materia=${enc(nome)}&tipo=${enc('Exercícios')}">📝 PDF dos exercícios</a>
      </p></div>
    <p class="linha"><a class="btn" href="#/questoes/${enc(nome)}">✍️ Resolver questões desta matéria</a> <a class="btn" href="#/flashcards/estudar/${enc(nome)}">🃏 Flashcards</a>
      <a class="btn" href="#/notas/materia/${enc(nome)}">🗒️ Anotações</a> <a class="btn" href="#/busca">🔎 Pesquisar no conteúdo</a> <a class="btn" href="#/ia">🤖 Perguntar à IA</a></p>
    ${tipos.map((t) => { const l = arqs.filter((f) => f.tipo === t); return l.length ? `<div class="card"><h2>${tipoIcone(t)} ${t} (${l.length})</h2>${listaArquivos(l)}</div>` : ''; }).join('')}
    ${outros.length ? `<div class="card"><h2>📄 Outros (${outros.length})</h2>${listaArquivos(outros)}</div>` : ''}
    ${meus.length ? `<div class="card"><h2>📂 Meus materiais (${meus.length})</h2>${listaArquivos(meus)}<p><a class="btn peq" href="#/meus">Enviar mais</a></p></div>` : ''}
    ${vids.length ? `<div class="card"><h2>🎬 Vídeos (${vids.length})</h2>${vids.map((v) => `<p><button class="btn" onclick="tocarVideo(${js(v.caminho)},${js(v.titulo)})">▶ ${esc(v.titulo)}</button> <span class="dica">${fmtData(v.criado_em)} · ${fmtTam(v.tamanho)}</span></p>`).join('')}</div>` : ''}
    ${!arqs.length && !meus.length && !vids.length ? '<div class="vazio">Nada salvo para esta matéria ainda. Você pode <a href="#/meus">enviar seus próprios materiais</a>.</div>' : ''}`;
    return;
  }
  const mats = await api('materias');
  app.innerHTML = `<h1>Matérias</h1>
  ${mats.length ? `<div class="lista-mat">${mats.map((m) => `<div class="card" onclick="location.hash='#/materias/${enc(m.materia)}'">
    <h2>📁 ${esc(m.materia)}</h2><div class="dica">${m.arquivos} arquivos${m.meus ? ` (${m.meus} seus)` : ''} · ${m.videos} vídeos${m.notas ? ` · ${m.notas} anotações` : ''}${m.flashcards ? ` · ${m.flashcards} flashcards` : ''}</div>
    ${m.aulas ? `<div class="progresso"><div style="width:${(m.estudadas / m.aulas) * 100}%"></div></div><div class="dica">${m.estudadas}/${m.aulas} aulas estudadas</div>` : ''}
  </div>`).join('')}</div>` : '<div class="vazio">Nenhuma matéria ainda.</div>'}`;
};

// ---------------- Busca ----------------
rotas.busca = async (termo = '') => {
  app.innerHTML = `<h1>Pesquisar</h1>
  <form class="linha" onsubmit="event.preventDefault(); location.hash='#/busca/'+encodeURIComponent($('#q').value)">
    <input type="search" id="q" value="${esc(termo)}" placeholder="Ex.: princípios da administração pública, crase, regra de três…" autofocus>
    <button class="btn pri">Pesquisar</button></form>
  <p class="dica">Procura dentro do texto de todas as apresentações, exercícios e mapas mentais em PDF, nos seus materiais (inclusive Word e PowerPoint), nos nomes das aulas, nas suas anotações e flashcards. Para ver o que estudou num dia, use o <a href="#/diario">Diário</a>.</p>
  <div id="res"></div>`;
  if (!termo) return;
  const r = await api('busca?q=' + enc(termo));
  const total = r.arquivos.length + r.aulas.length + r.anotacoes.length + (r.flashcards || []).length;
  $('#res').innerHTML = !total ? '<div class="vazio">Nada encontrado.</div>' : `
  ${r.arquivos.length ? `<div class="card"><h2>No conteúdo dos materiais (${r.arquivos.length})</h2>${r.arquivos.map((f) => `
    <div class="resultado"><a href="javascript:void 0" onclick="abrirArquivo(${js(f.caminho)},${js(f.nome)})"><b>${tipoIcone(f.tipo)} ${esc(f.nome)}</b></a>
    <span class="tag">${esc(f.materia)}</span>${f.semana ? `<span class="tag">Semana ${f.semana}</span>` : ''}<span class="dica">${fmtData(f.criado_em)}</span>
    <a class="btn peq" href="#/ia/${f.id}">🤖 Explicar</a>
    <div class="trecho">${esc(f.trecho).replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>')}</div></div>`).join('')}</div>` : ''}
  ${r.aulas.length ? `<div class="card"><h2>Aulas (${r.aulas.length})</h2><table class="tabela">${r.aulas.map((a) => `<tr>
    <td>${a.estudada_em ? '✅' : '⬜'}</td><td><a href="#/cursos/${a.curso_id}">${esc(a.titulo)}</a></td><td>${esc(a.materia)}</td><td class="dica">${esc(a.curso)} · S${a.semana} ${esc(a.dia)}</td></tr>`).join('')}</table></div>` : ''}
  ${r.anotacoes.length ? `<div class="card"><h2>Anotações (${r.anotacoes.length})</h2>${r.anotacoes.map((n) => `<div class="resultado"><a href="#/notas/${n.id}"><b>🗒️ ${esc(n.titulo || n.aula || 'Anotação')}</b></a>
    <span class="tag">${esc(n.materia || 'Sem matéria')}</span><span class="dica">${fmtData(n.criado_em)}</span><div class="trecho">${esc(n.texto.slice(0, 300))}</div></div>`).join('')}</div>` : ''}
  ${(r.flashcards || []).length ? `<div class="card"><h2>Flashcards (${r.flashcards.length})</h2><table class="tabela">${r.flashcards.map((c) => `<tr><td>${esc(c.frente)}</td><td>${esc(c.verso)}</td><td><span class="tag">${esc(c.materia)}</span></td></tr>`).join('')}</table></div>` : ''}`;
};

// ---------------- Diário ----------------
rotas.diario = async (data) => {
  const hojeStr = new Date().toLocaleDateString('sv');
  data = data || hojeStr;
  const [cal, dia] = await Promise.all([api('calendario'), api('dia?data=' + data)]);
  const ativ = Object.fromEntries(cal.map((c) => [c.data, c]));
  const ref = new Date(data + 'T12:00');
  const ano = ref.getFullYear(), mes = ref.getMonth();
  const primeiro = new Date(ano, mes, 1).getDay();
  const diasMes = new Date(ano, mes + 1, 0).getDate();
  const nivel = (c) => !c ? '' : (c.atividades || 0) + (c.minutos || 0) / 30 >= 8 ? 'n3' : (c.atividades || 0) + (c.minutos || 0) / 30 >= 3 ? 'n2' : 'n1';
  const mudaMes = (d) => new Date(ano, mes + d, 1).toLocaleDateString('sv');
  let celulas = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d) => `<div class="cab">${d}</div>`).join('') + '<div></div>'.repeat(primeiro);
  for (let d = 1; d <= diasMes; d++) {
    const ds = `${ano}-${String(mes + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    celulas += `<div class="d ${nivel(ativ[ds])} ${ds === data ? 'sel' : ''}" onclick="location.hash='#/diario/${ds}'">${d}</div>`;
  }
  const p = dia.painel;
  app.innerHTML = `<h1>Diário de estudos</h1>
  <div class="duas"><div class="card">
    <div class="linha" style="justify-content:space-between"><a class="btn peq" href="#/diario/${mudaMes(-1)}">◀</a>
    <b>${ref.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</b><a class="btn peq" href="#/diario/${mudaMes(1)}">▶</a></div>
    <div class="cal" style="margin-top:10px">${celulas}</div>
    <p class="linha" style="margin-top:12px"><input type="date" value="${data}" onchange="location.hash='#/diario/'+this.value"><a class="btn" href="#/diario/${hojeStr}">Hoje</a></p>
  </div>
  <div class="card"><h2>${new Date(data + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2>
    ${p ? `<p>⏱️ <b>${fmtMin(p.tempo_hoje_min)}</b> de estudo · ✍️ ${p.questoes ?? '—'} questões · ✅ ${p.acertos ?? '—'} · ❌ ${p.erros ?? '—'}</p>` : ''}
    <h3>Aulas estudadas (${dia.aulas.length})</h3>${dia.aulas.length ? `<table class="tabela">${dia.aulas.map((a) => `<tr><td><b>${esc(a.materia)}</b></td><td>${esc(a.titulo)}</td><td class="dica">${esc(a.professor || '')}</td></tr>`).join('')}</table>` : '<p class="dica">Nenhuma.</p>'}
    <h3>Materiais baixados (${dia.arquivos.length})</h3>${listaArquivos(dia.arquivos, true) || '<p class="dica">Nenhum.</p>'}
    <h3>Vídeos gravados (${dia.videos.length})</h3>${dia.videos.map((v) => `<p><button class="btn peq" onclick="tocarVideo(${js(v.caminho)},${js(v.titulo)})">▶</button> ${esc(v.titulo)}</p>`).join('') || '<p class="dica">Nenhum.</p>'}
    ${dia.sessoes?.length ? `<h3>🍅 Cronômetro (${fmtMin(dia.sessoes.reduce((s, x) => s + x.minutos, 0))})</h3><table class="tabela">${dia.sessoes.map((x) => `<tr><td>${esc(x.materia)}</td><td>${fmtMin(x.minutos)}</td><td class="dica">${x.sessoes} bloco(s)</td></tr>`).join('')}</table>` : ''}
    ${dia.revisoes?.length ? `<h3>🔁 Revisões feitas (${dia.revisoes.length})</h3>${dia.revisoes.map((x) => `<p>${esc(x.materia)} — ${esc(x.titulo)} <span class="tag">${x.etapa} dia(s)</span></p>`).join('')}` : ''}
    ${dia.anotacoes.length ? `<h3>Anotações</h3>${dia.anotacoes.map((n) => `<p>📝 <a href="#/notas/${n.id}">${esc(n.titulo || n.texto.slice(0, 80))}</a> <span class="dica">${esc(n.aula || '')}</span></p>`).join('')}` : ''}
  </div></div>`;
};

// ---------------- Vídeos ----------------
rotas.videos = async () => {
  const vids = await api('videos');
  app.innerHTML = `<h1>Vídeos offline</h1>
  <p class="dica">Gravados pela extensão enquanto você assistia. Ficam em <code>dados/videos/&lt;matéria&gt;</code> no pendrive.</p>
  ${vids.some((v) => !v.aula_id) ? `<div class="aviso">⚠️ <b>${vids.filter((v) => !v.aula_id).length} vídeo(s) sem aula</b> — não aparecem no curso. Clique em <b>🔗 Ligar à aula</b> para escolher a aula do cronograma.</div>` : ''}
  ${vids.length ? `<div class="card"><table class="tabela"><tr><th></th><th>Vídeo</th><th>Aula do cronograma</th><th>Matéria</th><th>Gravado</th><th>Tamanho</th><th></th></tr>
  ${vids.map((v) => `<tr><td><button class="btn peq pri" onclick="tocarVideo(${js(v.caminho)},${js(v.titulo)})">▶</button></td><td>${esc(v.titulo)}</td>
    <td>${v.aula_id ? `✔ ${esc(v.aula || '')} <span class="dica">${v.semana ? 'S' + v.semana : 'Extras'} ${esc(v.dia || '')}</span> <button class="btn peq" title="Trocar a aula" onclick="ligarAula('videos',${v.id},${js(v.titulo)},${js(v.materia || '')})">trocar</button>` : `<button class="btn peq pri" onclick="ligarAula('videos',${v.id},${js(v.titulo)},${js(v.materia || '')})">🔗 Ligar à aula</button>`}</td>
    <td>${esc(v.materia)}</td><td class="dica">${fmtData(v.criado_em)}</td><td class="dica">${fmtTam(v.tamanho)}</td>
    <td><button class="btn peq perigo" onclick="apagarVideo(${v.id})">Apagar</button></td></tr>`).join('')}</table></div>` : '<div class="vazio">Nenhum vídeo gravado ainda. Na aula, clique em <b>Gravar vídeo</b> na extensão.</div>'}`;
};
// ligar um vídeo ou PDF que ficou "no limbo" a uma aula do cronograma
async function ligarAula(tipo, id, titulo, materia) {
  abrirModal(`<h2>🔗 Ligar à aula do cronograma</h2>
  <p class="dica">${tipo === 'videos' ? 'Vídeo' : 'Arquivo'}: <b>${esc(titulo)}</b>${materia ? ' · ' + esc(materia) : ''}</p>
  <form class="linha" onsubmit="event.preventDefault(); buscarAulasLigar(${js(tipo)}, ${id}, ${js(materia)})"><input type="search" id="buscaAula" value="${esc(titulo)}" placeholder="Digite parte do título da aula"><button class="btn">🔎 Buscar</button></form>
  ${tipo === 'videos' ? '<label style="display:flex;gap:8px;align-items:center;font-weight:normal;margin:8px 0"><input type="checkbox" id="ligEstudada" style="width:auto" checked> Marcar a aula como estudada (no dia da gravação)</label>' : ''}
  <div id="sugAulas" class="dica">Procurando as aulas mais parecidas…</div>`);
  buscarAulasLigar(tipo, id, materia);
}
async function buscarAulasLigar(tipo, id, materia) {
  const q = $('#buscaAula').value.trim();
  const l = await api(`aulas/sugerir?titulo=${enc(q)}&materia=${enc(materia || '')}`);
  $('#sugAulas').innerHTML = l.length ? l.map((a) => `<div class="dia-aula linha" style="justify-content:space-between">
    <span><b>${esc(a.materia || '')}</b> — ${esc(a.titulo)} <span class="dica">· ${a.semana ? 'Semana ' + a.semana : 'Extras'} ${esc(a.dia || '')} · ${esc(a.curso)}${a.estudada ? ' · ✅' : ''}${a.videos ? ' · 🎬 ' + a.videos : ''}</span></span>
    <button class="btn peq pri" onclick="confirmarLigar(${js(tipo)}, ${id}, ${a.id})">Ligar</button></div>`).join('')
    : '<div class="vazio">Nenhuma aula parecida. Digite outra parte do título — ou capture no Prodez a semana dessa aula (o cronograma precisa ter a aula).</div>';
}
async function confirmarLigar(tipo, id, aula) {
  await api(`${tipo}/${id}/aula`, { json: { aula_id: aula, estudada: !!$('#ligEstudada')?.checked } });
  fecharModal(); navegar();
}

async function apagarVideo(id) { if (confirm('Apagar este vídeo do pendrive?')) { await api('videos/' + id, { method: 'DELETE' }); navegar(); } }

// ---------------- Professor IA ----------------
let chat = [];
rotas.ia = async (arquivoId) => {
  const cfg = await api('config');
  let arquivo = null;
  if (arquivoId) { const todos = await api('arquivos'); arquivo = todos.find((f) => f.id == arquivoId); }
  app.innerHTML = `<h1>🤖 Professor IA <small class="dica">(Google Gemini — gratuito)</small></h1>
  ${!cfg.gemini_configurado ? `<div class="aviso">Configure sua chave gratuita do Gemini em <a href="#/config">Configurações</a> primeiro.</div>` : ''}
  ${arquivo ? `<div class="aviso">📄 Conversando sobre: <b>${esc(arquivo.nome)}</b> (${esc(arquivo.materia)}) — <a href="#/ia">trocar</a></div>` : ''}
  <div class="card"><div class="chat" id="chat">${chat.length ? chat.map(htmlMsg).join('') : `<div class="dica">Pergunte qualquer coisa. Exemplos:<ul>
    <li>Me explica de forma simples o que é ato administrativo vinculado e discricionário</li>
    <li>Faça 5 questões estilo Cebraspe sobre ${arquivo ? 'este arquivo' : 'concordância verbal'} com gabarito comentado</li>
    <li>Resuma este material em tópicos para revisão</li></ul></div>`}</div>
  <form class="linha" style="margin-top:12px" onsubmit="event.preventDefault(); perguntar(${arquivo ? arquivo.id : 0})">
    <textarea id="pergunta" rows="2" placeholder="Digite sua dúvida… (Enter envia, Shift+Enter quebra linha)"></textarea>
    <div style="display:flex;flex-direction:column;gap:6px"><button class="btn pri" id="enviar">Enviar</button>
    <button type="button" class="btn peq" onclick="chat=[];navegar()">Limpar</button></div></form>
  <label class="dica"><input type="checkbox" id="usarBusca" checked> Usar meus materiais do pendrive como base da resposta</label></div>`;
  $('#pergunta').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#enviar').click(); } });
  if (window._perguntaPronta) { $('#pergunta').value = window._perguntaPronta; window._perguntaPronta = null; if (cfg.gemini_configurado) $('#enviar').click(); }
  $('#chat').scrollTop = 1e9;
};

function markdown(t) {
  let h = esc(t)
    .replace(/^### (.*)$/gm, '<h4>$1</h4>').replace(/^## (.*)$/gm, '<h3>$1</h3>').replace(/^# (.*)$/gm, '<h3>$1</h3>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/^\s*[-*] (.*)$/gm, '<li>$1</li>').replace(/^\s*\d+[.)] (.*)$/gm, '<li>$1</li>');
  h = h.replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`);
  return h.split(/\n{2,}/).map((p) => /^<(ul|h3|h4)/.test(p) ? p : `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}
const htmlMsg = (m) => `<div class="msg ${m.papel}">${m.papel === 'ia' ? markdown(m.texto) : esc(m.texto)}${m.fontes?.length ? `<div class="fontes">📎 Base: ${m.fontes.map(esc).join(', ')}</div>` : ''}</div>`;

async function perguntar(arquivoId) {
  const pergunta = $('#pergunta').value.trim();
  if (!pergunta) return;
  const historico = chat.slice(-10).map(({ papel, texto }) => ({ papel, texto }));
  chat.push({ papel: 'usuario', texto: pergunta });
  $('#pergunta').value = '';
  const box = $('#chat');
  box.innerHTML = chat.map(htmlMsg).join('') + '<div class="msg ia" id="pensando">Pensando…</div>';
  box.scrollTop = 1e9;
  try {
    const r = await api('ia', { json: { pergunta, arquivo_id: arquivoId, usar_busca: $('#usarBusca').checked, historico } });
    chat.push({ papel: 'ia', texto: r.resposta, fontes: r.fontes });
  } catch (e) {
    chat.push({ papel: 'ia', texto: '⚠️ ' + e.message });
  }
  box.innerHTML = chat.map(htmlMsg).join('');
  box.scrollTop = 1e9;
}

// ---------------- Configurações ----------------
rotas.config = async () => {
  const [cfg, st] = await Promise.all([api('config'), api('status')]);
  app.innerHTML = `<h1>Configurações</h1>
  <div class="card"><h2>🤖 Google Gemini (IA gratuita)</h2>
    <p>1. Entre em <a href="https://aistudio.google.com/apikey" target="_blank">aistudio.google.com/apikey</a> com sua conta Google.<br>
    2. Clique em <b>Create API key</b> e copie a chave.<br>3. Cole abaixo e salve. A chave fica só no seu pendrive.</p>
    <div class="linha"><input type="password" id="chave" placeholder="Cole a chave aqui" value="${esc(cfg.gemini_chave)}">
    <select id="modelo">${['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro', 'gemini-2.0-flash'].map((m) => `<option ${m === cfg.gemini_modelo ? 'selected' : ''}>${m}</option>`).join('')}</select>
    <button class="btn pri" onclick="salvarCfg()">Salvar</button></div>
    <p class="dica" id="cfgMsg">${cfg.gemini_configurado ? '✔ Chave configurada.' : 'Nenhuma chave ainda.'}</p></div>
  <div class="duas"><div class="card"><h2>🎯 Meta diária de estudo</h2>
    <p class="dica">Minutos por dia no cronômetro. Aparece no painel e na barra lateral.</p>
    <div class="linha"><input type="text" id="meta" inputmode="numeric" placeholder="ex.: 180" value="${cfg.meta_minutos || ''}" style="max-width:140px">
    <button class="btn pri" onclick="salvarMeta()">Salvar</button><span class="dica" id="metaMsg"></span></div></div>
  <div class="card"><h2>⏱️ Tempo por questão</h2>
    <p class="dica">Meta de tempo para resolver cada questão. O relógio fica vermelho quando passa. Cebraspe (certo/errado) costuma pedir ~1 min; múltipla escolha, 2 a 3 min.</p>
    <div class="linha"><select id="tempoAlvo" style="max-width:200px">${[60, 90, 120, 150, 180, 240].map((v) => `<option value="${v}" ${v === cfg.tempo_alvo_questao ? 'selected' : ''}>${fmtSeg(v)} por questão</option>`).join('')}</select>
    <button class="btn pri" onclick="api('config',{json:{tempo_alvo_questao:$('#tempoAlvo').value}}).then(()=>$('#taMsg').textContent='✔ Salvo!')">Salvar</button><span class="dica" id="taMsg"></span></div></div>
  <div class="card"><h2>🔔 Lembretes de revisão</h2>
    <p class="dica">De tempos em tempos o sistema pede para revisar um assunto antigo ou com dificuldade (na página e, com a extensão, também como notificação no navegador). Não aparece durante o foco do cronômetro.</p>
    <div class="linha"><select id="lembreteMin" style="max-width:240px">${[[0, 'Desligado'], [30, 'A cada 30 min'], [60, 'A cada 1 hora'], [90, 'A cada 1h30'], [120, 'A cada 2 horas'], [180, 'A cada 3 horas'], [360, 'A cada 6 horas']].map(([v, t]) => `<option value="${v}" ${v === cfg.lembrete_min ? 'selected' : ''}>${t}</option>`).join('')}</select>
    </div>
    <p class="dica" style="margin-top:10px">Considerar uma aula "antiga" depois de quantos dias sem revisar?</p>
    <div class="linha"><select id="antigoDias" style="max-width:240px">${[7, 10, 15, 20, 30, 45].map((v) => `<option value="${v}" ${v === cfg.antigo_dias ? 'selected' : ''}>${v} dias${v === 20 ? ' (padrão)' : ''}</option>`).join('')}</select>
    <button class="btn pri" onclick="salvarLembrete()">Salvar</button><span class="dica" id="lemMsg"></span></div></div>
  <div class="card"><h2>💾 Cópia de segurança</h2>
    <p class="dica">Baixa um .zip com o banco e todos os materiais. Guarde no computador ou na nuvem: se o pendrive estragar, é só descompactar a pasta <code>dados</code> num pendrive novo.</p>
    <p class="linha"><a class="btn pri" href="/api/backup">⬇️ Backup (sem vídeos)</a><a class="btn" href="/api/backup?videos=1">⬇️ Backup completo (com vídeos)</a></p></div></div>
  <div class="card"><h2>📖 Como usar</h2><ol>
    <li>Coloque o pendrive e dê dois cliques em <b>INICIAR-ESTUDOS.bat</b> (Windows). Esta página abre sozinha.</li>
    <li>Instale a extensão uma vez em cada navegador (Chrome e Opera): veja <b>LEIA-ME.txt</b> no pendrive.</li>
    <li>Entre no Prodez Concursos. No <b>início</b> (painel), clique no ícone da extensão → <b>Capturar painel</b>.</li>
    <li>Abra o <b>cronograma</b> do curso → <b>Capturar cronograma</b>. As aulas aparecem em <a href="#/cursos">Cursos</a>, por semana e dia.</li>
    <li>Em cada <b>videoaula</b> → <b>Baixar materiais</b> (apresentação, exercícios e mapa mental vão para a pasta da matéria).</li>
    <li>Para ter o vídeo offline → <b>Gravar vídeo</b> e deixe a aula tocando; clique em <b>Parar</b> no fim.</li>
    <li>Se a extensão não reconhecer algum número da tela, use <b>Ensinar campo</b> nela e clique no número certo na página — ela aprende.</li>
    <li>Materiais de fora do Prodez (PDF, Word, PowerPoint, fotos) vão em <a href="#/meus">Meus materiais</a>; suas anotações em <a href="#/notas">Anotações</a>.</li>
    <li>Marque as aulas como estudadas: elas voltam em <a href="#/revisoes">Revisões</a> depois de 1, 7 e 30 dias. Use os <a href="#/flashcards">Flashcards</a> todo dia.</li>
  </ol><p class="dica">Pasta de dados: <code>${esc(st.dados)}</code></p></div>`;
};
async function salvarLembrete() {
  await api('config', { json: { lembrete_min: $("#lembreteMin").value, antigo_dias: $('#antigoDias').value } });
  $('#lemMsg').textContent = '✔ Salvo!';
}
async function salvarMeta() {
  await api('config', { json: { meta_minutos: $('#meta').value } });
  $('#metaMsg').textContent = '✔ Salvo!'; atualizarHojeCrono();
}
async function salvarCfg() {
  await api('config', { json: { gemini_chave: $('#chave').value, gemini_modelo: $('#modelo').value } });
  $('#cfgMsg').textContent = '✔ Salvo!';
}

// ---------------- Início ----------------
async function verificar() {
  try { await api('status'); $('#status').textContent = '🟢 Pendrive conectado'; }
  catch { $('#status').textContent = '🔴 Servidor desligado — rode INICIAR-ESTUDOS'; }
}


// ---------------- Leitura dos PDFs com pdf.js (em segundo plano) ----------------
let pdfjsLib = null, lendo = false;
async function lerPDFsPendentes() {
  if (lendo) return;
  lendo = true;
  try {
    const pend = await api('texto/pendentes');
    if (!pend.length) { $('#leitura').textContent = ''; return; }
    if (!pdfjsLib) {
      pdfjsLib = await import('/pdfjs/pdf.min.mjs');
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
    }
    const { textoDoPDF } = await import('/leitor-pdf.mjs');
    let novasQuestoes = 0;
    for (let i = 0; i < pend.length; i++) {
      const p = pend[i];
      $('#leitura').textContent = `📖 Lendo PDFs para a busca: ${pend.length - i} restantes`;
      let corpo;
      try {
        const dados = new Uint8Array(await (await fetch(url(p.caminho))).arrayBuffer());
        corpo = { texto: await textoDoPDF(pdfjsLib, dados) };
      } catch (e) { corpo = { erro: String(e.message || e) }; }
      const r = await api(`texto/${p.tipo}/${p.id}`, { json: corpo }).catch(() => ({}));
      novasQuestoes += r.questoes || 0;
    }
    $('#leitura').textContent = novasQuestoes ? `✔ ${novasQuestoes} questões prontas em Questões` : '';
  } catch (e) {
    $('#leitura').textContent = '';
  } finally { lendo = false; }
}
lerPDFsPendentes(); setInterval(lerPDFsPendentes, 30000);

// ---------------- Questões ----------------
let quiz = null;
rotas.questoes = async (materia, modo = 'novas') => {
  if (materia) return iniciarQuiz(materia, modo);
  const r = await api('questoes/resumo');
  const porMat = {};
  r.arquivos.forEach((a) => (porMat[a.materia] ??= []).push(a));
  const tq = r.tempo || {};
  app.innerHTML = `<h1>✍️ Banco de questões</h1>
  <div class="grade" style="margin-bottom:16px">
    <div class="card kpi"><div class="rot">⏱️ Resolvendo hoje</div><div class="val">${fmtSeg(tq.hoje_seg)}</div><div class="sub">${tq.questoes_hoje || 0} questões</div></div>
    <div class="card kpi"><div class="rot">📅 Últimos 7 dias</div><div class="val">${fmtSeg(tq.semana_seg)}</div></div>
    <div class="card kpi"><div class="rot">⌛ Tempo médio por questão</div><div class="val" style="color:${tq.medio_seg > tq.alvo_seg ? 'var(--erro)' : 'var(--ok)'}">${tq.medio_seg ? fmtSeg(tq.medio_seg) : '—'}</div><div class="sub">meta: ${fmtSeg(tq.alvo_seg)} (mude em Configurações)</div></div>
  </div>
  <p class="dica">As listas de <b>Exercícios</b> baixadas viram questões automaticamente (enunciado, alternativas e gabarito). Seus acertos e erros ficam salvos.</p>
  <div class="card"><div class="linha">
    <a class="btn pri" href="#/questoes/__todas/novas">▶ Questões novas (todas as matérias)</a>
    <a class="btn" href="#/questoes/__todas/erradas">🔁 Refazer as que errei</a>
    <a class="btn" href="#/questoes/__todas/todas">🎲 Aleatórias</a></div></div>
  ${r.materias.length ? `<div class="lista-mat">${r.materias.map((m) => {
    const resp = m.respondidas || 0, pct = resp ? Math.round((m.acertos / resp) * 100) : null;
    return `<div class="card"><h2>${esc(m.materia)}</h2>
      <div class="dica">${m.total} questões · ${resp} respondidas${m.sem_gabarito ? ` · ${m.sem_gabarito} sem gabarito` : ''}${m.tempo_medio ? ` · ⏱️ ${fmtSeg(m.tempo_medio)}/questão` : ''}</div>
      ${pct != null ? `<div class="barra" style="grid-template-columns:1fr 50px"><div class="trilho"><div class="enc" style="width:${pct}%;background:${cor(pct)}"></div></div><span class="num">${pct}%</span></div>` : ''}
      <p class="linha"><a class="btn pri peq" href="#/questoes/${enc(m.materia)}/novas">Novas</a>
      <a class="btn peq" href="#/questoes/${enc(m.materia)}/erradas">Erradas (${m.erros || 0})</a>
      <a class="btn peq" href="#/questoes/${enc(m.materia)}/todas">Todas</a></p></div>`;
  }).join('')}</div>` : '<div class="vazio">Nenhuma questão ainda. Baixe as listas de exercícios das aulas com a extensão.</div>'}
  ${r.arquivos.length ? `<div class="card"><h2>Listas de exercícios</h2><table class="tabela"><tr><th>Arquivo</th><th>Matéria</th><th>Questões</th><th></th></tr>
    ${r.arquivos.map((a) => `<tr><td><a href="javascript:void 0" onclick="abrirArquivo(${js(a.caminho)},${js(a.nome)})">📝 ${esc(a.nome)}</a>${a.semana ? ` <span class="tag">S${a.semana}</span>` : ''}</td><td>${esc(a.materia)}</td>
    <td>${a.questoes ? `<b>${a.questoes}</b>` : '<span class="dica">0</span>'}</td>
    <td><button class="btn peq" title="Usa a IA para separar as questões quando a leitura automática falha" onclick="extrairIA(${a.id}, this)">🤖 Extrair com IA</button></td></tr>`).join('')}</table></div>` : ''}`;
};

async function extrairIA(id, botao) {
  botao.disabled = true; botao.textContent = 'Lendo…';
  try { const r = await api('questoes/extrair', { json: { arquivo_id: id, ia: true } }); botao.textContent = `✔ ${r.questoes} questões`; }
  catch (e) { botao.textContent = '⚠️ ' + e.message; }
}

async function iniciarQuiz(materia, modo) {
  const q = new URLSearchParams({ modo, limite: 200, aleatorio: modo === 'novas' ? '0' : '1' });
  if (materia !== '__todas') q.set('materia', materia);
  const lista = await api('questoes?' + q);
  const cfg = await api('config');
  quiz = { lista, i: 0, acertos: 0, erros: 0, materia, modo, tempoTotal: 0, respondidas: 0, alvo: cfg.tempo_alvo_questao || 120, salvo: false };
  mostrarQuestao();
}

let relogioQuestao = null;
function pararRelogioQuestao() { clearInterval(relogioQuestao); relogioQuestao = null; }
// guarda o tempo da rodada como tempo de estudo (aparece no painel e no diário)
function salvarTempoQuiz() {
  if (!quiz || quiz.salvo || quiz.tempoTotal < 60) return;
  quiz.salvo = true;
  const materia = quiz.materia === '__todas' ? (quiz.lista[0]?.materia || 'Questões') : quiz.materia;
  api('sessoes', { json: { materia, minutos: Math.round(quiz.tempoTotal / 60), tipo: 'questoes' } }).catch(() => {});
}
window.addEventListener('hashchange', () => { if (quiz && !location.hash.startsWith('#/questoes/')) { pararRelogioQuestao(); salvarTempoQuiz(); } });

function mostrarQuestao() {
  const { lista, i, materia } = quiz;
  pararRelogioQuestao();
  const titulo = materia === '__todas' ? 'Todas as matérias' : materia;
  if (i >= lista.length) {
    const tot = quiz.acertos + quiz.erros;
    app.innerHTML = `<p><a href="#/questoes">← Questões</a></p><h1>${esc(titulo)}</h1>
    <div class="card"><h2>${lista.length ? '🏁 Fim da rodada' : 'Nada por aqui'}</h2>
    ${tot ? `<p>✅ ${quiz.acertos} acertos · ❌ ${quiz.erros} erros · <b>${Math.round((quiz.acertos / tot) * 100)}%</b></p>` : `<p class="dica">${lista.length ? '' : 'Não há questões nesse filtro.'}</p>`}
    ${quiz.respondidas ? `<p>⏱️ Tempo total: <b>${fmtSeg(quiz.tempoTotal)}</b> · média de <b style="color:${quiz.tempoTotal / quiz.respondidas > quiz.alvo ? 'var(--erro)' : 'var(--ok)'}">${fmtSeg(quiz.tempoTotal / quiz.respondidas)}</b> por questão (meta: ${fmtSeg(quiz.alvo)})</p>` : ''}
    <p class="linha"><a class="btn pri" href="#/questoes" onclick="salvarTempoQuiz()">Voltar</a>${quiz.erros ? `<a class="btn" href="#/questoes/${enc(materia)}/erradas">🔁 Refazer erradas</a>` : ''}</p></div>`;
    return;
  }
  const x = lista[i];
  const opcoes = x.tipo === 'CE' ? [['Certo', 'Certo'], ['Errado', 'Errado']] : x.alternativas.map((a) => [a.letra, `<b>${esc(a.letra)})</b> ${esc(a.texto)}`]);
  app.innerHTML = `<p><a href="#/questoes">← Questões</a></p>
  <div class="linha" style="justify-content:space-between"><h1>${esc(titulo)}</h1><span class="dica">Questão ${i + 1} de ${lista.length} · ✅ ${quiz.acertos} · ❌ ${quiz.erros}
    · <span class="relogio-q" id="tq" title="Tempo nesta questão (meta ${fmtSeg(quiz.alvo)})">⏱️ 0:00</span>${quiz.respondidas ? ` · média ${fmtSeg(quiz.tempoTotal / quiz.respondidas)}` : ''}</span></div>
  <div class="card">
    <div class="dica">${esc(x.materia)} · ${esc(x.arquivo || '')} · nº ${x.numero}${x.vezes ? ` · já respondida ${x.vezes}x` : ''}</div>
    <p style="white-space:pre-wrap;font-size:16px">${esc(x.enunciado)}</p>
    <div id="opcoes">${opcoes.map(([v, h]) => `<button class="btn alt" data-v="${esc(v)}" onclick="responder(${js(v)})">${h}</button>`).join('')}</div>
    <div id="retorno"></div>
  </div>`;
  quiz.inicioQ = Date.now();
  relogioQuestao = setInterval(() => {
    const el = $('#tq'); if (!el) return pararRelogioQuestao();
    const seg = (Date.now() - quiz.inicioQ) / 1000;
    el.textContent = '⏱️ ' + fmtSeg(seg);
    el.classList.toggle('estourou', seg > quiz.alvo);
  }, 1000);
}

async function responder(v) {
  const x = quiz.lista[quiz.i];
  document.querySelectorAll('#opcoes .alt').forEach((b) => (b.disabled = true));
  const tempo = Math.round((Date.now() - quiz.inicioQ) / 1000);
  pararRelogioQuestao();
  quiz.tempoTotal += tempo; quiz.respondidas++;
  const r = await api(`questoes/${x.id}/responder`, { json: { resposta: v, tempo_seg: tempo } });
  const marcar = (val, cls) => document.querySelector(`#opcoes .alt[data-v="${CSS.escape(val)}"]`)?.classList.add(cls);
  if (r.correta === 1) { quiz.acertos++; marcar(v, 'certa'); }
  else if (r.correta === 0) { quiz.erros++; marcar(v, 'errada'); marcar(r.gabarito, 'certa'); }
  const pergunta = `Explique esta questão de forma simples, dizendo por que a resposta correta é ${r.gabarito || '(descubra qual é)'} e por que as outras estão erradas:\n\n${x.enunciado}\n${(x.alternativas || []).map((a) => a.letra + ') ' + a.texto).join('\n')}`;
  $('#retorno').innerHTML = `<p style="margin-top:12px"><b>${r.correta === 1 ? '✅ Acertou!' : r.correta === 0 ? `❌ Errou. Gabarito: ${esc(r.gabarito)}` : '⚠️ Esta questão está sem gabarito no PDF.'}</b>
    <span class="dica"> · ⏱️ ${fmtSeg(tempo)} ${tempo > quiz.alvo ? '<span style="color:var(--erro)">(acima da meta de ' + fmtSeg(quiz.alvo) + ')</span>' : '(dentro da meta)'}</span></p>
    ${r.comentario ? `<p class="dica" style="white-space:pre-wrap">${esc(r.comentario)}</p>` : ''}
    <p class="linha"><button class="btn pri" onclick="quiz.i++; mostrarQuestao()">Próxima →</button>
    <button class="btn" onclick='explicarQuestao(${esc(JSON.stringify(pergunta))})'>🤖 Explicar com IA</button>
    <button class="btn" id="btnCard" onclick="questaoParaCard()" title="Guarda esta questão nos flashcards para revisar">🃏 Virar flashcard</button></p><div id="explica"></div>`;
}

async function explicarQuestao(pergunta) {
  $('#explica').innerHTML = '<p class="dica">Pensando…</p>';
  try { const r = await api('ia', { json: { pergunta, usar_busca: true } }); $('#explica').innerHTML = `<div class="msg ia" style="max-width:100%">${markdown(r.resposta)}</div>`; }
  catch (e) { $('#explica').innerHTML = `<div class="aviso">${esc(e.message)}</div>`; }
}

// ---------------- Edital ----------------
rotas.edital = async (id) => {
  if (id) return editalDetalhe(id);
  const lista = await api('editais');
  app.innerHTML = `<h1>📜 Editais</h1>
  <div class="card"><h2>Enviar edital (PDF)</h2>
    <p class="dica">O sistema lê o edital inteiro e monta um resumo: datas, vagas, salário, etapas, pontuação, matérias, TAF e pontos de atenção. A análise completa usa o Gemini (precisa de internet e da chave em Configurações).</p>
    <div class="linha"><input type="file" id="arqEdital" accept="application/pdf"><button class="btn pri" id="bEdital" onclick="enviarEdital()">Enviar e analisar</button></div>
    <p id="msgEdital" class="dica"></p></div>
  ${lista.length ? `<div class="card"><table class="tabela"><tr><th>Edital</th><th>Órgão</th><th>Banca</th><th>Enviado</th><th></th></tr>
    ${lista.map((e) => `<tr><td><a href="#/edital/${e.id}">${esc(e.concurso || e.nome)}</a></td><td>${esc(e.orgao || '')}</td><td>${esc(e.banca || '')}</td><td class="dica">${fmtData(e.criado_em)}</td>
    <td>${e.analisado ? '<span class="tag">analisado</span>' : '<span class="tag">só datas</span>'}</td></tr>`).join('')}</table></div>` : ''}`;
};

async function enviarEdital() {
  const f = $('#arqEdital').files[0];
  if (!f) return;
  const msg = (t) => ($('#msgEdital').textContent = t);
  $('#bEdital').disabled = true;
  try {
    msg('Enviando…');
    const fd = new FormData(); fd.append('arquivo', f);
    const r = await api('editais', { method: 'POST', body: fd });
    msg('Lendo o PDF…');
    if (!pdfjsLib) { pdfjsLib = await import('/pdfjs/pdf.min.mjs'); pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs'; }
    const { textoDoPDF } = await import('/leitor-pdf.mjs');
    const texto = await textoDoPDF(pdfjsLib, new Uint8Array(await f.arrayBuffer()));
    await api(`texto/edital/${r.id}`, { json: { texto } });
    sessionStorage.setItem('analisar-edital-' + r.id, '1'); // a página do edital pede a análise da IA e mostra o painel enquanto isso
    location.hash = '#/edital/' + r.id;
  } catch (e) { msg('⚠️ ' + e.message); $('#bEdital').disabled = false; }
}

const val = (v) => (v == null || v === '' || (Array.isArray(v) && !v.length) ? '' : v);
const tabela = (cab, linhas) => linhas.length ? `<table class="tabela"><tr>${cab.map((c) => `<th>${c}</th>`).join('')}</tr>${linhas.map((l) => `<tr>${l.map((c) => `<td>${esc(c ?? '')}</td>`).join('')}</tr>`).join('')}</table>` : '';

async function editalDetalhe(id) {
  const e = await api('editais/' + id);
  const a = e.analise;
  const topo = `<p><a href="#/edital">← Editais</a></p>
  <div class="linha" style="justify-content:space-between"><h1>${esc(a?.concurso || e.nome)}</h1>
  <span class="linha" style="flex:none"><a class="btn" href="${url(e.caminho)}" target="_blank">📄 Abrir PDF</a>
  <button class="btn" onclick="reanalisar(${e.id}, this)">🤖 ${a ? 'Analisar de novo' : 'Analisar com IA'}</button>
  <button class="btn perigo" onclick="apagarEdital(${e.id})">Apagar</button></span></div>`;
  if (!a) {
    app.innerHTML = topo + `<div class="aviso">Ainda sem análise completa. ${e.caracteres ? '' : 'Não consegui ler texto deste PDF (pode ser escaneado).'} Abaixo, as datas que aparecem no edital.</div>` + datasHTML(e.datas);
    return;
  }
  // próximos eventos com contagem regressiva
  const hojeD = new Date(new Date().toDateString());
  const eventos = (a.cronograma || []).map((c) => ({ ...c, d: /^\d{4}-\d{2}-\d{2}$/.test(c.data || '') ? new Date(c.data + 'T00:00') : null }));
  const proximos = eventos.filter((c) => c.d && c.d >= hojeD).sort((x, y) => x.d - y.d).slice(0, 4);
  const vagas = (a.cargos || []).map((c) => c.vagas).filter(Boolean);
  const po = a.prova_objetiva || {}, taf = a.taf || {}, pd = a.prova_discursiva || {};
  app.innerHTML = topo + `
  <p>${esc(a.resumo || '')}</p>
  <div class="grade">
    ${a.orgao ? `<div class="card kpi"><div class="rot">🏛️ Órgão</div><div style="font-weight:600">${esc(a.orgao)}</div></div>` : ''}
    ${a.banca ? `<div class="card kpi"><div class="rot">📋 Banca</div><div class="val" style="font-size:22px">${esc(a.banca)}</div></div>` : ''}
    ${vagas.length ? `<div class="card kpi"><div class="rot">👥 Vagas</div><div class="val" style="font-size:22px">${esc(vagas.join(' + '))}</div></div>` : ''}
    ${a.cargos?.[0]?.salario ? `<div class="card kpi ok"><div class="rot">💰 Salário</div><div class="val" style="font-size:20px">${esc(a.cargos[0].salario)}</div></div>` : ''}
    ${a.taxa_inscricao ? `<div class="card kpi"><div class="rot">🧾 Inscrição</div><div class="val" style="font-size:20px">${esc(a.taxa_inscricao)}</div></div>` : ''}
    ${po.questoes_total ? `<div class="card kpi"><div class="rot">✍️ Prova objetiva</div><div class="val" style="font-size:22px">${esc(po.questoes_total)} questões</div><div class="sub">${esc(po.duracao || '')}</div></div>` : ''}
  </div>
  ${proximos.length ? `<div class="card"><h2>⏰ Próximas datas</h2><div class="grade">${proximos.map((c) => {
    const dias = Math.round((c.d - hojeD) / 864e5);
    return `<div class="card kpi" style="margin:0"><div class="rot">${esc(c.evento)}</div><div class="val" style="font-size:24px">${dias === 0 ? 'HOJE' : dias + ' dias'}</div><div class="sub">${c.d.toLocaleDateString('pt-BR')}</div></div>`;
  }).join('')}</div></div>` : ''}
  <div class="duas">
    <div class="card"><h2>📅 Cronograma</h2>${tabela(['Evento', 'Data', 'Obs.'], eventos.map((c) => [c.evento, c.d ? c.d.toLocaleDateString('pt-BR') : c.data_texto, c.observacao])) || '<p class="dica">—</p>'}</div>
    <div class="card"><h2>🪜 Etapas</h2>${tabela(['Etapa', 'Caráter', 'Pontos', 'Mínimo', 'Data'], (a.etapas || []).map((x) => [x.nome, x.carater, x.pontuacao_maxima, x.nota_minima, x.data_texto]))}
      ${(a.etapas || []).filter((x) => x.descricao).map((x) => `<p class="dica"><b>${esc(x.nome)}:</b> ${esc(x.descricao)}</p>`).join('')}</div>
  </div>
  ${(a.cargos || []).length ? `<div class="card"><h2>👮 Cargos e vagas</h2>${tabela(['Cargo', 'Vagas', 'CR', 'PcD', 'Negros', 'Salário', 'Carga', 'Requisitos'], a.cargos.map((c) => [c.nome, c.vagas, c.cadastro_reserva, c.vagas_pcd, c.vagas_negros, c.salario, c.carga_horaria, c.requisitos]))}</div>` : ''}
  ${(po.disciplinas || []).length ? `<div class="card"><h2>✍️ Prova objetiva</h2>
    <p class="dica">${[po.tipo, po.alternativas && po.alternativas + ' alternativas', po.penalidade, po.criterio_aprovacao].filter(Boolean).map(esc).join(' · ')}</p>
    ${tabela(['Disciplina', 'Questões', 'Peso', 'Pontos'], po.disciplinas.map((d) => [d.nome, d.questoes, d.peso, d.pontos]))}</div>` : ''}
  ${pd.existe ? `<div class="card"><h2>📝 Prova discursiva / redação</h2><p>${esc(pd.descricao)}</p><p class="dica">${esc([pd.pontuacao, pd.criterio].filter(Boolean).join(' · '))}</p></div>` : ''}
  ${taf.existe || (taf.provas || []).length ? `<div class="card"><h2>🏃 TAF — Teste de Aptidão Física ${taf.data_texto ? `<span class="tag">${esc(taf.data_texto)}</span>` : ''}</h2>
    ${tabela(['Prova', 'Masculino', 'Feminino', 'Tentativas', 'Obs.'], (taf.provas || []).map((p) => [p.nome, p.masculino, p.feminino, p.tentativas, p.observacao]))}
    ${taf.observacoes ? `<p class="dica">${esc(taf.observacoes)}</p>` : ''}</div>` : ''}
  ${(a.outras_etapas || []).length ? `<div class="card"><h2>🔎 Outras etapas</h2>${a.outras_etapas.map((o) => `<p><b>${esc(o.nome)}:</b> ${esc(o.descricao)}</p>`).join('')}</div>` : ''}
  ${(a.pontos_de_atencao || []).length ? `<div class="card" style="border-color:var(--alerta)"><h2>⚠️ Pontos de atenção</h2><ul>${a.pontos_de_atencao.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}
  ${(a.conteudo_programatico || []).length ? `<div class="card"><h2>📚 Conteúdo programático</h2>${a.conteudo_programatico.map((d) => `<details><summary><b>${esc(d.disciplina)}</b> <span class="tag">${(d.topicos || []).length} tópicos</span></summary><ul>${(d.topicos || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>`).join('')}</div>` : ''}
  <div class="duas">
    ${(a.criterios_desempate || []).length ? `<div class="card"><h2>⚖️ Desempate</h2><ol>${a.criterios_desempate.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></div>` : ''}
    ${(a.documentos_exigidos || []).length ? `<div class="card"><h2>📂 Documentos</h2><ul>${a.documentos_exigidos.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
  </div>
  <details class="card"><summary><b>Todas as datas que aparecem no texto</b></summary>${datasHTML(e.datas)}</details>`;
}

const datasHTML = (datas) => datas?.length ? `<table class="tabela">${datas.map((d) => `<tr><td><b>${esc(d.data)}</b></td><td class="dica">${esc(d.trecho)}</td></tr>`).join('')}</table>` : '<div class="vazio">Nenhuma data encontrada.</div>';

async function reanalisar(id, b) {
  b.disabled = true; b.textContent = 'Analisando… (até 2 min)';
  try { await api(`editais/${id}/analisar`, { method: 'POST' }); navegar(); } catch (e) { b.textContent = '⚠️ ' + e.message; }
}
async function apagarEdital(id) { if (confirm('Apagar este edital?')) { await api('editais/' + id, { method: 'DELETE' }); location.hash = '#/edital'; } }

// ================= Extras: matérias para os campos, contadores no menu =================
const TIPOS_MEUS = ['Apresentação', 'Exercícios', 'Mapa mental', 'Resumo', 'Lei seca', 'Apostila/Livro', 'Provas anteriores', 'Anotação', 'Outros'];
let _materias = [];
async function carregarMaterias() {
  try { _materias = (await api('materias')).map((m) => m.materia).filter(Boolean); } catch { _materias = []; }
  $('#dlMaterias').innerHTML = _materias.map((m) => `<option value="${esc(m)}">`).join('');
  return _materias;
}
async function atualizarContadores() {
  try {
    const h = await api('hoje');
    const por = (r, n) => { const a = $(`nav a[data-r="${r}"]`); if (!a) return; a.querySelector('.cont')?.remove(); if (n) a.insertAdjacentHTML('beforeend', `<span class="cont">${n}</span>`); };
    por('revisoes', h.revisoes); por('flashcards', h.flashcards);
  } catch { /* servidor desligado */ }
}

// ================= Meus materiais (arquivos de fora do Prodez) =================
let filtroMeus = { materia: '', tipo: '', q: '' }, ultimoEnvio = { materia: '', tipo: 'Apresentação', tags: '' };
rotas.meus = async () => {
  const [arqs] = await Promise.all([api('arquivos?origem=meu'), carregarMaterias()]);
  const mats = [...new Set(arqs.map((f) => f.materia))].sort();
  app.innerHTML = `<h1>📂 Meus materiais</h1>
  <p class="dica">Suba aqui o que você tem de fora do Prodez: PDFs, resumos, apostilas, leis, provas antigas, Word, PowerPoint, fotos do caderno…
  Tudo vai para <code>dados/materias/&lt;matéria&gt;/Meus materiais</code> no pendrive, entra na <a href="#/busca">pesquisa</a>,
  pode ser usado pelo <a href="#/ia">Professor IA</a> e, se for lista de exercícios, vira questões.</p>
  <div class="card"><h2>⬆️ Enviar arquivos</h2>
    <div class="linha">
      <input type="text" id="upMateria" list="dlMaterias" placeholder="Matéria (escolha ou digite uma nova)" value="${esc(ultimoEnvio.materia)}">
      <select id="upTipo">${TIPOS_MEUS.map((t) => `<option ${t === ultimoEnvio.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <input type="text" id="upTags" placeholder="Etiquetas (opcional): ex. revisão, lei 8112" value="${esc(ultimoEnvio.tags)}">
    </div>
    <div class="soltar" id="soltar" style="margin-top:10px">📥 Arraste os arquivos para cá ou <b>clique para escolher</b><br><span class="dica">Vários de uma vez · PDF, Word, PowerPoint, Excel, imagens, TXT…</span></div>
    <input type="file" id="upArquivos" multiple hidden>
    <div class="envios" id="envios"></div>
  </div>
  <div class="card"><div class="linha" style="justify-content:space-between"><h2>Meus arquivos (${arqs.length})</h2></div>
    <div class="linha">
      <input type="search" id="fQ" placeholder="Filtrar por nome ou etiqueta" value="${esc(filtroMeus.q)}">
      <select id="fMat"><option value="">Todas as matérias</option>${mats.map((m) => `<option ${m === filtroMeus.materia ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>
      <select id="fTipo"><option value="">Todos os tipos</option>${TIPOS_MEUS.map((t) => `<option ${t === filtroMeus.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select>
    </div><div id="listaMeus" style="margin-top:10px"></div></div>`;
  const desenhar = () => {
    const q = filtroMeus.q.toLowerCase();
    const l = arqs.filter((f) => (!filtroMeus.materia || f.materia === filtroMeus.materia) && (!filtroMeus.tipo || f.tipo === filtroMeus.tipo)
      && (!q || (f.nome + ' ' + (f.tags || '')).toLowerCase().includes(q)));
    $('#listaMeus').innerHTML = l.length ? `<table class="tabela"><tr><th>Arquivo</th><th>Matéria</th><th>Tipo</th><th>Enviado</th><th></th></tr>
      ${l.map((f) => `<tr><td><a href="javascript:void 0" onclick="abrirArquivo(${js(f.caminho)},${js(f.nome)})">${tipoIcone(f.tipo)} ${esc(f.nome)}</a>
        ${(f.tags || '').split(',').map((t) => t.trim()).filter(Boolean).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}<div class="dica">${fmtTam(f.tamanho)}</div></td>
        <td>${esc(f.materia)}</td><td><span class="tag t-${esc((f.tipo || '').split(' ')[0])}">${esc(f.tipo)}</span></td><td class="dica">${fmtData(f.criado_em)}</td>
        <td style="white-space:nowrap"><a class="btn peq" href="#/ia/${f.id}" title="Perguntar à IA sobre este arquivo">🤖</a>
        <button class="btn peq" title="Criar flashcards com IA a partir deste arquivo" onclick="gerarCardsArquivo(${f.id}, this)">🃏</button>${/\.pdf$/i.test(f.caminho || '') ? `<button class="btn peq" title="Fazer um resumo deste PDF no meu estilo" onclick="resumirArquivo(${f.id}, this)">✨</button>` : ''}
        <button class="btn peq" title="Editar" onclick='editarArquivo(${esc(JSON.stringify({ id: f.id, nome: f.nome, materia: f.materia, tipo: f.tipo, tags: f.tags || '' }))})'>✏️</button>
        <button class="btn peq perigo" title="Apagar" onclick="apagarArquivo(${f.id})">🗑️</button></td></tr>`).join('')}</table>`
      : `<div class="vazio">${arqs.length ? 'Nada com esse filtro.' : 'Nenhum material seu ainda. Arraste seus arquivos aí em cima.'}</div>`;
  };
  desenhar();
  $('#fQ').oninput = (e) => { filtroMeus.q = e.target.value; desenhar(); };
  $('#fMat').onchange = (e) => { filtroMeus.materia = e.target.value; desenhar(); };
  $('#fTipo').onchange = (e) => { filtroMeus.tipo = e.target.value; desenhar(); };
  const zona = $('#soltar'), inp = $('#upArquivos');
  zona.onclick = () => inp.click();
  inp.onchange = () => enviarMeus([...inp.files]);
  zona.ondragover = (e) => { e.preventDefault(); zona.classList.add('sobre'); };
  zona.ondragleave = () => zona.classList.remove('sobre');
  zona.ondrop = (e) => { e.preventDefault(); zona.classList.remove('sobre'); enviarMeus([...e.dataTransfer.files]); };
};

async function enviarMeus(arquivos) {
  if (!arquivos.length) return;
  const materia = $('#upMateria').value.trim();
  if (!materia) { alert('Escolha ou digite a matéria primeiro.'); $('#upMateria').focus(); return; }
  const tipo = $('#upTipo').value, tags = $('#upTags').value;
  ultimoEnvio = { materia, tipo, tags };
  const box = $('#envios');
  box.innerHTML = arquivos.map((f, i) => `<div id="env${i}">⏳ ${esc(f.name)}</div>`).join('');
  let ok = 0;
  for (let i = 0; i < arquivos.length; i++) {
    const fd = new FormData();
    fd.append('arquivo', arquivos[i]); fd.append('materia', materia); fd.append('tipo', tipo); fd.append('tags', tags); fd.append('origem', 'meu');
    const el = $('#env' + i);
    try {
      const r = await api('arquivos', { method: 'POST', body: fd });
      ok++;
      el.textContent = r.duplicado ? `↩️ ${arquivos[i].name} — já estava no pendrive` : `✅ ${arquivos[i].name}${r.questoes ? ` — ${r.questoes} questões` : ''}`;
    } catch (e) { el.textContent = `⚠️ ${arquivos[i].name} — ${e.message}`; }
  }
  box.insertAdjacentHTML('beforeend', `<p class="dica">${ok} de ${arquivos.length} enviados. Os PDFs são lidos em segundo plano para a pesquisa.</p>`);
  lerPDFsPendentes();
  setTimeout(() => { if (location.hash.startsWith('#/meus')) rotas.meus().then(() => { $('#envios').innerHTML = box.innerHTML; }); }, 600);
}

function editarArquivo(f) {
  abrirModal(`<h2>✏️ Editar material</h2>
  <p><label>Nome<input type="text" id="edNome" value="${esc(f.nome)}"></label></p>
  <p><label>Matéria<input type="text" id="edMat" list="dlMaterias" value="${esc(f.materia)}"></label></p>
  <p><label>Tipo<select id="edTipo">${[...new Set([...TIPOS_MEUS, f.tipo])].map((t) => `<option ${t === f.tipo ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label></p>
  <p><label>Etiquetas (separe por vírgula)<input type="text" id="edTags" value="${esc(f.tags)}"></label></p>
  <p class="linha"><button class="btn pri" onclick="salvarArquivo(${f.id})">Salvar</button><button class="btn" onclick="fecharModal()">Cancelar</button></p>`);
}
async function salvarArquivo(id) {
  const r = await api('arquivos/' + id, { json: { nome: $('#edNome').value, materia: $('#edMat').value, tipo: $('#edTipo').value, tags: $('#edTags').value } });
  fecharModal(); if (r.questoes) alert(`${r.questoes} questões criadas a partir deste arquivo.`); navegar();
}
async function apagarArquivo(id) {
  if (!confirm('Apagar este arquivo do pendrive? (as questões dele também saem)')) return;
  await api('arquivos/' + id, { method: 'DELETE' }); navegar();
}
async function gerarCardsArquivo(id, botao) {
  const n = prompt('Quantos flashcards a IA deve criar a partir deste arquivo?', '15');
  if (!n) return;
  botao.disabled = true; const antes = botao.textContent; botao.textContent = '⏳';
  try { const r = await api('flashcards/gerar', { json: { arquivo_id: id, quantidade: +n } }); botao.textContent = `✔ ${r.criados}`; atualizarContadores(); }
  catch (e) { botao.textContent = antes; botao.disabled = false; alert(e.message); }
}

// ================= Anotações =================
let _notas = [], desenharListaNotas = () => {};
let notaAtual = null, filtroNotas = { materia: '', q: '' }, salvarNotaTimer = null;
rotas.notas = async (a, b) => {
  if (a === 'materia') { filtroNotas.materia = b || ''; a = undefined; }
  const [notas] = await Promise.all([api('notas'), carregarMaterias()]);
  const mats = [...new Set([...notas.map((n) => n.materia).filter(Boolean)])].sort();
  if (a === 'nova') notaAtual = { id: 0, titulo: '', materia: filtroNotas.materia, texto: '', fixada: 0 };
  else if (a) notaAtual = notas.find((n) => n.id == a) || null;
  else notaAtual = null;
  app.innerHTML = `<div class="linha" style="justify-content:space-between"><h1>🗒️ Minhas anotações</h1>
    <p class="linha"><a class="btn pri" href="#/notas/nova">＋ Nova anotação</a>
    <a class="btn" id="btnExportar" href="#" title="Baixa um .md para mandar para o Claude/IA">⬇️ Exportar (.md)</a></p></div>
  <div class="notas">
    <div class="card"><input type="search" id="nQ" placeholder="Procurar nas anotações" value="${esc(filtroNotas.q)}">
      <select id="nMat" style="margin:8px 0"><option value="">Todas as matérias</option>${mats.map((m) => `<option ${m === filtroNotas.materia ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>
      <div class="lista-notas" id="listaNotas"></div></div>
    <div id="editorNota"></div>
  </div>`;
  _notas = notas;
  const desenhar = desenharListaNotas = () => {
    const q = filtroNotas.q.toLowerCase();
    const l = _notas.filter((n) => (!filtroNotas.materia || n.materia === filtroNotas.materia) && (!q || (n.titulo + ' ' + n.texto).toLowerCase().includes(q)));
    $('#listaNotas').innerHTML = l.length ? l.map((n) => `<div class="nota-item ${notaAtual?.id === n.id ? 'sel' : ''}" onclick="location.hash='#/notas/${n.id}'">
      <b>${n.fixada ? '📌 ' : ''}${esc(n.titulo || n.texto.split('\n')[0].slice(0, 60) || 'Sem título')}</b>
      <div class="dica">${esc(n.materia || 'Sem matéria')} · ${fmtData(n.atualizado_em)}${n.aula ? ' · ' + esc(n.aula) : ''}</div></div>`).join('')
      : '<div class="dica" style="padding:10px">Nenhuma anotação.</div>';
    $('#btnExportar').href = '/api/notas/exportar' + (filtroNotas.materia ? '?materia=' + enc(filtroNotas.materia) : '');
  };
  desenhar();
  $('#nQ').oninput = (e) => { filtroNotas.q = e.target.value; desenhar(); };
  $('#nMat').onchange = (e) => { filtroNotas.materia = e.target.value; desenhar(); };
  desenharEditorNota();
};

function desenharEditorNota() {
  const box = $('#editorNota');
  if (!notaAtual) {
    box.innerHTML = `<div class="vazio">Escolha uma anotação ao lado ou crie uma <a href="#/notas/nova">nova</a>.<br><br>
      Dica: escreva do seu jeito e depois use <b>🤖 Organizar</b> para a IA deixar bonito, ou <b>🃏 Flashcards</b> para virar cartões de revisão.</div>`;
    return;
  }
  const n = notaAtual;
  box.innerHTML = `<div class="card">
    <div class="linha"><input type="text" id="nTitulo" placeholder="Título" value="${esc(n.titulo)}" style="font-weight:600">
      <input type="text" id="nMateria" list="dlMaterias" placeholder="Matéria" value="${esc(n.materia || '')}" style="max-width:240px"></div>
    ${n.aula ? `<p class="dica">Anotação da aula: ${esc(n.aula)}</p>` : ''}
    <div class="linha" style="margin:10px 0">
      <button class="btn pri peq" onclick="salvarNota(true)">💾 Salvar</button>
      <button class="btn peq" id="btnPrev" onclick="alternarPreview()">👁️ Visualizar</button>
      <button class="btn peq" onclick="notaAtual.fixada=notaAtual.fixada?0:1; salvarNota()">${n.fixada ? '📌 Desafixar' : '📌 Fixar no topo'}</button>
      <span style="flex:1"></span>
      <button class="btn peq" onclick="notaIA('organizar')" title="A IA reorganiza e corrige">🤖 Organizar</button>
      <button class="btn peq" onclick="notaIA('resumir')">✂️ Resumir</button>
      <button class="btn peq" onclick="notaIA('completar')">➕ Completar</button>
      <button class="btn peq" onclick="notaIA('mnemonico')">💡 Macetes</button>
      <button class="btn peq" onclick="gerarCardsNota()">🃏 Flashcards</button>
      ${n.id ? `<button class="btn peq perigo" onclick="apagarNota(${n.id})">🗑️</button>` : ''}
    </div>
    <textarea id="nTexto" class="editor" placeholder="Escreva aqui… (aceita **negrito**, # títulos e - listas). Ctrl+S salva.">${esc(n.texto)}</textarea>
    <div id="nPrev" class="preview" hidden></div>
    <p class="dica" id="nStatus">${n.id ? 'Salvo automaticamente enquanto você escreve.' : 'Nova anotação — salva sozinha quando você começar a escrever.'}</p>
    <div id="nIA"></div></div>`;
  const agendar = () => { $('#nStatus').textContent = 'Editando…'; clearTimeout(salvarNotaTimer); salvarNotaTimer = setTimeout(() => salvarNota(true), 1500); };
  ['#nTitulo', '#nMateria', '#nTexto'].forEach((s) => $(s).addEventListener('input', agendar));
  $('#nTexto').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); salvarNota(true); }
    if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
  });
  if (!n.id) $('#nTitulo').focus();
}
function alternarPreview() {
  const prev = $('#nPrev'), ta = $('#nTexto');
  const mostrar = prev.hidden;
  if (mostrar) prev.innerHTML = markdown(ta.value) || '<p class="dica">Vazio</p>';
  prev.hidden = !mostrar; ta.hidden = mostrar;
  $('#btnPrev').textContent = mostrar ? '✏️ Editar' : '👁️ Visualizar';
}
async function salvarNota(silencioso) {
  clearTimeout(salvarNotaTimer);
  if (!notaAtual || !$('#nTexto')) return;
  const corpo = { id: notaAtual.id, titulo: $('#nTitulo').value, materia: $('#nMateria').value, texto: $('#nTexto').value, fixada: !!notaAtual.fixada };
  if (!corpo.texto.trim() && !corpo.titulo.trim()) return;
  try {
    const r = await api('notas', { json: corpo });
    const nova = !notaAtual.id;
    Object.assign(notaAtual, corpo, { id: r.id, fixada: corpo.fixada ? 1 : 0 });
    $('#nStatus').textContent = '✔ Salvo às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (nova) { history.replaceState(null, '', '#/notas/' + r.id); _notas.unshift(notaAtual); }
    notaAtual.atualizado_em = new Date().toLocaleString('sv');
    desenharListaNotas();
    if (!silencioso) desenharEditorNota();
  } catch (e) { $('#nStatus').textContent = '⚠️ ' + e.message; }
}
async function apagarNota(id) {
  if (!confirm('Apagar esta anotação?')) return;
  await api('notas/' + id, { method: 'DELETE' }); location.hash = '#/notas';
}
async function notaIA(acao) {
  const texto = $('#nTexto').value;
  const box = $('#nIA');
  box.innerHTML = '<p class="dica">🤖 Pensando…</p>';
  try {
    const r = await api('notas/ia', { json: { texto, acao } });
    window._notaIA = r.texto;
    box.innerHTML = `<h3>Sugestão da IA</h3><div class="msg ia" style="max-width:100%">${markdown(r.texto)}</div>
      <p class="linha" style="margin-top:8px"><button class="btn pri peq" onclick="usarNotaIA('trocar')">Substituir minha anotação</button>
      <button class="btn peq" onclick="usarNotaIA('fim')">Adicionar no fim</button><button class="btn peq" onclick="$('#nIA').innerHTML=''">Descartar</button></p>`;
  } catch (e) { box.innerHTML = `<div class="aviso">${esc(e.message)}</div>`; }
}
function usarNotaIA(modo) {
  const ta = $('#nTexto');
  ta.value = modo === 'trocar' ? window._notaIA : ta.value.trimEnd() + '\n\n---\n' + window._notaIA;
  if (ta.hidden) alternarPreview();
  $('#nIA').innerHTML = ''; salvarNota(true);
}
async function gerarCardsNota() {
  await salvarNota(true);
  if (!notaAtual?.id) return alert('Escreva a anotação primeiro.');
  const n = prompt('Quantos flashcards criar a partir desta anotação?', '10');
  if (!n) return;
  $('#nIA').innerHTML = '<p class="dica">🃏 Criando flashcards…</p>';
  try {
    const r = await api('flashcards/gerar', { json: { nota_id: notaAtual.id, quantidade: +n, materia: $('#nMateria').value } });
    $('#nIA').innerHTML = `<div class="aviso">✔ ${r.criados} flashcards criados em <b>${esc(r.materia)}</b>. <a href="#/flashcards">Estudar agora →</a></div>`;
    atualizarContadores();
  } catch (e) { $('#nIA').innerHTML = `<div class="aviso">${esc(e.message)}</div>`; }
}

// ================= Flashcards (repetição espaçada) =================
let sessaoCards = null;
rotas.flashcards = async (modo, materia) => {
  if (modo === 'estudar') return estudarCards(materia);
  if (modo === 'lista') return listaCards(materia);
  carregarMaterias();
  app.innerHTML = `<h1>🃏 Flashcards</h1>
  <p class="dica">Revisão espaçada (como o Anki): cada cartão volta no dia certo — os que você erra voltam logo, os que você domina vão ficando mais espaçados.</p>
  <div id="resumoCards"></div>
  <div class="duas">
    <div class="card"><h2>✍️ Criar cartão</h2>
      <p><input type="text" id="cMat" list="dlMaterias" placeholder="Matéria"></p>
      <p><textarea id="cFrente" rows="3" placeholder="Frente: pergunta, conceito ou lacuna"></textarea></p>
      <p><textarea id="cVerso" rows="3" placeholder="Verso: resposta"></textarea></p>
      <p class="linha"><button class="btn pri" onclick="criarCard()">Adicionar</button><span class="dica" id="cMsg"></span></p></div>
    <div class="card"><h2>🤖 Gerar com IA</h2>
      <p class="dica">Cole um texto (lei, resumo, trecho de aula). Também dá para gerar direto de um arquivo em <a href="#/meus">Meus materiais</a>/<a href="#/materias">Matérias</a> (botão 🃏) ou de uma <a href="#/notas">anotação</a>.</p>
      <p><input type="text" id="gMat" list="dlMaterias" placeholder="Matéria"></p>
      <p><textarea id="gTexto" rows="6" placeholder="Cole o conteúdo aqui"></textarea></p>
      <p class="linha"><select id="gQtd" style="max-width:150px">${[5, 10, 15, 20, 30].map((n) => `<option ${n === 10 ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <button class="btn pri" onclick="gerarCardsTexto(this)">Gerar flashcards</button><span class="dica" id="gMsg"></span></p></div>
  </div>`;
  await desenharResumoCards();
};
async function desenharResumoCards() {
  const res = await api('flashcards/resumo');
  const hoje = res.reduce((s, m) => s + (m.hoje || 0), 0), total = res.reduce((s, m) => s + m.total, 0);
  const box = $('#resumoCards'); if (!box) return;
  box.innerHTML = `<div class="card"><div class="linha" style="justify-content:space-between">
    <div><b style="font-size:22px">${hoje}</b> cartões para revisar hoje <span class="dica">· ${total} no total</span></div>
    ${hoje ? `<a class="btn pri" href="#/flashcards/estudar/__todas">▶ Revisar todos agora</a>` : ''}</div></div>
  ${res.length ? `<div class="lista-mat" style="margin-bottom:16px">${res.map((m) => `<div class="card"><h2>${esc(m.materia)}</h2>
    <div class="dica">${m.total} cartões · ${m.novos} novos · ${m.dominados} dominados</div>
    <div class="progresso"><div style="width:${m.total ? (m.dominados / m.total) * 100 : 0}%"></div></div>
    <p class="linha"><a class="btn peq ${m.hoje ? 'pri' : ''}" href="#/flashcards/estudar/${enc(m.materia)}">▶ Revisar (${m.hoje || 0})</a>
    <a class="btn peq" href="#/flashcards/lista/${enc(m.materia)}">Ver cartões</a></p></div>`).join('')}</div>` : ''}`;
}
async function criarCard() {
  try {
    const r = await api('flashcards', { json: { materia: $('#cMat').value, frente: $('#cFrente').value, verso: $('#cVerso').value } });
    $('#cMsg').textContent = r.duplicado ? 'Esse cartão já existe.' : '✔ Adicionado!';
    $('#cFrente').value = ''; $('#cVerso').value = ''; $('#cFrente').focus(); atualizarContadores(); desenharResumoCards();
  } catch (e) { $('#cMsg').textContent = '⚠️ ' + e.message; }
}
async function gerarCardsTexto(b) {
  b.disabled = true; $('#gMsg').textContent = '🤖 Criando…';
  try {
    const r = await api('flashcards/gerar', { json: { texto: $('#gTexto').value, materia: $('#gMat').value, quantidade: +$('#gQtd').value } });
    $('#gMsg').textContent = `✔ ${r.criados} cartões criados`; $('#gTexto').value = ''; atualizarContadores(); desenharResumoCards();
  } catch (e) { $('#gMsg').textContent = '⚠️ ' + e.message; }
  b.disabled = false;
}
async function listaCards(materia) {
  const cards = await api('flashcards?materia=' + enc(materia));
  app.innerHTML = `<p><a href="#/flashcards">← Flashcards</a></p><h1>${esc(materia)} <small class="dica">${cards.length} cartões</small></h1>
  <div class="card">${cards.length ? `<table class="tabela"><tr><th>Frente</th><th>Verso</th><th>Próxima</th><th>✅/❌</th><th></th></tr>
  ${cards.map((c) => `<tr><td style="white-space:pre-wrap">${esc(c.frente)}</td><td style="white-space:pre-wrap">${esc(c.verso)}</td>
    <td class="dica">${fmtData(c.proxima)}</td><td class="dica">${c.acertos}/${c.erros}</td>
    <td style="white-space:nowrap"><button class="btn peq" onclick='editarCard(${esc(JSON.stringify(c))})'>✏️</button>
    <button class="btn peq perigo" onclick="apagarCard(${c.id})">🗑️</button></td></tr>`).join('')}</table>` : '<div class="vazio">Nenhum cartão.</div>'}</div>`;
}
function editarCard(c) {
  abrirModal(`<h2>✏️ Editar cartão</h2><p><input type="text" id="eMat" list="dlMaterias" value="${esc(c.materia)}"></p>
  <p><textarea id="eFrente" rows="3">${esc(c.frente)}</textarea></p><p><textarea id="eVerso" rows="4">${esc(c.verso)}</textarea></p>
  <p class="linha"><button class="btn pri" onclick="salvarCard(${c.id})">Salvar</button><button class="btn" onclick="fecharModal()">Cancelar</button></p>`);
}
async function salvarCard(id) {
  await api('flashcards', { json: { id, materia: $('#eMat').value, frente: $('#eFrente').value, verso: $('#eVerso').value } });
  fecharModal(); navegar();
}
async function apagarCard(id) { if (confirm('Apagar este cartão?')) { await api('flashcards/' + id, { method: 'DELETE' }); navegar(); } }

async function estudarCards(materia) {
  const q = new URLSearchParams({ modo: 'hoje' });
  if (materia !== '__todas') q.set('materia', materia);
  const fila = await api('flashcards?' + q);
  sessaoCards = { fila, materia, feitos: 0, acertos: 0, inicio: Date.now(), virado: false };
  mostrarCard();
}
function mostrarCard() {
  const s = sessaoCards;
  const titulo = s.materia === '__todas' ? 'Todas as matérias' : s.materia;
  if (!s.fila.length) {
    const min = Math.round((Date.now() - s.inicio) / 60000);
    if (s.feitos && min >= 1) api('sessoes', { json: { materia: s.materia === '__todas' ? 'Flashcards' : s.materia, minutos: min, tipo: 'flashcards' } }).catch(() => {});
    app.innerHTML = `<p><a href="#/flashcards">← Flashcards</a></p><h1>${esc(titulo)}</h1>
    <div class="card"><h2>${s.feitos ? '🎉 Revisão do dia concluída!' : 'Nada para revisar hoje aqui.'}</h2>
    ${s.feitos ? `<p>${s.feitos} respostas · ${Math.round((s.acertos / s.feitos) * 100)}% lembradas de primeira${min ? ` · ${min} min` : ''}</p>` : ''}
    <p><a class="btn pri" href="#/flashcards">Voltar</a></p></div>`;
    atualizarContadores();
    return;
  }
  const c = s.fila[0];
  app.innerHTML = `<p><a href="#/flashcards">← Flashcards</a></p>
  <div class="linha" style="justify-content:space-between"><h1>${esc(titulo)}</h1><span class="dica">Faltam ${s.fila.length} · feitos ${s.feitos}</span></div>
  <div class="card carta"><div class="dica" style="font-size:12px">${esc(c.materia)}</div><div>${esc(c.frente)}</div>
    <div class="verso" id="verso" hidden>${esc(c.verso)}</div></div>
  <div id="acoesCarta"><button class="btn pri" style="width:100%;padding:14px" onclick="virarCard()">Mostrar resposta <span class="dica" style="color:#fff">(espaço)</span></button></div>`;
  s.virado = false;
}
function virarCard() {
  if (!sessaoCards || sessaoCards.virado) return;
  sessaoCards.virado = true;
  $('#verso').hidden = false;
  $('#acoesCarta').innerHTML = `<div class="botoes-carta">
    <button class="btn b0" onclick="avaliarCard(0)">❌ Errei<br><span class="dica">1</span></button>
    <button class="btn" onclick="avaliarCard(1)">😓 Difícil<br><span class="dica">2</span></button>
    <button class="btn" onclick="avaliarCard(2)">🙂 Bom<br><span class="dica">3</span></button>
    <button class="btn b3" onclick="avaliarCard(3)">😎 Fácil<br><span class="dica">4</span></button></div>`;
}
async function avaliarCard(nota) {
  const s = sessaoCards; if (!s || !s.virado) return;
  const c = s.fila.shift();
  s.virado = false;
  if (!c.revisto) { s.feitos++; if (nota > 0) s.acertos++; }
  if (nota === 0) { c.revisto = true; s.fila.push(c); } // errou: volta no fim da fila de hoje
  api(`flashcards/${c.id}/revisar`, { json: { nota } }).catch(() => {});
  mostrarCard();
}
document.addEventListener('keydown', (e) => {
  if (!location.hash.startsWith('#/flashcards/estudar') || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); virarCard(); }
  else if (['1', '2', '3', '4'].includes(e.key)) avaliarCard(+e.key - 1);
});

// Questão errada → flashcard
async function questaoParaCard() {
  const x = quiz.lista[quiz.i];
  const alts = (x.alternativas || []).map((a) => `${a.letra}) ${a.texto}`).join('\n');
  try {
    await api('flashcards', { json: { materia: x.materia, frente: x.enunciado + (alts ? '\n\n' + alts : ''), verso: `Gabarito: ${x.gabarito || '?'}` + (x.comentario ? '\n\n' + x.comentario : ''), origem: 'questao:' + x.id } });
    $('#btnCard').textContent = '✔ Virou flashcard'; $('#btnCard').disabled = true; atualizarContadores();
  } catch (e) { alert(e.message); }
}

// ================= Revisões das aulas (1, 7 e 30 dias) =================
rotas.revisoes = async () => {
  const [r, sg] = await Promise.all([api('revisoes'), api('revisoes/sugestoes')]);
  const nomeEtapa = { 1: '1º dia', 7: '7 dias', 30: '30 dias' };
  app.innerHTML = `<h1>🔁 Revisões</h1>
  <div class="card"><h2>🧠 Revisão inteligente (${sg.sugestoes.length})</h2>
    <p class="dica">Assuntos que o sistema separou para você: <b>🔥 com dificuldade</b> (muitos erros nas questões, nos flashcards ou na plataforma) e
    <b>🕰️ antigos</b> (aulas sem revisão há ${sg.antigo_dias} dias ou mais, matérias paradas há 2 semanas). ${sg.intervalo ? `De ${sg.intervalo} em ${sg.intervalo} minutos aparece um lembrete com um deles` : 'Os lembretes automáticos estão desligados'} — ajuste em <a href="#/config">Configurações</a>.</p>
    ${sg.sugestoes.length ? sg.sugestoes.map((x) => `<div class="resultado sug" data-chave="${esc(x.chave)}">${htmlSugestao(x)}</div>`).join('')
      : '<div class="vazio">Nenhum assunto pedindo revisão agora. 👏 Continue resolvendo questões e marcando as aulas: o sistema aprende onde você erra.</div>'}
  </div>
  <p class="dica">Toda aula que você marca como <b>estudada</b> volta aqui para revisar depois de <b>1 dia, 7 dias e 30 dias</b> — é o que faz o conteúdo ficar na memória até a prova.
  Revise rápido (mapa mental, resumo, flashcards ou questões) e clique em <b>Revisei</b>.</p>
  <div class="card"><h2>Para revisar hoje (${r.vencidas.length})</h2>
  ${r.vencidas.length ? `<table class="tabela"><tr><th>Aula</th><th>Matéria</th><th>Estudada</th><th>Revisão</th><th></th></tr>
  ${r.vencidas.map((v) => `<tr><td>${esc(v.titulo)}</td><td>${esc(v.materia)}</td><td class="dica">${fmtData(v.estudada)}</td>
    <td><span class="tag">${nomeEtapa[v.etapa]}</span></td>
    <td style="white-space:nowrap"><a class="btn peq" href="#/materias/${enc(v.materia || '')}">📁 Materiais</a>
    <a class="btn peq" href="#/questoes/${enc(v.materia || '')}/todas">✍️ Questões</a>
    <button class="btn peq pri" onclick="revisei(${v.aula_id}, ${v.etapa}, this)">✅ Revisei</button></td></tr>`).join('')}</table>`
    : '<div class="vazio">Nada para revisar hoje. 🎉</div>'}</div>
  <div class="duas"><div class="card"><h2>Próximos 14 dias</h2>
    ${r.proximas.length ? `<table class="tabela">${r.proximas.map((p) => `<tr><td>${new Date(p.data + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</td><td>${p.aulas} aula(s)</td></tr>`).join('')}</table>` : '<p class="dica">Nada agendado.</p>'}</div>
  <div class="card"><h2>Últimas revisões feitas</h2>
    ${r.feitas.length ? `<table class="tabela">${r.feitas.map((f) => `<tr><td>${esc(f.titulo)}<div class="dica">${esc(f.materia)}</div></td><td><span class="tag">${nomeEtapa[f.etapa]}</span></td><td class="dica">${fmtData(f.feita_em)}</td></tr>`).join('')}</table>` : '<p class="dica">Nenhuma ainda.</p>'}</div></div>`;
};
const tagSugestao = (t) => t === 'dificuldade' ? '<span class="tag t-dif">🔥 dificuldade</span>' : '<span class="tag t-antigo">🕰️ antigo</span>';
function htmlSugestao(x, compacto) {
  const m = enc(x.materia || '');
  return `<div><b>${esc(x.assunto)}</b> ${tagSugestao(x.tipo)}${x.materia && x.materia !== x.assunto ? `<span class="tag">${esc(x.materia)}</span>` : ''}</div>
  <div class="dica">${esc(x.motivo)}</div>
  <p class="linha" style="margin:8px 0 0;gap:6px">
    <a class="btn peq" href="#/busca/${enc(x.busca || x.assunto)}" onclick="fecharLembrete()">📖 Material</a>
    ${x.materia ? `<a class="btn peq" href="#/questoes/${m}/${x.tipo === 'dificuldade' ? 'erradas' : 'todas'}" onclick="fecharLembrete()">✍️ Questões</a>
    <a class="btn peq" href="#/flashcards/estudar/${m}" onclick="fecharLembrete()">🃏 Flashcards</a>` : ''}
    <button class="btn peq" onclick='revisarComIA(${esc(JSON.stringify({ assunto: x.assunto, materia: x.materia, motivo: x.motivo, tipo: x.tipo }))})'>🤖 Revisão rápida com IA</button>
    ${compacto ? '' : '<span style="flex:1"></span>'}
    <button class="btn peq pri" onclick='sugestaoFeita(${esc(JSON.stringify({ chave: x.chave, aula_id: x.aula_id || 0 }))}, this)'>✅ Revisei</button>
    <button class="btn peq" onclick="sugestaoAdiar(${js(x.chave)}, this)">⏰ Amanhã</button></p>`;
}
async function sugestaoFeita(x, b) {
  await api('revisoes/sugestoes', { json: { chave: x.chave, acao: 'feita', aula_id: x.aula_id } });
  sumirSugestao(b, '✔ Revisado — ótimo!');
}
async function sugestaoAdiar(chave, b) {
  await api('revisoes/sugestoes', { json: { chave, acao: 'adiar', horas: 24 } });
  sumirSugestao(b, '⏰ Fica para amanhã.');
}
function sumirSugestao(b, msg) {
  const caixa = b.closest('.sug, #lembrete');
  if (caixa?.id === 'lembrete') { caixa.querySelector('.corpo').innerHTML = `<p>${msg}</p>`; setTimeout(fecharLembrete, 1500); }
  else if (caixa) { caixa.style.opacity = .4; caixa.querySelectorAll('button,a').forEach((e) => (e.style.pointerEvents = 'none')); }
  atualizarContadores();
}
function revisarComIA(x) {
  fecharLembrete();
  window._perguntaPronta = `Quero revisar "${x.assunto}"${x.materia && x.materia !== x.assunto ? ` (${x.materia})` : ''} para concurso. ${x.tipo === 'dificuldade' ? 'Estou com dificuldade nesse assunto: ' + x.motivo : 'Faz tempo que estudei.'}
Faça uma revisão rápida e simples: os pontos principais em tópicos, as pegadinhas que mais caem e, no fim, 3 questões estilo prova com gabarito comentado.`;
  location.hash = '#/ia';
}

// ---- Lembrete automático: de tempos em tempos pede para revisar um assunto ----
function fecharLembrete() { $('#lembrete')?.remove(); }
async function verificarLembrete() {
  if (crono.fase === 'foco' && !crono.pausado) return; // não atrapalha o bloco de foco; aparece na pausa
  if ($('#lembrete')) return;
  let r;
  try { r = await api('revisoes/lembrete'); } catch { return; }
  if (!r.sugestao) return;
  const x = r.sugestao;
  document.body.insertAdjacentHTML('beforeend', `<div id="lembrete" class="lembrete"><button class="fechar" onclick="fecharLembrete()">✕</button>
    <div class="dica">🔔 Hora de revisar${r.total > 1 ? ` · <a href="#/revisoes" onclick="fecharLembrete()">ver as ${r.total} sugestões</a>` : ''}</div>
    <div class="corpo">${htmlSugestao(x, true)}</div></div>`);
  bip();
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification('🔔 Hora de revisar: ' + x.assunto, { body: x.motivo });
    n.onclick = () => { window.focus(); n.close(); };
  }
}
setTimeout(verificarLembrete, 20000); setInterval(verificarLembrete, 3 * 60000);

async function revisei(aula, etapa, b) {
  b.disabled = true;
  await api('revisoes', { json: { aula_id: aula, etapa } });
  b.closest('tr').style.opacity = .4; b.textContent = '✔'; atualizarContadores();
}

// ================= Cronômetro (Pomodoro) na barra lateral =================
const CRONO_KEY = 'estudos-cronometro';
let crono = JSON.parse(localStorage.getItem(CRONO_KEY) || 'null') || { fase: 'parado', foco: 25, pausa: 5, materia: '', fim: 0, inicio: 0, restante: 0 };
const salvarCrono = () => localStorage.setItem(CRONO_KEY, JSON.stringify(crono));
const doisDig = (n) => String(n).padStart(2, '0');
function bip() {
  try {
    const ctx = new AudioContext();
    [0, 0.25, 0.5].forEach((t) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; g.gain.value = 0.15; o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.15); });
  } catch { /* sem áudio */ }
}
function avisar(texto) {
  bip();
  if ('Notification' in window && Notification.permission === 'granted') new Notification('Estudos', { body: texto });
}
function desenharCrono() {
  const el = $('#timer');
  const restante = crono.fase === 'parado' ? crono.foco * 60000 : crono.pausado ? crono.restante : Math.max(0, crono.fim - Date.now());
  const s = Math.round(restante / 1000);
  el.className = 'timer ' + (crono.fase === 'foco' ? 'foco' : crono.fase === 'pausa' ? 'pausa' : '');
  const rel = `${doisDig(Math.floor(s / 60))}:${doisDig(s % 60)}`;
  if (!el.dataset.montado) {
    el.dataset.montado = 1;
    el.innerHTML = `<div class="dica" id="crFase"></div><div class="relogio" id="crRel"></div>
      <input type="text" id="crMat" list="dlMaterias" placeholder="Matéria que vai estudar">
      <div class="linha" id="crBotoes"></div><div class="dica" id="crHoje" style="text-align:center;margin-top:4px"></div>`;
    $('#crMat').value = crono.materia;
    $('#crMat').onchange = (e) => { crono.materia = e.target.value.trim(); salvarCrono(); };
  }
  $('#crRel').textContent = rel;
  $('#crFase').textContent = crono.fase === 'foco' ? `🍅 Foco${crono.pausado ? ' (pausado)' : ''}` : crono.fase === 'pausa' ? '☕ Pausa' : `⏱️ Cronômetro ${crono.foco}/${crono.pausa} min`;
  const btns = crono.fase === 'parado'
    ? `<button class="btn peq pri" onclick="iniciarCrono()">▶ Começar</button><button class="btn peq" onclick="configCrono()" title="Tempo de foco e pausa">⚙️</button>`
    : `<button class="btn peq" onclick="pausarCrono()">${crono.pausado ? '▶' : '⏸'}</button><button class="btn peq" onclick="pararCrono()" title="Parar e salvar o tempo">⏹</button>${crono.fase === 'pausa' ? '<button class="btn peq" onclick="iniciarCrono()" title="Pular a pausa">⏭</button>' : ''}`;
  if ($('#crBotoes').dataset.html !== btns) { $('#crBotoes').innerHTML = btns; $('#crBotoes').dataset.html = btns; }
  if (crono.fase !== 'parado') document.title = `${rel} ${crono.fase === 'foco' ? '🍅' : '☕'} Estudos`;
  else if (document.title !== 'Estudos Pendrive') document.title = 'Estudos Pendrive';
}
function iniciarCrono() {
  crono.materia = $('#crMat').value.trim();
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  Object.assign(crono, { fase: 'foco', inicio: Date.now(), fim: Date.now() + crono.foco * 60000, pausado: false });
  salvarCrono(); desenharCrono();
}
function pausarCrono() {
  if (crono.pausado) { crono.fim = Date.now() + crono.restante; crono.pausado = false; }
  else { crono.restante = Math.max(0, crono.fim - Date.now()); crono.pausado = true; }
  salvarCrono(); desenharCrono();
}
async function registrarFoco(minutos) {
  if (minutos < 1) return;
  const ini = new Date(crono.inicio);
  const inicio = `${ini.toLocaleDateString('sv')} ${ini.toTimeString().slice(0, 8)}`;
  await api('sessoes', { json: { materia: crono.materia || 'Geral', minutos, inicio, tipo: 'foco' } }).catch(() => {});
  atualizarHojeCrono();
}
function pararCrono() {
  if (crono.fase === 'foco') {
    const feito = crono.foco * 60000 - (crono.pausado ? crono.restante : Math.max(0, crono.fim - Date.now()));
    registrarFoco(Math.floor(feito / 60000));
  }
  Object.assign(crono, { fase: 'parado', pausado: false }); salvarCrono(); desenharCrono();
}
function configCrono() {
  const f = prompt('Minutos de FOCO (ex.: 25, 50):', crono.foco); if (!f) return;
  const p = prompt('Minutos de PAUSA (ex.: 5, 10):', crono.pausa); if (!p) return;
  crono.foco = Math.max(1, Math.min(180, +f || 25)); crono.pausa = Math.max(1, Math.min(60, +p || 5)); salvarCrono(); desenharCrono();
}
async function atualizarHojeCrono() {
  try {
    const r = await api('sessoes/resumo');
    $('#crHoje').textContent = `Hoje: ${fmtMin(r.hoje)}${r.meta ? ` de ${fmtMin(r.meta)} (${Math.min(100, Math.round((r.hoje / r.meta) * 100))}%)` : ''}`;
  } catch { /* desligado */ }
}
setInterval(() => {
  if (crono.fase !== 'parado' && !crono.pausado && Date.now() >= crono.fim) {
    // outra aba já tratou o fim deste bloco?
    const salvo = JSON.parse(localStorage.getItem(CRONO_KEY) || 'null');
    if (salvo && (salvo.fase !== crono.fase || salvo.fim !== crono.fim)) { crono = salvo; desenharCrono(); return; }
    if (crono.fase === 'foco') {
      registrarFoco(crono.foco);
      Object.assign(crono, { fase: 'pausa', fim: Date.now() + crono.pausa * 60000 });
      avisar(`🍅 ${crono.foco} min de foco concluídos! Hora da pausa de ${crono.pausa} min.`);
    } else {
      Object.assign(crono, { fase: 'parado' });
      avisar('☕ Pausa encerrada. Bora para o próximo bloco!');
    }
    salvarCrono();
  }
  desenharCrono();
}, 1000);
window.addEventListener('storage', (e) => { if (e.key === CRONO_KEY) { crono = JSON.parse(e.newValue); desenharCrono(); } });
desenharCrono(); atualizarHojeCrono(); carregarMaterias(); atualizarContadores(); setInterval(atualizarContadores, 60000);

// o início (verificar + navegar) fica no fim de novidades.js, que é carregado depois deste arquivo

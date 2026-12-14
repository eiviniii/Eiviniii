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
const tipoIcone = (t) => ({ 'Apresentação': '📊', 'Exercícios': '📝', 'Mapa mental': '🧠' }[t] || '📄');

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
window.addEventListener('hashchange', navegar);

// ---------------- Painel ----------------
rotas.painel = async () => {
  const p = await api('painel');
  const a = p.atual || {};
  const resolvidas = a.questoes ?? ((a.acertos ?? 0) + (a.erros ?? 0) || null);
  const taxa = a.acertos != null && resolvidas ? Math.round((a.acertos / resolvidas) * 100) : null;
  const hist = [...(p.historico || [])].reverse().slice(-30);
  const maxMin = Math.max(1, ...hist.map((h) => h.tempo_hoje_min || 0));

  app.innerHTML = `
  <h1>Painel de estudos</h1>
  ${!p.atual ? `<div class="aviso">Ainda não há dados da plataforma. Entre no Prodez Concursos com a extensão instalada e clique em <b>Capturar painel</b>. Veja <a href="#/config">Configurações → Como usar</a>.</div>` :
    `<p class="dica">Última leitura da plataforma: ${esc(a.capturado_em)}</p>`}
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
  </div>`;
};

// ---------------- Cursos ----------------
rotas.cursos = async (id) => {
  if (id) return cursoDetalhe(id);
  const cursos = await api('cursos');
  app.innerHTML = `<h1>Meus cursos</h1>
  ${cursos.length ? `<div class="lista-mat">${cursos.map((c) => `
    <div class="card" onclick="location.hash='#/cursos/${c.id}'"><h2>${esc(c.nome)}</h2>
    <div class="dica">${c.semanas || 0} semanas · ${c.aulas} aulas</div>
    <div class="progresso"><div style="width:${c.aulas ? (c.estudadas / c.aulas) * 100 : 0}%"></div></div>
    <div class="dica">${c.estudadas} de ${c.aulas} estudadas</div></div>`).join('')}</div>` :
    `<div class="vazio">Nenhum curso ainda. Abra o cronograma do curso na plataforma e clique em <b>Capturar cronograma</b> na extensão.</div>`}`;
};

async function cursoDetalhe(id) {
  const { curso, aulas } = await api('cursos/' + id);
  const semanas = {};
  aulas.forEach((a) => ((semanas[a.semana || 0] ??= {})[a.dia || 'Sem dia'] ??= []).push(a));
  aulas.forEach((a) => { a.feita = !!(a.estudada_em || a.concluida); });
  const feitas = aulas.filter((a) => a.feita).length;
  // abre a primeira semana (numerada) que ainda tem aula pendente
  const semanaAtual = aulas.find((a) => !a.feita && a.semana)?.semana ?? aulas.find((a) => !a.feita)?.semana;
  app.innerHTML = `<p><a href="#/cursos">← Cursos</a></p>
  <div class="linha" style="justify-content:space-between"><h1>${esc(curso.nome)}</h1>
    <button class="btn perigo peq" onclick="apagarCurso(${curso.id})">Apagar curso</button></div>
  <div class="progresso"><div style="width:${aulas.length ? (feitas / aulas.length) * 100 : 0}%"></div></div>
  <p class="dica">${feitas} de ${aulas.length} aulas estudadas. Clique numa aula para ver materiais, vídeo e anotações.</p>
  ${Object.keys(semanas).sort((a, b) => a - b).map((s) => {
    const dias = semanas[s];
    const total = Object.values(dias).flat();
    return `<details class="semana" ${+s === semanaAtual ? 'open' : ''}><summary>${+s ? 'Semana ' + s : 'Extras e bônus'}
      <span class="tag">${total.filter((a) => a.feita).length}/${total.length}</span></summary>
      <div class="dias">${Object.entries(dias).map(([dia, lista]) => `
        <div class="dia"><h4>${esc(dia)} <span class="tag">${lista.length} aulas</span></h4>
        ${lista.map((a) => `<div class="aula ${a.feita ? 'feita' : ''}" onclick="abrirAula(${a.id}, ${curso.id})">
          <div class="mat">${a.feita ? '✅ ' : ''}${esc(a.materia || 'Matéria?')}</div>
          <div>${esc(a.titulo)}</div>
          <div class="prof">${esc(a.professor || '')} ${a.arquivos ? `· 📄${a.arquivos}` : ''} ${a.videos ? `· 🎬${a.videos}` : ''}</div>
        </div>`).join('')}</div>`).join('')}</div></details>`;
  }).join('')}`;
  window._aulas = Object.fromEntries(aulas.map((a) => [a.id, a]));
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
    <td class="dica">${f.semana ? 'S' + f.semana + ' ' : ''}${esc(f.aula || '')}</td><td class="dica">${fmtData(f.criado_em)}</td>
    <td><a class="btn peq" href="#/ia/${f.id}" title="Perguntar à IA sobre este arquivo">🤖</a></td></tr>`).join('')}</table>`;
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
    <p class="linha"><a class="btn" href="#/questoes/${enc(nome)}">✍️ Resolver questões desta matéria</a> <a class="btn" href="#/busca">🔎 Pesquisar no conteúdo</a> <a class="btn" href="#/ia">🤖 Perguntar à IA</a></p>
    ${tipos.map((t) => { const l = arqs.filter((f) => f.tipo === t); return l.length ? `<div class="card"><h2>${tipoIcone(t)} ${t} (${l.length})</h2>${listaArquivos(l)}</div>` : ''; }).join('')}
    ${outros.length ? `<div class="card"><h2>📄 Outros (${outros.length})</h2>${listaArquivos(outros)}</div>` : ''}
    ${vids.length ? `<div class="card"><h2>🎬 Vídeos (${vids.length})</h2>${vids.map((v) => `<p><button class="btn" onclick="tocarVideo(${js(v.caminho)},${js(v.titulo)})">▶ ${esc(v.titulo)}</button> <span class="dica">${fmtData(v.criado_em)} · ${fmtTam(v.tamanho)}</span></p>`).join('')}</div>` : ''}
    ${!arqs.length && !vids.length ? '<div class="vazio">Nada salvo para esta matéria ainda.</div>' : ''}`;
    return;
  }
  const mats = await api('materias');
  app.innerHTML = `<h1>Matérias</h1>
  ${mats.length ? `<div class="lista-mat">${mats.map((m) => `<div class="card" onclick="location.hash='#/materias/${enc(m.materia)}'">
    <h2>📁 ${esc(m.materia)}</h2><div class="dica">${m.arquivos} arquivos · ${m.videos} vídeos</div>
    ${m.aulas ? `<div class="progresso"><div style="width:${(m.estudadas / m.aulas) * 100}%"></div></div><div class="dica">${m.estudadas}/${m.aulas} aulas estudadas</div>` : ''}
  </div>`).join('')}</div>` : '<div class="vazio">Nenhuma matéria ainda.</div>'}`;
};

// ---------------- Busca ----------------
rotas.busca = async (termo = '') => {
  app.innerHTML = `<h1>Pesquisar</h1>
  <form class="linha" onsubmit="event.preventDefault(); location.hash='#/busca/'+encodeURIComponent($('#q').value)">
    <input type="search" id="q" value="${esc(termo)}" placeholder="Ex.: princípios da administração pública, crase, regra de três…" autofocus>
    <button class="btn pri">Pesquisar</button></form>
  <p class="dica">Procura dentro do texto de todas as apresentações, exercícios e mapas mentais em PDF, nos nomes das aulas e nas suas anotações. Para ver o que estudou num dia, use o <a href="#/diario">Diário</a>.</p>
  <div id="res"></div>`;
  if (!termo) return;
  const r = await api('busca?q=' + enc(termo));
  const total = r.arquivos.length + r.aulas.length + r.anotacoes.length;
  $('#res').innerHTML = !total ? '<div class="vazio">Nada encontrado.</div>' : `
  ${r.arquivos.length ? `<div class="card"><h2>No conteúdo dos materiais (${r.arquivos.length})</h2>${r.arquivos.map((f) => `
    <div class="resultado"><a href="javascript:void 0" onclick="abrirArquivo(${js(f.caminho)},${js(f.nome)})"><b>${tipoIcone(f.tipo)} ${esc(f.nome)}</b></a>
    <span class="tag">${esc(f.materia)}</span>${f.semana ? `<span class="tag">Semana ${f.semana}</span>` : ''}<span class="dica">${fmtData(f.criado_em)}</span>
    <a class="btn peq" href="#/ia/${f.id}">🤖 Explicar</a>
    <div class="trecho">${esc(f.trecho).replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>')}</div></div>`).join('')}</div>` : ''}
  ${r.aulas.length ? `<div class="card"><h2>Aulas (${r.aulas.length})</h2><table class="tabela">${r.aulas.map((a) => `<tr>
    <td>${a.estudada_em ? '✅' : '⬜'}</td><td><a href="#/cursos/${a.curso_id}">${esc(a.titulo)}</a></td><td>${esc(a.materia)}</td><td class="dica">${esc(a.curso)} · S${a.semana} ${esc(a.dia)}</td></tr>`).join('')}</table></div>` : ''}
  ${r.anotacoes.length ? `<div class="card"><h2>Anotações (${r.anotacoes.length})</h2>${r.anotacoes.map((n) => `<div class="resultado">${esc(n.texto)}<div class="dica">${esc(n.aula || '')} · ${fmtData(n.criado_em)}</div></div>`).join('')}</div>` : ''}`;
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
    ${dia.anotacoes.length ? `<h3>Anotações</h3>${dia.anotacoes.map((n) => `<p>📝 ${esc(n.texto)} <span class="dica">${esc(n.aula || '')}</span></p>`).join('')}` : ''}
  </div></div>`;
};

// ---------------- Vídeos ----------------
rotas.videos = async () => {
  const vids = await api('videos');
  app.innerHTML = `<h1>Vídeos offline</h1>
  <p class="dica">Gravados pela extensão enquanto você assistia. Ficam em <code>dados/videos/&lt;matéria&gt;</code> no pendrive.</p>
  ${vids.length ? `<div class="card"><table class="tabela"><tr><th></th><th>Aula</th><th>Matéria</th><th>Gravado</th><th>Tamanho</th><th></th></tr>
  ${vids.map((v) => `<tr><td><button class="btn peq pri" onclick="tocarVideo(${js(v.caminho)},${js(v.titulo)})">▶</button></td><td>${esc(v.titulo)}</td>
    <td>${esc(v.materia)}</td><td class="dica">${fmtData(v.criado_em)}</td><td class="dica">${fmtTam(v.tamanho)}</td>
    <td><button class="btn peq perigo" onclick="apagarVideo(${v.id})">Apagar</button></td></tr>`).join('')}</table></div>` : '<div class="vazio">Nenhum vídeo gravado ainda. Na aula, clique em <b>Gravar vídeo</b> na extensão.</div>'}`;
};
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
  <div class="card"><h2>📖 Como usar</h2><ol>
    <li>Coloque o pendrive e dê dois cliques em <b>INICIAR-ESTUDOS.bat</b> (Windows). Esta página abre sozinha.</li>
    <li>Instale a extensão uma vez em cada navegador (Chrome e Opera): veja <b>LEIA-ME.txt</b> no pendrive.</li>
    <li>Entre no Prodez Concursos. No <b>início</b> (painel), clique no ícone da extensão → <b>Capturar painel</b>.</li>
    <li>Abra o <b>cronograma</b> do curso → <b>Capturar cronograma</b>. As aulas aparecem em <a href="#/cursos">Cursos</a>, por semana e dia.</li>
    <li>Em cada <b>videoaula</b> → <b>Baixar materiais</b> (apresentação, exercícios e mapa mental vão para a pasta da matéria).</li>
    <li>Para ter o vídeo offline → <b>Gravar vídeo</b> e deixe a aula tocando; clique em <b>Parar</b> no fim.</li>
    <li>Se a extensão não reconhecer algum número da tela, use <b>Ensinar campo</b> nela e clique no número certo na página — ela aprende.</li>
  </ol><p class="dica">Pasta de dados: <code>${esc(st.dados)}</code></p></div>`;
};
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
  app.innerHTML = `<h1>✍️ Banco de questões</h1>
  <p class="dica">As listas de <b>Exercícios</b> baixadas viram questões automaticamente (enunciado, alternativas e gabarito). Seus acertos e erros ficam salvos.</p>
  <div class="card"><div class="linha">
    <a class="btn pri" href="#/questoes/__todas/novas">▶ Questões novas (todas as matérias)</a>
    <a class="btn" href="#/questoes/__todas/erradas">🔁 Refazer as que errei</a>
    <a class="btn" href="#/questoes/__todas/todas">🎲 Aleatórias</a></div></div>
  ${r.materias.length ? `<div class="lista-mat">${r.materias.map((m) => {
    const resp = m.respondidas || 0, pct = resp ? Math.round((m.acertos / resp) * 100) : null;
    return `<div class="card"><h2>${esc(m.materia)}</h2>
      <div class="dica">${m.total} questões · ${resp} respondidas${m.sem_gabarito ? ` · ${m.sem_gabarito} sem gabarito` : ''}</div>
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
  quiz = { lista, i: 0, acertos: 0, erros: 0, materia, modo };
  mostrarQuestao();
}

function mostrarQuestao() {
  const { lista, i, materia } = quiz;
  const titulo = materia === '__todas' ? 'Todas as matérias' : materia;
  if (i >= lista.length) {
    const tot = quiz.acertos + quiz.erros;
    app.innerHTML = `<p><a href="#/questoes">← Questões</a></p><h1>${esc(titulo)}</h1>
    <div class="card"><h2>${lista.length ? '🏁 Fim da rodada' : 'Nada por aqui'}</h2>
    ${tot ? `<p>✅ ${quiz.acertos} acertos · ❌ ${quiz.erros} erros · <b>${Math.round((quiz.acertos / tot) * 100)}%</b></p>` : `<p class="dica">${lista.length ? '' : 'Não há questões nesse filtro.'}</p>`}
    <p class="linha"><a class="btn pri" href="#/questoes">Voltar</a>${quiz.erros ? `<a class="btn" href="#/questoes/${enc(materia)}/erradas">🔁 Refazer erradas</a>` : ''}</p></div>`;
    return;
  }
  const x = lista[i];
  const opcoes = x.tipo === 'CE' ? [['Certo', 'Certo'], ['Errado', 'Errado']] : x.alternativas.map((a) => [a.letra, `<b>${esc(a.letra)})</b> ${esc(a.texto)}`]);
  app.innerHTML = `<p><a href="#/questoes">← Questões</a></p>
  <div class="linha" style="justify-content:space-between"><h1>${esc(titulo)}</h1><span class="dica">Questão ${i + 1} de ${lista.length} · ✅ ${quiz.acertos} · ❌ ${quiz.erros}</span></div>
  <div class="card">
    <div class="dica">${esc(x.materia)} · ${esc(x.arquivo || '')} · nº ${x.numero}${x.vezes ? ` · já respondida ${x.vezes}x` : ''}</div>
    <p style="white-space:pre-wrap;font-size:16px">${esc(x.enunciado)}</p>
    <div id="opcoes">${opcoes.map(([v, h]) => `<button class="btn alt" data-v="${esc(v)}" onclick="responder(${js(v)})">${h}</button>`).join('')}</div>
    <div id="retorno"></div>
  </div>`;
}

async function responder(v) {
  const x = quiz.lista[quiz.i];
  document.querySelectorAll('#opcoes .alt').forEach((b) => (b.disabled = true));
  const r = await api(`questoes/${x.id}/responder`, { json: { resposta: v } });
  const marcar = (val, cls) => document.querySelector(`#opcoes .alt[data-v="${CSS.escape(val)}"]`)?.classList.add(cls);
  if (r.correta === 1) { quiz.acertos++; marcar(v, 'certa'); }
  else if (r.correta === 0) { quiz.erros++; marcar(v, 'errada'); marcar(r.gabarito, 'certa'); }
  const pergunta = `Explique esta questão de forma simples, dizendo por que a resposta correta é ${r.gabarito || '(descubra qual é)'} e por que as outras estão erradas:\n\n${x.enunciado}\n${(x.alternativas || []).map((a) => a.letra + ') ' + a.texto).join('\n')}`;
  $('#retorno').innerHTML = `<p style="margin-top:12px"><b>${r.correta === 1 ? '✅ Acertou!' : r.correta === 0 ? `❌ Errou. Gabarito: ${esc(r.gabarito)}` : '⚠️ Esta questão está sem gabarito no PDF.'}</b></p>
    ${r.comentario ? `<p class="dica" style="white-space:pre-wrap">${esc(r.comentario)}</p>` : ''}
    <p class="linha"><button class="btn pri" onclick="quiz.i++; mostrarQuestao()">Próxima →</button>
    <button class="btn" onclick='explicarQuestao(${esc(JSON.stringify(pergunta))})'>🤖 Explicar com IA</button></p><div id="explica"></div>`;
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
    if (r.ia) {
      msg('Analisando com IA… (pode levar até 2 minutos em editais grandes)');
      await api(`editais/${r.id}/analisar`, { method: 'POST' }).catch((e) => alert('Análise com IA falhou: ' + e.message + '\nMostrando só as datas encontradas.'));
    }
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

// ---------------- Início (fica no fim: todas as abas já registradas) ----------------
verificar(); setInterval(verificar, 15000);
navegar();

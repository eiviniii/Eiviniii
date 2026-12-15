// Estudos Pendrive — novidades: edital visual, Google Agenda, Evolução (estatísticas e conquistas),
// Simulado no formato do edital, e apagar/renomear matérias, cursos e aulas.

const CORES = ['#4c6ef5', '#12b886', '#f59f00', '#e64980', '#7950f2', '#15aabf', '#fa5252', '#82c91e', '#fd7e14', '#be4bdb', '#228be6', '#40c057'];
const hojeISO = () => new Date().toLocaleDateString('sv');
const diasAte = (d) => Math.round((new Date(d + 'T00:00') - new Date(hojeISO() + 'T00:00')) / 864e5);
const numero = (v) => { const m = String(v ?? '').replace(/\.(?=\d{3})/g, '').match(/\d+/); return m ? +m[0] : 0; };
const anel = (pct, centro, tam = 120, corAnel = 'var(--pri)') => `<div class="anel-g" style="--p:${Math.max(0, Math.min(100, pct))};--t:${tam}px;--c:${corAnel}"><div>${centro}</div></div>`;

function linkGoogle(titulo, data, desc = '') {
  const d = data.replace(/-/g, '');
  const fim = new Date(data + 'T12:00'); fim.setDate(fim.getDate() + 1);
  const p = new URLSearchParams({ action: 'TEMPLATE', text: titulo, dates: `${d}/${fim.toLocaleDateString('sv').replace(/-/g, '')}`, details: desc });
  return 'https://calendar.google.com/calendar/render?' + p;
}
const IMPORTAR_GOOGLE = 'https://calendar.google.com/calendar/u/0/r/settings/export';

const iconeEtapa = (n) => [[/objetiva/i, '✍️'], [/discurs|reda[cç]/i, '📝'], [/f[ií]sic|taf|aptid/i, '🏃'], [/psic/i, '🧠'], [/m[eé]dic|sa[uú]de|odonto/i, '🩺'],
  [/investiga|social|vida pregressa/i, '🕵️'], [/t[ií]tulo/i, '🎓'], [/curso|forma[cç]/i, '🎖️'], [/toxic/i, '🧪'], [/oral|entrevista/i, '🎤'], [/pr[aá]tic/i, '🛠️']].find(([r]) => r.test(n || ''))?.[1] || '📌';
const iconeTAF = (n) => [[/corr|cooper|metros|km|resist/i, '🏃'], [/barra|fixa/i, '💪'], [/abdom/i, '🤸'], [/flex[aã]o|apoio/i, '🏋️'],
  [/nata|nado|piscina|aqu[aá]t/i, '🏊'], [/salto|impuls/i, '🦘'], [/equil/i, '🧘'], [/velocid|shuttle|vai.?e.?vem/i, '⚡']].find(([r]) => r.test(n || ''))?.[1] || '⏱️';
const iconeEvento = (n) => [[/local/i, '📍'], [/inscri/i, '📝'], [/isen/i, '🆓'], [/pagamento|boleto|taxa/i, '💳'], [/prova|objetiva/i, '✍️'], [/gabarito/i, '✅'], [/recurso/i, '⚖️'],
  [/resultado|classifica/i, '🏆'], [/f[ií]sic|taf/i, '🏃'], [/m[eé]dic|sa[uú]de/i, '🩺'], [/psic/i, '🧠'], [/homolog/i, '📣'], [/convoca|matr[ií]cula|posse/i, '🎖️']].find(([r]) => r.test(n || ''))?.[1] || '📅';

// ======================= EDITAL (visual) =======================
rotas.edital = async (id, sub) => {
  if (id) return editalDetalhe(id);
  const lista = await api('editais');
  const comAnalise = await Promise.all(lista.map((e) => api('editais/' + e.id).catch(() => null)));
  app.innerHTML = `<h1>📜 Editais</h1>
  <div class="card soltar-edital">
    <div class="linha" style="gap:18px;align-items:center">
      <div style="font-size:46px">📄</div>
      <div style="flex:1;min-width:240px"><h2 style="margin:0 0 4px">Mande o edital em PDF</h2>
      <div class="dica">Eu leio tudo e transformo em painel: contagem regressiva, linha do tempo, vagas, pesos das matérias, TAF e o que mais importa. As datas vão para o seu Google Agenda com um clique.</div></div>
      <input type="file" id="arqEdital" accept="application/pdf" style="max-width:260px"><button class="btn pri" id="bEdital" onclick="enviarEdital()">Enviar e analisar</button>
    </div><p id="msgEdital" class="dica"></p></div>
  ${lista.length ? `<div class="lista-mat">${lista.map((e, i) => {
    const a = comAnalise[i]?.analise;
    const prox = (a?.cronograma || []).filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.data || '') && c.data >= hojeISO()).sort((x, y) => x.data.localeCompare(y.data))[0];
    const vagas = (a?.cargos || []).reduce((s, c) => s + numero(c.vagas), 0);
    return `<div class="card ed-card" onclick="location.hash='#/edital/${e.id}'">
      <div class="ed-faixa">${esc(a?.banca || e.banca || 'Edital')}</div>
      <h2>${esc(a?.concurso || e.concurso || e.nome)}</h2><div class="dica">${esc(a?.orgao || e.orgao || '')}</div>
      <div class="ed-mini">${vagas ? `<span>👥 <b>${vagas}</b> vagas</span>` : ''}${a?.cargos?.[0]?.salario ? `<span>💰 ${esc(a.cargos[0].salario)}</span>` : ''}</div>
      ${prox ? `<div class="ed-prox"><b>${diasAte(prox.data) || 'HOJE'}</b><span>${diasAte(prox.data) ? 'dias para' : ''} ${iconeEvento(prox.evento)} ${esc(prox.evento)}</span></div>` : `<div class="dica">${e.analisado ? 'Sem datas futuras' : '⚡ leitura automática'}</div>`}
    </div>`; }).join('')}</div>` : ''}`;
};

function editalTopicosFeitos(id) { try { return new Set(JSON.parse(localStorage.getItem('edital-topicos-' + id) || '[]')); } catch { return new Set(); } }
function marcarTopico(id, chave, el) {
  const s = editalTopicosFeitos(id);
  el.checked ? s.add(chave) : s.delete(chave);
  localStorage.setItem('edital-topicos-' + id, JSON.stringify([...s]));
  desenharProgressoConteudo(id);
  if (pedirIA) destrincharIA(e.id);
}
function desenharProgressoConteudo(id) {
  const s = editalTopicosFeitos(id);
  document.querySelectorAll('[data-disc]').forEach((d) => {
    const tot = +d.dataset.total, feitos = [...s].filter((k) => k.startsWith(d.dataset.disc + '|')).length;
    d.querySelector('.enc').style.width = (tot ? (100 * feitos) / tot : 0) + '%';
    d.querySelector('.num').textContent = `${feitos}/${tot}`;
  });
  const tot = [...document.querySelectorAll('[data-disc]')].reduce((a, d) => a + +d.dataset.total, 0);
  const el = $('#pctConteudo'); if (el) el.textContent = tot ? Math.round((100 * s.size) / tot) + '%' : '—';
}

async function editalDetalhe(id) {
  const e = await api('editais/' + id);
  const a = e.analise;
  const botoes = `<span class="linha" style="flex:none"><a class="btn pri" href="/edital-pdf.html?id=${e.id}" target="_blank" title="Resumo completo do edital, formatado para salvar em PDF ou imprimir">📥 Baixar resumo em PDF</a><a class="btn" href="${url(e.caminho)}" target="_blank">📄 Edital original</a>
    <button class="btn" onclick="reanalisar(${e.id}, this)">🤖 ${a ? 'Analisar de novo' : 'Analisar com IA'}</button>
    <button class="btn perigo" onclick="apagarEdital(${e.id})">🗑️</button></span>`;
  if (!a) {
    app.innerHTML = `<p><a href="#/edital">← Editais</a></p><div class="linha" style="justify-content:space-between"><h1>${esc(e.nome)}</h1>${botoes}</div>
    <div class="aviso">${e.caracteres ? 'O texto deste edital é curto demais para ler.' : 'Não consegui ler texto deste PDF (parece escaneado/imagem).'} Clique em <b>Analisar com IA</b> ou envie o PDF original do site da banca.</div>
    <details class="card"><summary><b>🔎 Datas que aparecem no texto</b></summary>${datasHTML(e.datas)}</details>`;
    return;
  }
  // leitura automática (sem IA): mostra o painel e, se houver chave, já pede à IA para destrinchar
  const pedirIA = !e.ia && (sessionStorage.getItem('analisar-edital-' + id) || '') === '1';
  sessionStorage.removeItem('analisar-edital-' + id);
  const po = a.prova_objetiva || {}, taf = a.taf || {}, pd = a.prova_discursiva || {};
  const eventos = (a.cronograma || []).map((c) => ({ ...c, ok: /^\d{4}-\d{2}-\d{2}$/.test(c.data || '') }));
  const futuros = eventos.filter((c) => c.ok && c.data >= hojeISO()).sort((x, y) => x.data.localeCompare(y.data));
  const prova = futuros.find((c) => /prova\s*objetiva|aplica[cç][aã]o.*prova|data.*prova/i.test(c.evento)) || futuros.find((c) => /prova/i.test(c.evento)) || futuros[0];
  const vagasTot = (a.cargos || []).reduce((s, c) => s + numero(c.vagas), 0);
  const discs = (po.disciplinas || []).map((d, i) => ({ ...d, q: numero(d.questoes), p: parseFloat(String(d.peso || '1').replace(',', '.')) || 1, cor: CORES[i % CORES.length] }));
  const totQ = discs.reduce((s, d) => s + d.q, 0) || numero(po.questoes_total);
  const pontos = discs.map((d) => ({ ...d, pts: numero(d.pontos) || d.q * d.p }));
  const totPts = pontos.reduce((s, d) => s + d.pts, 0);
  let acum = 0;
  const donut = totQ ? `conic-gradient(${discs.filter((d) => d.q).map((d) => { const ini = acum; acum += (100 * d.q) / totQ; return `${d.cor} ${ini}% ${acum}%`; }).join(',')})` : '';
  const foco = [...pontos].sort((x, y) => y.pts - x.pts).slice(0, 3);
  const conteudo = a.conteudo_programatico || [];
  const totTopicos = conteudo.reduce((s, d) => s + (d.topicos || []).length, 0);
  const feitos = editalTopicosFeitos(id);
  const dProva = prova ? diasAte(prova.data) : null;

  app.innerHTML = `<p><a href="#/edital">← Editais</a></p>
  <div class="ed-hero">
    <div class="ed-hero-txt">
      <div class="ed-chips">${a.banca ? `<span>📋 ${esc(a.banca)}</span>` : ''}${a.orgao ? `<span>🏛️ ${esc(a.orgao)}</span>` : ''}</div>
      <h1>${esc(a.concurso || e.nome)}</h1>
      ${a.resumo ? `<p>${esc(a.resumo.split(/(?<=\.)\s/)[0])}</p>` : ''}
      <div class="linha">${botoes}</div>
      ${e.ia ? '<div class="ed-selo">🤖 Destrinchado pela IA</div>' : `<div class="ed-selo auto" id="seloIA">⚡ Leitura automática (sem IA) — <a href="javascript:void 0" onclick="destrincharIA(${e.id})">destrinchar com IA</a> para detalhes completos</div>`}
    </div>
    ${prova ? `<div class="ed-contagem">${anel(Math.max(4, 100 - Math.min(100, dProva / 1.8)), `<b>${dProva || 'HOJE'}</b><small>${dProva ? (dProva === 1 ? 'dia' : 'dias') : ''}</small>`, 150, '#ffd43b')}
      <div class="ed-cont-rot">${iconeEvento(prova.evento)} ${esc(prova.evento)}<br><small>${new Date(prova.data + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</small></div></div>` : ''}
  </div>

  <div class="ed-kpis">
    ${vagasTot ? `<div class="ed-kpi"><i>👥</i><b>${vagasTot.toLocaleString('pt-BR')}</b><span>vagas</span></div>` : ''}
    ${a.cargos?.[0]?.salario ? `<div class="ed-kpi verde"><i>💰</i><b>${esc(a.cargos[0].salario)}</b><span>salário</span></div>` : ''}
    ${totQ ? `<div class="ed-kpi"><i>✍️</i><b>${totQ}</b><span>questões${po.tipo ? ' · ' + esc(po.tipo) : ''}</span></div>` : ''}
    ${po.duracao ? `<div class="ed-kpi"><i>⏱️</i><b>${esc(po.duracao)}</b><span>de prova</span></div>` : ''}
    ${a.taxa_inscricao ? `<div class="ed-kpi"><i>🧾</i><b>${esc(a.taxa_inscricao)}</b><span>inscrição</span></div>` : ''}
    ${(a.etapas || []).length ? `<div class="ed-kpi"><i>🪜</i><b>${a.etapas.length}</b><span>etapas</span></div>` : ''}
    ${taf.existe || (taf.provas || []).length ? `<div class="ed-kpi laranja"><i>🏃</i><b>TAF</b><span>${(taf.provas || []).length} provas físicas</span></div>` : ''}
    ${totTopicos ? `<div class="ed-kpi roxo"><i>📚</i><b id="pctConteudo">${Math.round((100 * feitos.size) / totTopicos)}%</b><span>do conteúdo marcado</span></div>` : ''}
  </div>

  <div class="duas">
    <div class="card"><div class="linha" style="justify-content:space-between"><h2>🗓️ Linha do tempo</h2>
      <span class="linha" style="flex:none"><a class="btn pri peq" href="/api/agenda.ics?edital=${e.id}&lembrete=2" title="Arquivo para importar no Google Agenda (todas as datas, com lembrete 2 dias antes)">📥 Todas para o Google Agenda</a></span></div>
      <div class="dica" style="margin:-4px 0 10px">Baixe o arquivo e importe em <a href="${IMPORTAR_GOOGLE}" target="_blank">Google Agenda → Configurações → Importar</a>, ou clique em <b>＋</b> em cada data. <a href="#/agenda/${e.id}">Mais opções</a></div>
      <div class="timeline">${eventos.map((c) => {
        const d = c.ok ? diasAte(c.data) : null;
        const estado = !c.ok ? 'sem' : d < 0 ? 'passou' : c === futuros[0] ? 'proximo' : 'futuro';
        return `<div class="tl ${estado}"><div class="tl-ponto">${iconeEvento(c.evento)}</div><div class="tl-corpo">
          <b>${esc(c.evento)}</b><div class="dica">${c.ok ? new Date(c.data + 'T12:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) : esc(c.data_texto || 'data a definir')}${c.observacao ? ' · ' + esc(c.observacao) : ''}</div></div>
          ${c.ok ? `<div class="tl-dir">${d >= 0 ? `<span class="tl-dias">${d === 0 ? 'hoje' : d + 'd'}</span>` : '<span class="dica">✔</span>'}
            ${d >= 0 ? `<a class="tl-google" target="_blank" title="Adicionar ao Google Agenda" href="${esc(linkGoogle('📋 ' + c.evento + ' — ' + (a.concurso || ''), c.data, [c.data_texto, c.observacao].filter(Boolean).join('\n')))}">＋</a>` : ''}</div>` : ''}
        </div>`; }).join('') || '<div class="vazio">Sem datas</div>'}</div></div>

    <div class="card"><h2>✍️ Prova objetiva</h2>
      ${discs.length ? `<div class="ed-prova">
        <div class="donut" style="background:${donut}"><div><b>${totQ}</b><small>questões</small></div></div>
        <div class="legenda">${pontos.map((d) => `<div><i style="background:${d.cor}"></i><span>${esc(d.nome)}</span><b>${d.q || '?'}</b>${d.p !== 1 ? `<small>×${d.p}</small>` : ''}</div>`).join('')}</div></div>
        <h3>🎯 Onde estão os pontos</h3>
        ${foco.map((d) => `<div class="barra"><span>${esc(d.nome)}</span><div class="trilho"><div class="enc" style="width:${totPts ? (100 * d.pts) / totPts : 0}%;background:${d.cor}"></div></div><span class="num">${totPts ? Math.round((100 * d.pts) / totPts) : 0}%</span></div>`).join('')}
        <div class="ed-regras">${[po.alternativas && `🔤 ${esc(po.alternativas)} alternativas`, po.penalidade && `⚠️ Penalidade: ${esc(po.penalidade)}`, po.criterio_aprovacao && `✅ ${esc(po.criterio_aprovacao)}`].filter(Boolean).map((t) => `<span>${t}</span>`).join('')}</div>
        <p><a class="btn pri" href="#/simulado/edital/${e.id}">🧪 Simulado no formato deste edital</a></p>`
      : '<div class="vazio">A IA não encontrou a divisão da prova.</div>'}</div>
  </div>

  ${(a.etapas || []).length ? `<div class="card"><h2>🪜 Etapas</h2><div class="etapas">${a.etapas.map((x, i) => `
    <div class="etapa"><div class="etapa-n">${i + 1}</div><div class="etapa-ic">${iconeEtapa(x.nome)}</div><b>${esc(x.nome)}</b>
    ${x.carater ? `<span class="tag ${/elimin/i.test(x.carater) ? 't-dif' : ''}">${esc(x.carater)}</span>` : ''}
    <div class="dica">${[x.pontuacao_maxima && '🏅 ' + esc(x.pontuacao_maxima) + ' pts', x.nota_minima && '⬇️ mín. ' + esc(x.nota_minima), x.data_texto && '📅 ' + esc(x.data_texto)].filter(Boolean).join('<br>')}</div>
    ${x.descricao ? `<details><summary class="dica">detalhes</summary><div class="dica">${esc(x.descricao)}</div></details>` : ''}</div>`).join('<div class="etapa-seta">➜</div>')}</div></div>` : ''}

  ${(a.cargos || []).length ? `<div class="card"><h2>👮 Vagas por cargo</h2>${a.cargos.map((c) => {
    const v = numero(c.vagas), max = Math.max(...a.cargos.map((x) => numero(x.vagas)), 1);
    return `<div class="cargo"><div class="cargo-cab"><b>${esc(c.nome || 'Cargo')}</b><span>${c.salario ? '💰 ' + esc(c.salario) : ''}</span></div>
      <div class="cargo-barra"><div style="width:${(100 * v) / max}%"></div><span>${esc(c.vagas || '?')} vagas</span></div>
      <div class="ed-regras">${[c.vagas_pcd && `♿ PcD: ${esc(c.vagas_pcd)}`, c.vagas_negros && `✊🏾 Negros: ${esc(c.vagas_negros)}`, c.cadastro_reserva && `📋 CR: ${esc(c.cadastro_reserva)}`,
        c.carga_horaria && `🕐 ${esc(c.carga_horaria)}`, c.local && `📍 ${esc(c.local)}`, c.requisitos && `🎓 ${esc(c.requisitos)}`].filter(Boolean).map((t) => `<span>${t}</span>`).join('')}</div></div>`; }).join('')}</div>` : ''}

  ${remuneracaoHTML(a)}
  ${taf.existe || (taf.provas || []).length ? `<div class="card"><h2>🏃 Teste físico (TAF) ${taf.data_texto ? `<span class="tag">${esc(taf.data_texto)}</span>` : ''}</h2>
    <div class="taf">${(taf.provas || []).map((p) => `<div class="taf-item"><div class="taf-ic">${iconeTAF(p.nome)}</div><b>${esc(p.nome)}</b>
      <div class="taf-sexo"><span class="m">♂ ${esc(p.masculino || '—')}</span><span class="f">♀ ${esc(p.feminino || '—')}</span></div>
      ${p.tentativas || p.observacao ? `<div class="dica">${esc([p.tentativas && p.tentativas + ' tentativa(s)', p.observacao].filter(Boolean).join(' · '))}</div>` : ''}</div>`).join('')}</div>
    ${taf.observacoes ? `<p class="dica">${esc(taf.observacoes)}</p>` : ''}</div>` : ''}

  ${pd.existe ? `<div class="card"><h2>📝 Discursiva / redação</h2><div class="ed-regras">${[pd.descricao, pd.pontuacao && '🏅 ' + pd.pontuacao, pd.criterio].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join('')}</div></div>` : ''}

  ${(a.pontos_de_atencao || []).length ? `<div class="card atencao"><h2>⚠️ Não perca</h2><div class="atencao-lista">${a.pontos_de_atencao.map((p) => `<div>⚠️ ${esc(p)}</div>`).join('')}</div></div>` : ''}

  ${conteudo.length ? `<div class="card"><h2>📚 Conteúdo programático <span class="dica">marque o que já estudou</span></h2>
    ${conteudo.map((d, i) => `<details class="disc"><summary><div class="barra" data-disc="${i}" data-total="${(d.topicos || []).length}"><span><b>${esc(d.disciplina)}</b></span>
      <div class="trilho"><div class="enc" style="width:0;background:${CORES[i % CORES.length]}"></div></div><span class="num"></span></div></summary>
      <div class="topicos">${(d.topicos || []).map((t, j) => `<label><input type="checkbox" ${feitos.has(i + '|' + j) ? 'checked' : ''} onchange="marcarTopico(${e.id}, '${i}|${j}', this)"> ${esc(t)}</label>`).join('')}</div></details>`).join('')}</div>` : ''}

  <div class="duas">
    ${(a.criterios_desempate || []).length ? `<details class="card"><summary><b>⚖️ Desempate</b></summary><ol>${a.criterios_desempate.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></details>` : ''}
    ${(a.documentos_exigidos || []).length ? `<details class="card"><summary><b>📂 Documentos</b></summary><ul>${a.documentos_exigidos.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></details>` : ''}
  </div>
  ${a.resumo ? `<details class="card"><summary><b>📄 Resumo completo</b></summary><p>${esc(a.resumo)}</p></details>` : ''}
  <details class="card"><summary><b>🔎 Todas as datas que aparecem no texto</b></summary>${datasHTML(e.datas)}</details>`;
  desenharProgressoConteudo(id);
}

// salário destrinchado, requisitos e inscrição (campos que a IA preenche a partir da versão 1.7)
function remuneracaoHTML(a) {
  const r = a.remuneracao || {}, itens = (r.itens || []).filter((x) => x.item || x.valor);
  const req = (a.requisitos_gerais || []).filter(Boolean), ins = a.inscricao || {};
  let h = '';
  if (itens.length || r.resumo || r.total_estimado) {
    const porCargo = {};
    itens.forEach((x) => (porCargo[x.cargo || ''] ??= []).push(x));
    h += `<div class="card"><h2>💰 Remuneração destrinchada</h2>${r.resumo ? `<p class="rem-resumo">${esc(r.resumo)}</p>` : ''}
      ${Object.entries(porCargo).map(([cargo, l]) => `${cargo ? `<h3>👮 ${esc(cargo)}</h3>` : ''}<table class="tabela rem"><tbody>${l.map((x) => `<tr><td>${esc(x.item)}${x.observacao ? `<div class="dica">${esc(x.observacao)}</div>` : ''}</td><td class="num"><b>${esc(x.valor || '—')}</b></td></tr>`).join('')}</tbody></table>`).join('')}
      <div class="ed-regras">${[r.total_estimado && `🧮 Total: <b>${esc(r.total_estimado)}</b>`, r.durante_curso_formacao && `🎓 No curso de formação: ${esc(r.durante_curso_formacao)}`, r.observacoes && `ℹ️ ${esc(r.observacoes)}`].filter(Boolean).map((t) => `<span>${t}</span>`).join('')}</div></div>`;
  }
  if (req.length || ins.periodo || ins.isencao) {
    h += `<div class="duas">${req.length ? `<div class="card"><h2>🎓 Requisitos</h2><ul class="lista-check">${req.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${ins.periodo || ins.isencao || ins.taxa ? `<div class="card"><h2>📝 Inscrição</h2><div class="ed-regras" style="flex-direction:column;align-items:flex-start">${[ins.periodo && `📅 ${esc(ins.periodo)}`, (ins.taxa || a.taxa_inscricao) && `🧾 Taxa: ${esc(ins.taxa || a.taxa_inscricao)}`, ins.isencao && `🆓 Isenção: ${esc(ins.isencao)}`, ins.como_se_inscrever && `🔗 ${esc(ins.como_se_inscrever)}`].filter(Boolean).map((t) => `<span>${t}</span>`).join('')}</div></div>` : ''}</div>`;
  }
  return h;
}

async function destrincharIA(id) {
  const selo = $('#seloIA');
  const cfg = await api('config');
  if (!cfg.gemini_configurado) { if (selo) selo.innerHTML = '⚡ Leitura automática (sem IA). Para a IA destrinchar tudo, coloque a chave grátis do Gemini em <a href="#/config">Configurações</a>.'; return; }
  if (selo) selo.innerHTML = '<span class="girando">🤖</span> A IA está destrinchando o edital… (até 2 min). A página se atualiza sozinha.';
  try { await api(`editais/${id}/analisar`, { method: 'POST' }); if (location.hash === '#/edital/' + id) editalDetalhe(id); }
  catch (err) { if ($('#seloIA')) $('#seloIA').innerHTML = `⚠️ A IA não conseguiu agora (${esc(err.message)}). Mostrando a leitura automática. <a href="javascript:void 0" onclick="destrincharIA(${id})">Tentar de novo</a>`; }
}

// ======================= AGENDA (Google Agenda) =======================
rotas.agenda = async (editalId) => {
  const editais = await api('editais');
  const sel = editalId || localStorage.getItem('agenda-edital') || 'todos';
  app.innerHTML = `<h1>📅 Agenda e Google Agenda</h1>
  <div class="card google">
    <div class="linha" style="gap:16px;align-items:flex-start">
      <div class="g-logo">📆</div>
      <div style="flex:1;min-width:260px"><h2 style="margin:0 0 6px">Mandar as datas para o Google Agenda</h2>
        <ol class="passos"><li>Escolha o que entra e clique em <b>Baixar arquivo</b>.</li>
        <li>Abra <a href="${IMPORTAR_GOOGLE}" target="_blank">Google Agenda → Configurações → Importar e exportar</a>.</li>
        <li>Em <b>Importar</b>, escolha o arquivo <code>estudos-agenda.ics</code> e a agenda. Pronto: aparece no celular também.</li></ol>
        <div class="dica">Importar de novo não duplica: cada data tem um código fixo. Para uma data só, use o botão <b>＋ Google</b> da lista.</div></div>
    </div>
    <div class="linha" style="margin-top:12px">
      <select id="agEdital"><option value="todos">Todos os editais</option><option value="0">Nenhum edital</option>${editais.map((e) => `<option value="${e.id}" ${String(e.id) === sel ? 'selected' : ''}>${esc(e.concurso || e.nome)}</option>`).join('')}</select>
      <label class="chip" style="flex:none"><input type="checkbox" id="agPlano"> 📚 Incluir aulas do plano (1 evento por dia)</label>
      <select id="agLembrete" style="max-width:220px"><option value="0">Sem lembrete</option><option value="1">Lembrete 1 dia antes</option><option value="2" selected>Lembrete 2 dias antes</option><option value="7">Lembrete 1 semana antes</option></select>
      <a class="btn pri" id="agBaixar" href="#">📥 Baixar arquivo</a>
    </div>
  </div>
  <div class="card"><h2>Próximas datas</h2><div id="agLista" class="dica">Carregando…</div></div>`;
  if (sel === 'todos' || sel === '0') $('#agEdital').value = sel;
  const atualizar = async () => {
    const q = new URLSearchParams({ edital: $('#agEdital').value, plano: $('#agPlano').checked ? '1' : '0' });
    localStorage.setItem('agenda-edital', $('#agEdital').value);
    $('#agBaixar').href = '/api/agenda.ics?' + q + '&lembrete=' + $('#agLembrete').value;
    const evs = (await api('agenda/eventos?' + q)).filter((x) => x.data >= hojeISO());
    const meses = {};
    evs.forEach((x) => (meses[x.data.slice(0, 7)] ??= []).push(x));
    $('#agLista').innerHTML = evs.length ? Object.entries(meses).map(([m, l]) => `<h3>${new Date(m + '-15').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</h3>
      ${l.map((x) => `<div class="ag-ev ${x.grupo}"><div class="ag-data"><b>${x.data.slice(8)}</b><small>${new Date(x.data + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short' })}</small></div>
        <div style="flex:1"><b>${esc(x.titulo)}</b>${x.descricao ? `<div class="dica" style="white-space:pre-wrap">${esc(x.descricao.slice(0, 300))}</div>` : ''}</div>
        <span class="tl-dias">${diasAte(x.data) === 0 ? 'hoje' : diasAte(x.data) + 'd'}</span><a class="btn peq" target="_blank" href="${esc(x.google)}">＋ Google</a></div>`).join('')}`).join('')
      : '<div class="vazio">Nada por aqui. Envie e analise um edital, ou marque as aulas do plano.</div>';
  };
  ['agEdital', 'agPlano', 'agLembrete'].forEach((i) => { $('#' + i).onchange = atualizar; });
  atualizar();
};

// ======================= EVOLUÇÃO (estatísticas + conquistas) =======================
rotas.estatisticas = async () => {
  const [s, sims] = await Promise.all([api('estatisticas'), api('simulados')]);
  const t = s.totais;
  const pctNivel = Math.round((100 * (s.xp - s.nivel_base)) / (s.nivel_prox - s.nivel_base));
  // mapa de calor: 53 semanas terminando hoje
  const fim = new Date(hojeISO() + 'T12:00');
  const ini = new Date(fim); ini.setDate(ini.getDate() - 364 - ini.getDay());
  const cel = [];
  for (let d = new Date(ini); d <= fim; d.setDate(d.getDate() + 1)) {
    const k = d.toLocaleDateString('sv'), m = s.dias[k] || 0;
    cel.push(`<i class="h${m >= 180 ? 4 : m >= 90 ? 3 : m >= 30 ? 2 : m > 0 ? 1 : 0}" title="${d.toLocaleDateString('pt-BR')}: ${fmtMin(m)}"></i>`);
  }
  const maxMat = Math.max(1, ...s.por_materia.map((m) => m.minutos));
  app.innerHTML = `<h1>📈 Sua evolução</h1>
  <div class="evo-hero">
    ${anel(pctNivel, `<b>${s.nivel}</b><small>nível</small>`, 130, '#ffd43b')}
    <div style="flex:1;min-width:220px"><h2>${['Recruta', 'Aspirante', 'Estudante', 'Dedicado', 'Focado', 'Determinado', 'Aprovável', 'Quase lá', 'Aprovado(a)', 'Lenda'][Math.min(9, Math.floor((s.nivel - 1) / 2))]}</h2>
      <div class="evo-xp"><div style="width:${pctNivel}%"></div></div><div>${s.xp.toLocaleString('pt-BR')} XP · faltam ${(s.nivel_prox - s.xp).toLocaleString('pt-BR')} para o nível ${s.nivel + 1}</div></div>
    <div class="evo-fogo"><b>🔥 ${s.sequencia}</b><span>dias seguidos</span><small>recorde: ${s.maior_sequencia}</small></div>
  </div>
  <div class="ed-kpis">
    <div class="ed-kpi"><i>⏱️</i><b>${fmtHoras(t.minutos)}</b><span>estudadas</span></div>
    <div class="ed-kpi"><i>🎓</i><b>${t.aulas}</b><span>aulas</span></div>
    <div class="ed-kpi"><i>✍️</i><b>${t.questoes}</b><span>questões · ${t.questoes ? Math.round((100 * t.acertos) / t.questoes) : 0}% acerto</span></div>
    <div class="ed-kpi"><i>🃏</i><b>${t.flashcards}</b><span>cards · ${t.dominados} dominados</span></div>
    <div class="ed-kpi"><i>🔁</i><b>${t.revisoes}</b><span>revisões</span></div>
    <div class="ed-kpi"><i>🧪</i><b>${t.simulados}</b><span>simulados</span></div>
  </div>
  <div class="card"><h2>🗓️ Constância no último ano <span class="dica">${s.ativos} dias com estudo</span></h2>
    <div class="calor">${cel.join('')}</div>
    <div class="dica calor-leg">menos <i class="h0"></i><i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i> mais</div></div>
  <div class="duas">
    <div class="card"><h2>⏱️ Tempo por matéria</h2>${s.por_materia.length ? s.por_materia.map((m, i) => `<div class="barra"><span>${esc(m.materia)}</span><div class="trilho"><div class="enc" style="width:${(100 * m.minutos) / maxMat}%;background:${CORES[i % CORES.length]}"></div></div><span class="num">${fmtHoras(m.minutos)}</span></div>`).join('') : '<div class="vazio">Use o cronômetro 🍅 para registrar o tempo por matéria.</div>'}</div>
    <div class="card"><h2>🎯 Acerto por matéria (questões)</h2>${s.acerto_materia.length ? s.acerto_materia.map((m) => `<div class="barra"><span>${esc(m.materia)} <small class="dica">(${m.total})</small></span><div class="trilho"><div class="enc" style="width:${m.pct}%;background:${cor(m.pct)}"></div></div><span class="num">${m.pct}%</span></div>`).join('') : '<div class="vazio">Resolva questões para ver aqui.</div>'}</div>
  </div>
  ${s.semanas.length ? `<div class="card"><h2>📊 Acerto semana a semana</h2><div class="colunas">${s.semanas.map((w) => { const p = Math.round((100 * w.acertos) / w.total); return `<div title="${fmtData(w.inicio)}: ${w.acertos}/${w.total}"><span>${p}%</span><i style="height:${p}%;background:${cor(p)}"></i><small>${fmtData(w.inicio).slice(0, 5)}</small></div>`; }).join('')}</div></div>` : ''}
  <div class="card"><h2>🏅 Conquistas <span class="dica">${s.conquistas.filter((c) => c.feita).length} de ${s.conquistas.length}</span></h2>
    <div class="conquistas">${s.conquistas.map((c) => `<div class="conq ${c.feita ? 'feita' : ''}"><div class="conq-ic">${c.icone}</div><b>${esc(c.nome)}</b><div class="dica">${esc(c.desc)}</div>
      ${c.feita ? '<span class="tag" style="color:var(--ok)">✔ conquistada</span>' : `<div class="progresso"><div style="width:${c.progresso}%"></div></div>`}</div>`).join('')}</div></div>
  ${sims.length ? `<div class="card"><h2>🧪 Simulados</h2><table class="tabela"><tr><th>Quando</th><th>Simulado</th><th>Acertos</th><th>Nota</th><th>Tempo</th></tr>
    ${sims.map((x) => `<tr><td class="dica">${fmtData(x.criado_em)}</td><td>${esc(x.nome)}</td><td>${x.acertos}/${x.total}</td><td><b style="color:${cor(x.nota_max ? (100 * x.nota) / x.nota_max : 0)}">${x.nota_max ? Math.round((100 * x.nota) / x.nota_max) : 0}%</b></td><td class="dica">${fmtSeg(x.segundos)}</td></tr>`).join('')}</table></div>` : ''}`;
};

// ======================= SIMULADO =======================
let sim = null, relogioSim = null;
rotas.simulado = async (modo, editalId) => {
  if (sim?.ativo) return desenharSimulado();
  const [base, editais] = await Promise.all([api('simulado?n=1'), api('editais')]);
  const edSel = modo === 'edital' ? editalId : '';
  app.innerHTML = `<h1>🧪 Simulado</h1>
  <div class="sim-hero"><div style="font-size:52px">⏳</div><div><h2>Treine como no dia da prova</h2><div>Questões misturadas, tempo correndo e nota no final. No formato do edital, cada matéria aparece na proporção da prova.</div></div></div>
  ${base.materias.length ? `<div class="card">
    <div class="sim-cfg">
      <label>📜 Formato<select id="simEdital"><option value="">Livre (todas iguais)</option>${editais.filter((e) => e.analisado).map((e) => `<option value="${e.id}" ${String(e.id) === edSel ? 'selected' : ''}>${esc(e.concurso || e.nome)}</option>`).join('')}</select></label>
      <label>🔢 Questões<select id="simN">${[10, 20, 30, 50, 80, 120].map((n) => `<option ${n === 30 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>⏱️ Tempo (min)<input type="text" id="simTempo" value="90" inputmode="numeric"></label>
      <label>⚖️ Correção<select id="simPen"><option value="0">Errada não desconta</option><option value="1">Uma errada anula uma certa (Cebraspe)</option></select></label>
    </div>
    <h3>Matérias <span class="dica">(${base.materias.length} com questões no banco)</span></h3>
    <div class="chips" id="simMats">${base.materias.map((m) => `<label class="chip"><input type="checkbox" value="${esc(m)}" checked> ${esc(m)}</label>`).join('')}</div>
    <p><button class="btn pri grande-btn" onclick="comecarSimulado()">▶ Começar simulado</button></p></div>`
  : '<div class="vazio">Ainda não há questões com gabarito. Baixe os PDFs de <b>Exercícios</b> das aulas (eles viram questões) e volte aqui.</div>'}`;
  $('#simN') && ($('#simN').onchange = () => { $('#simTempo').value = Math.round(+$('#simN').value * 3); });
};

async function comecarSimulado() {
  const mats = [...document.querySelectorAll('#simMats input:checked')].map((i) => i.value);
  const n = +$('#simN').value, ed = $('#simEdital').value;
  const q = new URLSearchParams({ n });
  if (ed) q.set('edital', ed);
  if (mats.length !== document.querySelectorAll('#simMats input').length) q.set('materias', mats.join('|'));
  const r = await api('simulado?' + q);
  if (!r.questoes.length) return alert('Nenhuma questão para esse filtro. Com o formato do edital, só entram matérias parecidas com as do edital.');
  sim = { ativo: true, lista: r.questoes, resp: {}, i: 0, inicio: Date.now(), limite: (+$('#simTempo').value || 90) * 60, pen: $('#simPen').value === '1',
    nome: (ed ? $('#simEdital').selectedOptions[0].textContent : 'Simulado livre') + ` · ${r.questoes.length} questões` };
  clearInterval(relogioSim);
  relogioSim = setInterval(() => {
    const el = $('#simRelogio'); if (!sim?.ativo) return clearInterval(relogioSim);
    const resta = sim.limite - (Date.now() - sim.inicio) / 1000;
    if (el) { el.textContent = fmtSeg(Math.max(0, resta)); el.classList.toggle('estourou', resta < 300); }
    if (resta <= 0) { clearInterval(relogioSim); alert('⏰ Tempo esgotado!'); terminarSimulado(); }
  }, 1000);
  location.hash = '#/simulado';
  desenharSimulado();
}

function desenharSimulado() {
  const x = sim.lista[sim.i];
  const ops = x.tipo === 'CE' ? [['Certo', 'Certo'], ['Errado', 'Errado']] : (x.alternativas || []).map((a) => [a.letra, `<b>${esc(a.letra)})</b> ${esc(a.texto)}`]);
  const respondidas = Object.keys(sim.resp).length;
  app.innerHTML = `<div class="sim-barra"><b>🧪 ${esc(sim.nome)}</b><span>${respondidas}/${sim.lista.length} respondidas</span><span class="sim-relogio relogio-q" id="simRelogio">${fmtSeg(sim.limite - (Date.now() - sim.inicio) / 1000)}</span>
    <button class="btn pri peq" onclick="if(confirm('Entregar o simulado agora?')) terminarSimulado()">Entregar</button></div>
  <div class="sim-grade">${sim.lista.map((q, i) => `<button class="${i === sim.i ? 'atual' : ''} ${sim.resp[q.id] ? 'feita' : ''}" onclick="sim.i=${i};desenharSimulado()">${i + 1}</button>`).join('')}</div>
  <div class="card"><div class="dica">Questão ${sim.i + 1} · ${esc(x.materia)}</div>
    <p style="white-space:pre-wrap;font-size:16px">${esc(x.enunciado)}</p>
    <div id="opcoes">${ops.map(([v, h]) => `<button class="btn alt ${sim.resp[x.id] === v ? 'marcada' : ''}" onclick="sim.resp[${x.id}]=${js(v)}; ${sim.i < sim.lista.length - 1 ? 'sim.i++;' : ''} desenharSimulado()">${h}</button>`).join('')}</div>
    <p class="linha" style="justify-content:space-between"><button class="btn" ${sim.i ? '' : 'disabled'} onclick="sim.i--;desenharSimulado()">← Anterior</button>
    ${sim.resp[x.id] ? `<button class="btn peq" onclick="delete sim.resp[${x.id}];desenharSimulado()">Deixar em branco</button>` : ''}
    <button class="btn" ${sim.i < sim.lista.length - 1 ? '' : 'disabled'} onclick="sim.i++;desenharSimulado()">Próxima →</button></p></div>`;
}

async function terminarSimulado() {
  if (!sim?.ativo) return;
  sim.ativo = false; clearInterval(relogioSim);
  const segundos = Math.round((Date.now() - sim.inicio) / 1000);
  app.innerHTML = '<p class="dica">Corrigindo…</p>';
  const porMat = {};
  let acertos = 0, erros = 0, brancos = 0;
  const media = Math.round(segundos / Math.max(1, Object.keys(sim.resp).length));
  for (const q of sim.lista) {
    const m = (porMat[q.materia] ??= { materia: q.materia, total: 0, acertos: 0, erros: 0 });
    m.total++;
    const v = sim.resp[q.id];
    if (!v) { brancos++; q.res = null; continue; }
    const r = await api(`questoes/${q.id}/responder`, { json: { resposta: v, tempo_seg: media } }).catch(() => ({}));
    q.res = r;
    if (r.correta === 1) { acertos++; m.acertos++; } else if (r.correta === 0) { erros++; m.erros++; }
  }
  const nota = Math.max(0, acertos - (sim.pen ? erros : 0)), max = sim.lista.length;
  const pct = Math.round((100 * nota) / max);
  await api('simulados', { json: { nome: sim.nome, total: max, acertos, erros, brancos, nota, nota_max: max, segundos, por_materia: Object.values(porMat) } }).catch(() => {});
  app.innerHTML = `<h1>🏁 Resultado</h1>
  <div class="evo-hero">${anel(pct, `<b>${pct}%</b><small>nota</small>`, 140, '#ffd43b')}
    <div style="flex:1"><h2>${pct >= 80 ? '🏆 Excelente!' : pct >= 60 ? '👏 Bom resultado' : pct >= 40 ? '💪 Dá para melhorar' : '📚 Hora de revisar a base'}</h2>
    <div>✅ ${acertos} certas · ❌ ${erros} erradas · ⬜ ${brancos} em branco${sim.pen ? ` · nota líquida ${nota}` : ''}</div><div>⏱️ ${fmtSeg(segundos)} (${fmtSeg(segundos / max)} por questão)</div></div></div>
  <div class="card"><h2>Por matéria</h2>${Object.values(porMat).map((m) => { const p = Math.round((100 * m.acertos) / m.total); return `<div class="barra"><span>${esc(m.materia)} <small class="dica">${m.acertos}/${m.total}</small></span><div class="trilho"><div class="enc" style="width:${p}%;background:${cor(p)}"></div></div><span class="num">${p}%</span></div>`; }).join('')}</div>
  <div class="card"><h2>Correção</h2>${sim.lista.map((q, i) => `<details class="corr ${q.res?.correta === 1 ? 'ok' : q.res ? 'err' : 'branco'}"><summary>${q.res?.correta === 1 ? '✅' : q.res ? '❌' : '⬜'} <b>${i + 1}.</b> ${esc(q.enunciado.slice(0, 120))}…</summary>
    <p style="white-space:pre-wrap">${esc(q.enunciado)}</p><p>Sua resposta: <b>${esc(sim.resp[q.id] || 'em branco')}</b> · Gabarito: <b>${esc(q.res?.gabarito || '?')}</b></p>${q.res?.comentario ? `<p class="dica">${esc(q.res.comentario)}</p>` : ''}</details>`).join('')}</div>
  <p class="linha"><a class="btn pri" href="#/simulado" onclick="sim=null">Novo simulado</a><a class="btn" href="#/questoes/__todas/erradas">🔁 Refazer as erradas</a><a class="btn" href="#/estatisticas">📈 Ver evolução</a></p>`;
}

// ======================= APAGAR / RENOMEAR =======================
async function apagarMateria(nome) {
  abrirModal(`<h2>🗑️ Apagar a matéria "${esc(nome)}"</h2>
    <p>Vai apagar do pendrive: <b>arquivos baixados, vídeos, questões, flashcards, anotações e tempo</b> desta matéria.</p>
    <label class="linha"><input type="checkbox" id="apAulas"> Também tirar as aulas desta matéria dos cronogramas dos cursos</label>
    <p class="dica">Para confirmar, digite o nome da matéria:</p>
    <input type="text" id="apNome" placeholder="${esc(nome)}" autocomplete="off">
    <p class="linha" style="margin-top:12px"><button class="btn perigo-forte" id="apOk" disabled>Apagar para sempre</button><button class="btn" onclick="fecharModal()">Cancelar</button></p>`);
  $('#apNome').oninput = () => { $('#apOk').disabled = $('#apNome').value.trim().toLowerCase() !== nome.toLowerCase(); };
  $('#apOk').onclick = async () => {
    const r = await api(`materias?nome=${enc(nome)}${$('#apAulas').checked ? '&aulas=1' : ''}`, { method: 'DELETE' });
    fecharModal();
    const n = Object.values(r.apagados || {}).reduce((a, b) => a + b, 0);
    avisar(`🗑️ "${nome}" apagada (${n} itens).`);
    carregarMaterias(); location.hash = '#/materias';
  };
}

function renomearMateria(nome) {
  abrirModal(`<h2>✏️ Renomear ou juntar "${esc(nome)}"</h2>
    <p class="dica">Digite o novo nome. Se já existir uma matéria com esse nome, as duas viram uma só (útil para "Português" + "Língua Portuguesa").</p>
    <input type="text" id="rnNome" list="dlMaterias" value="${esc(nome)}">
    <p class="linha" style="margin-top:12px"><button class="btn pri" id="rnOk">Salvar</button><button class="btn" onclick="fecharModal()">Cancelar</button></p>`);
  $('#rnOk').onclick = async () => {
    const para = $('#rnNome').value.trim();
    if (!para || para === nome) return fecharModal();
    await api('materias/renomear', { json: { de: nome, para } });
    fecharModal(); carregarMaterias(); location.hash = '#/materias/' + enc(para);
  };
}

async function apagarAula(id, cursoId) {
  const a = window._aulas?.[id];
  if (!confirm(`Excluir a aula "${a?.titulo || id}" do cronograma?\n(os arquivos e vídeos dela continuam no pendrive)`)) return;
  await api('aulas/' + id, { method: 'DELETE' });
  fecharModal(); cursoDetalhe(cursoId);
}

function editarAula(id, cursoId) {
  const a = window._aulas[id];
  abrirModal(`<h2>✏️ Editar aula</h2>
    <label>Título<input type="text" id="eaTit" value="${esc(a.titulo)}"></label>
    <label>Matéria<input type="text" id="eaMat" list="dlMaterias" value="${esc(a.materia || '')}"></label>
    <div class="linha"><label>Semana<input type="text" id="eaSem" value="${a.semana ?? ''}" inputmode="numeric"></label>
    <label>Dia<select id="eaDia">${['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo', ''].map((d) => `<option ${d === a.dia ? 'selected' : ''} value="${d}">${d || '(sem dia)'}</option>`).join('')}</select></label></div>
    <p class="linha" style="margin-top:12px"><button class="btn pri" id="eaOk">Salvar</button><button class="btn perigo" onclick="apagarAula(${id}, ${cursoId})">🗑️ Excluir aula</button></p>`);
  $('#eaOk').onclick = async () => {
    await api('aulas/' + id, { json: { titulo: $('#eaTit').value, materia: $('#eaMat').value, semana: +$('#eaSem').value || 0, dia: $('#eaDia').value } });
    fecharModal(); cursoDetalhe(cursoId);
  };
}

async function apagarCursoLista(ev, id, nome) {
  ev.stopPropagation();
  if (!confirm(`Apagar o curso "${nome}" e o cronograma?\n(os arquivos baixados continuam no pendrive)`)) return;
  await api('cursos/' + id, { method: 'DELETE' }); navegar();
}

// ---- liga os botões nas telas que já existem ----
const _materiasOrig = rotas.materias;
rotas.materias = async (nome) => {
  await _materiasOrig(nome);
  if (nome) {
    app.querySelector('h1')?.insertAdjacentHTML('afterend', `<p class="linha"><button class="btn peq" onclick="renomearMateria(${js(nome)})">✏️ Renomear / juntar</button>
      <button class="btn peq perigo" onclick="apagarMateria(${js(nome)})">🗑️ Apagar matéria</button></p>`);
  } else {
    app.querySelectorAll('.lista-mat .card').forEach((c) => {
      const m = decodeURIComponent((c.getAttribute('onclick') || '').match(/#\/materias\/([^']*)/)?.[1] || '');
      if (!m) return;
      c.style.position = 'relative';
      c.insertAdjacentHTML('beforeend', `<div class="card-acoes"><button title="Renomear / juntar" onclick="event.stopPropagation();renomearMateria(${js(m)})">✏️</button><button title="Apagar" onclick="event.stopPropagation();apagarMateria(${js(m)})">🗑️</button></div>`);
    });
  }
};
const _cursosOrig = rotas.cursos;
rotas.cursos = async (id) => {
  await _cursosOrig(id);
  if (id) return;
  const cursos = await api('cursos');
  app.querySelectorAll('.lista-mat .card').forEach((c) => {
    const cid = +(c.getAttribute('onclick') || '').match(/#\/cursos\/(\d+)/)?.[1];
    const cu = cursos.find((x) => x.id === cid);
    if (!cu) return;
    c.style.position = 'relative';
    c.insertAdjacentHTML('beforeend', `<div class="card-acoes"><button title="Apagar curso" onclick="apagarCursoLista(event, ${cid}, ${js(cu.nome)})">🗑️</button></div>`);
  });
};
const _abrirAulaOrig = abrirAula;
abrirAula = async (id, cursoId) => {
  await _abrirAulaOrig(id, cursoId);
  $('#modal-corpo h2')?.insertAdjacentHTML('afterend', `<p class="linha" style="justify-content:flex-end;margin-top:-6px"><button class="btn peq" onclick="editarAula(${id}, ${cursoId})">✏️ Editar</button>
    <button class="btn peq perigo" onclick="apagarAula(${id}, ${cursoId})">🗑️ Excluir aula</button></p>`);
};

// painel: faixa com nível, sequência e constância das últimas semanas
const _painelOrig = rotas.painel;
rotas.painel = async () => {
  await _painelOrig();
  try {
    const s = await api('estatisticas');
    const pct = Math.round((100 * (s.xp - s.nivel_base)) / (s.nivel_prox - s.nivel_base));
    const dias = [];
    for (let i = 27; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const k = d.toLocaleDateString('sv'); dias.push(`<i class="h${(s.dias[k] || 0) >= 180 ? 4 : (s.dias[k] || 0) >= 90 ? 3 : (s.dias[k] || 0) >= 30 ? 2 : s.dias[k] ? 1 : 0}" title="${d.toLocaleDateString('pt-BR')}: ${fmtMin(s.dias[k] || 0)}"></i>`); }
    const prox = s.conquistas.filter((c) => !c.feita).sort((a, b) => b.progresso - a.progresso)[0];
    app.querySelector('h1')?.insertAdjacentHTML('afterend', `<a class="painel-hero" href="#/estatisticas">
      ${anel(pct, `<b>${s.nivel}</b><small>nível</small>`, 74, '#ffd43b')}
      <div><b>🔥 ${s.sequencia} dias seguidos</b><div class="mini-calor">${dias.join('')}</div><small>últimas 4 semanas</small></div>
      ${prox ? `<div class="ph-conq"><span>${prox.icone}</span><div><b>Próxima conquista: ${esc(prox.nome)}</b><div class="evo-xp"><div style="width:${prox.progresso}%"></div></div><small>${esc(prox.desc)} · ${prox.progresso}%</small></div></div>` : ''}
    </a>`);
  } catch { /* sem estatísticas */ }
};

// nível no menu
async function nivelNoMenu() {
  try { const s = await api('estatisticas'); $('#nivelMenu').innerHTML = `⭐ Nível ${s.nivel} · 🔥 ${s.sequencia}`; } catch { /* ok */ }
}


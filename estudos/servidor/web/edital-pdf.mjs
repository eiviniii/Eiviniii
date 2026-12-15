// Página "Resumo do edital em PDF": monta um documento A4 com tudo o que a análise encontrou
// e procura no PDF original as páginas do TAF que têm imagens dos exercícios.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const numero = (v) => { const m = String(v ?? '').replace(/\.(?=\d{3})/g, '').match(/\d+(?:,\d+)?/); return m ? parseFloat(m[0].replace(',', '.')) : 0; };
const CORES = ['#4c6ef5', '#12b886', '#f59f00', '#e64980', '#7950f2', '#15aabf', '#fa5252', '#82c91e', '#fd7e14', '#be4bdb', '#228be6', '#40c057'];
const hoje = new Date().toLocaleDateString('sv');
const fmtData = (d) => new Date(d + 'T12:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const diaSemana = (d) => new Date(d + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short' });
const url = (caminho) => '/arquivos/' + caminho.split('/').map(encodeURIComponent).join('/');
const fmtNum = (n) => (Math.round(n * 100) / 100).toLocaleString('pt-BR');

const id = new URLSearchParams(location.search).get('id');
let n = 0; // numeração das seções
const sec = (chave, titulo, corpo, classe = '') => corpo ? `<section class="sec ${classe}" data-sec="${chave}"><h2><span class="n">${++n}</span>${titulo}</h2>${corpo}</section>` : '';
const tabela = (cab, linhas, rodape = '') => linhas.length ? `<table><thead><tr>${cab.map((c) => `<th class="${c.startsWith('#') ? 'num' : ''}">${esc(c.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody>${rodape}</table>` : '';
const regras = (l) => { l = l.filter(Boolean); return l.length ? `<div class="regras">${l.map((t) => `<span>${t}</span>`).join('')}</div>` : ''; };

const SECOES = [
  ['numeros', '📊 Números principais'], ['inscricao', '📝 Inscrição'], ['remuneracao', '💰 Remuneração'], ['vagas', '👥 Vagas'],
  ['requisitos', '🎓 Requisitos'], ['cronograma', '🗓️ Cronograma'], ['etapas', '🪜 Etapas'], ['objetiva', '✍️ Prova objetiva'],
  ['discursiva', '📝 Discursiva'], ['taf', '🏃 TAF'], ['taf-imagens', '🖼️ Imagens do TAF'], ['outras', '🧩 Outras etapas'], ['conteudo', '📚 Conteúdo programático'],
  ['atencao', '⚠️ Pontos de atenção'], ['desempate', '⚖️ Desempate'], ['documentos', '📂 Documentos'],
];

async function iniciar() {
  if (!id) { $('#folha').innerHTML = '<p>Abra esta página pelo botão “Baixar resumo em PDF” do edital.</p>'; return; }
  const [e, cfg] = await Promise.all([fetch('/api/editais/' + id).then((r) => r.json()), fetch('/api/config').then((r) => r.json()).catch(() => ({}))]);
  const a = e.analise || {};
  const titulo = a.concurso || e.nome;
  document.title = 'Resumo do edital — ' + titulo;
  const feitos = (() => { try { return new Set(JSON.parse(localStorage.getItem('edital-topicos-' + id) || '[]')); } catch { return new Set(); } })();
  const po = a.prova_objetiva || {}, taf = a.taf || {}, pd = a.prova_discursiva || {}, rem = a.remuneracao || {}, ins = a.inscricao || {};
  const cargos = a.cargos || [];
  const eventos = (a.cronograma || []).map((c) => ({ ...c, ok: /^\d{4}-\d{2}-\d{2}$/.test(c.data || '') }));
  const futuros = eventos.filter((c) => c.ok && c.data >= hoje).sort((x, y) => x.data.localeCompare(y.data));
  const prova = futuros.find((c) => /prova\s*objetiva|aplica[cç][aã]o.*prova/i.test(c.evento)) || futuros.find((c) => /prova/i.test(c.evento));
  const vagasTot = cargos.reduce((s, c) => s + numero(c.vagas), 0);
  const discs = (po.disciplinas || []).map((d, i) => {
    const q = numero(d.questoes), p = numero(d.peso) || 1;
    return { ...d, q, p, pts: numero(d.pontos) || q * p, cor: CORES[i % CORES.length] };
  });
  const totQ = discs.reduce((s, d) => s + d.q, 0) || numero(po.questoes_total);
  const totPts = discs.reduce((s, d) => s + d.pts, 0);
  const salario = rem.total_estimado || rem.resumo || cargos[0]?.salario;

  let h = `<div class="capa"><small>Resumo do edital${e.ia ? ' · destrinchado pela IA' : ' · leitura automática'}</small>
    <h1>${esc(titulo)}</h1>${a.resumo ? `<p>${esc(a.resumo)}</p>` : ''}
    <div class="chips">${[a.orgao && '🏛️ ' + esc(a.orgao), a.banca && '📋 Banca: ' + esc(a.banca), prova && `📅 Prova: ${fmtData(prova.data)}`].filter(Boolean).map((t) => `<span>${t}</span>`).join('')}</div></div>`;

  h += `<div class="kpis" data-sec="numeros">${[
    vagasTot && ['👥', vagasTot.toLocaleString('pt-BR'), 'vagas'],
    salario && ['💰', esc(salario), 'remuneração', 'verde'],
    totQ && ['✍️', totQ, 'questões' + (po.tipo ? ' · ' + esc(po.tipo) : '')],
    po.duracao && ['⏱️', esc(po.duracao), 'de prova'],
    (ins.taxa || a.taxa_inscricao) && ['🧾', esc(ins.taxa || a.taxa_inscricao), 'taxa de inscrição'],
    (a.etapas || []).length && ['🪜', a.etapas.length, 'etapas'],
    (taf.existe || (taf.provas || []).length) && ['🏃', 'TAF', (taf.provas || []).length + ' provas físicas', 'laranja'],
    prova && ['📅', fmtData(prova.data), `prova (faltam ${Math.round((new Date(prova.data) - new Date(hoje)) / 864e5)} dias)`, 'roxo'],
  ].filter(Boolean).map(([i, b, s, c]) => `<div class="kpi ${c || ''}"><i>${i}</i><b>${b}</b><span>${s}</span></div>`).join('')}</div>`;

  // inscrição
  const periodo = ins.periodo || eventos.filter((c) => /inscri/i.test(c.evento)).map((c) => (c.ok ? fmtData(c.data) : c.data_texto) + ' — ' + c.evento).join('; ');
  h += sec('inscricao', '📝 Inscrição', regras([
    periodo && `📅 <b>Período:</b> ${esc(periodo)}`, (ins.taxa || a.taxa_inscricao) && `🧾 <b>Taxa:</b> ${esc(ins.taxa || a.taxa_inscricao)}`,
    ins.isencao && `🆓 <b>Isenção:</b> ${esc(ins.isencao)}`, (ins.como_se_inscrever || a.link_inscricao) && `🔗 ${esc(ins.como_se_inscrever || a.link_inscricao)}`]));

  // remuneração
  const itens = (rem.itens || []).filter((x) => x.item || x.valor);
  if (itens.length || rem.resumo || cargos.some((c) => c.salario)) {
    const porCargo = {};
    itens.forEach((x) => (porCargo[x.cargo || ''] ??= []).push(x));
    let corpo = rem.resumo ? `<div class="destaque">💰 ${esc(rem.resumo)}</div>` : '';
    corpo += Object.entries(porCargo).map(([cargo, l]) => `${cargo ? `<h3>👮 ${esc(cargo)}</h3>` : ''}${tabela(['Parcela', '#Valor'],
      l.map((x) => `<tr><td>${esc(x.item)}${x.observacao ? `<div class="dica">${esc(x.observacao)}</div>` : ''}</td><td class="num valor">${esc(x.valor || '—')}</td></tr>`))}`).join('');
    if (!itens.length) corpo += tabela(['Cargo', '#Salário'], cargos.filter((c) => c.salario).map((c) => `<tr><td>${esc(c.nome)}</td><td class="num valor">${esc(c.salario)}</td></tr>`));
    corpo += regras([rem.total_estimado && `🧮 <b>Total:</b> ${esc(rem.total_estimado)}`, rem.durante_curso_formacao && `🎓 <b>No curso de formação:</b> ${esc(rem.durante_curso_formacao)}`, rem.observacoes && 'ℹ️ ' + esc(rem.observacoes)]);
    if (!itens.length && !rem.resumo) corpo += '<p class="dica so-tela">💡 Para ver o salário separado em parcelas (subsídio, auxílios…), clique em “Analisar de novo” na página do edital.</p>';
    h += sec('remuneracao', '💰 Remuneração', corpo);
  }

  // vagas
  h += sec('vagas', '👥 Vagas por cargo', tabela(['Cargo', '#Vagas', '#CR', '#PcD', '#Negros', 'Salário', 'Jornada / local'], cargos.map((c) => `<tr><td><b>${esc(c.nome || 'Cargo')}</b>${c.escolaridade ? `<div class="dica">🎓 ${esc(c.escolaridade)}</div>` : ''}</td>
    <td class="num"><b>${esc(c.vagas || '—')}</b></td><td class="num">${esc(c.cadastro_reserva || '—')}</td><td class="num">${esc(c.vagas_pcd || '—')}</td><td class="num">${esc(c.vagas_negros || '—')}</td>
    <td class="valor">${esc(c.salario || '—')}</td><td>${esc([c.carga_horaria, c.local].filter(Boolean).join(' · ') || '—')}</td></tr>`),
    vagasTot ? `<tfoot><tr><td>Total</td><td class="num">${vagasTot.toLocaleString('pt-BR')}</td><td colspan="5"></td></tr></tfoot>` : ''));

  // requisitos
  const req = (a.requisitos_gerais || []).filter(Boolean);
  const reqCargo = cargos.filter((c) => c.requisitos);
  h += sec('requisitos', '🎓 Requisitos', (req.length ? `<ul>${req.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '') +
    reqCargo.map((c) => `<p><b>${esc(c.nome)}:</b> ${esc(c.requisitos)}</p>`).join(''));

  // cronograma
  h += sec('cronograma', '🗓️ Cronograma e datas', tabela(['Data', 'Evento', 'Observação'], eventos.map((c) => {
    const cl = !c.ok ? '' : c.data < hoje ? 'passou' : c === futuros[0] ? 'proximo' : '';
    return `<tr class="${cl}"><td style="white-space:nowrap">${c.ok ? `<b>${fmtData(c.data)}</b> <span class="dica">${diaSemana(c.data)}</span>` : esc(c.data_texto || 'a definir')}</td><td>${esc(c.evento)}</td><td class="dica">${esc(c.observacao || (c.ok && c.data_texto !== c.data ? c.data_texto : '') || '')}</td></tr>`;
  })), 'longa');

  // etapas
  h += sec('etapas', '🪜 Etapas do concurso', tabela(['#Nº', 'Etapa', 'Caráter', 'Pontuação', 'Data', 'Como é'], (a.etapas || []).map((x, i) => `<tr><td class="num">${i + 1}</td><td><b>${esc(x.nome)}</b></td>
    <td>${x.carater ? `<span class="tag ${/elimin/i.test(x.carater) ? 'elim' : ''}">${esc(x.carater)}</span>` : '—'}</td>
    <td>${esc([x.pontuacao_maxima && 'máx. ' + x.pontuacao_maxima, x.nota_minima && 'mín. ' + x.nota_minima].filter(Boolean).join(' · ') || '—')}</td>
    <td>${esc(x.data_texto || '—')}</td><td class="dica">${esc(x.descricao || '')}</td></tr>`)));

  // prova objetiva
  if (discs.length || totQ) {
    const temMin = discs.some((d) => d.minimo);
    let corpo = regras([totQ && `✍️ <b>${totQ} questões</b>`, po.tipo && esc(po.tipo), po.alternativas && `🔤 ${esc(po.alternativas)} alternativas`, po.duracao && `⏱️ ${esc(po.duracao)}`,
      totPts && `🏅 ${fmtNum(totPts)} pontos no total`]);
    corpo += tabela(['Disciplina', '#Questões', '#Peso', '#Pontos', '% da prova', ...(temMin ? ['Mínimo'] : [])], discs.map((d) => {
      const pct = totPts ? (100 * d.pts) / totPts : 0;
      return `<tr><td><span style="color:${d.cor}">●</span> <b>${esc(d.nome)}</b></td><td class="num">${d.q || '—'}</td><td class="num">${fmtNum(d.p)}</td><td class="num"><b>${fmtNum(d.pts)}</b></td>
        <td style="min-width:110px">${Math.round(pct)}%<div class="barra"><div style="width:${pct}%;background:${d.cor}"></div></div></td>${temMin ? `<td class="dica">${esc(d.minimo || '—')}</td>` : ''}</tr>`;
    }), discs.length ? `<tfoot><tr><td>Total</td><td class="num">${totQ}</td><td></td><td class="num">${fmtNum(totPts)}</td><td>100%</td>${temMin ? '<td></td>' : ''}</tr></tfoot>` : '');
    corpo += regras([po.penalidade && `⚠️ <b>Penalidade:</b> ${esc(po.penalidade)}`, po.criterio_aprovacao && `✅ <b>Para passar:</b> ${esc(po.criterio_aprovacao)}`]);
    const foco = [...discs].sort((x, y) => y.pts - x.pts).slice(0, 3).filter((d) => d.pts);
    if (foco.length && totPts) corpo += `<p class="dica">🎯 <b>Onde estão os pontos:</b> ${foco.map((d) => `${esc(d.nome)} (${Math.round((100 * d.pts) / totPts)}%)`).join(', ')}.</p>`;
    h += sec('objetiva', '✍️ Prova objetiva', corpo);
  }

  if (pd.existe) h += sec('discursiva', '📝 Prova discursiva / redação', regras([pd.descricao && esc(pd.descricao), pd.pontuacao && '🏅 ' + esc(pd.pontuacao), pd.criterio && '✅ ' + esc(pd.criterio)]));

  // TAF
  if (taf.existe || (taf.provas || []).length) {
    h += sec('taf', '🏃 Teste de aptidão física (TAF)', (taf.data_texto ? `<p>📅 ${esc(taf.data_texto)}</p>` : '') +
      tabela(['Prova', '♂ Masculino', '♀ Feminino', 'Tentativas', 'Observação'], (taf.provas || []).map((p) => `<tr><td><b>${esc(p.nome)}</b></td><td>${esc(p.masculino || '—')}</td><td>${esc(p.feminino || '—')}</td><td>${esc(p.tentativas || '—')}</td><td class="dica">${esc(p.observacao || '')}</td></tr>`)) +
      (taf.observacoes ? `<p class="dica">${esc(taf.observacoes)}</p>` : ''), 'longa');
  }
  h += `<section class="sec longa oculto quebra" data-sec="taf-imagens" id="tafImagens"><h2><span class="n">🖼️</span>Como são os exercícios do TAF (páginas do edital)</h2><div id="tafLista"></div></section>`;

  h += sec('outras', '🧩 Outras etapas', (a.outras_etapas || []).filter((x) => x.nome).map((x) => `<p><b>${esc(x.nome)}:</b> ${esc(x.descricao || '')}</p>`).join(''));

  // conteúdo programático
  const conteudo = (a.conteudo_programatico || []).filter((d) => d.disciplina);
  if (conteudo.length) {
    const tot = conteudo.reduce((s, d) => s + (d.topicos || []).length, 0);
    const marcados = conteudo.reduce((s, d, i) => s + (d.topicos || []).filter((_, j) => feitos.has(i + '|' + j)).length, 0);
    h += `<section class="sec longa quebra" data-sec="conteudo"><h2><span class="n">${++n}</span>📚 Conteúdo programático</h2>
      <p class="dica">${tot} tópicos em ${conteudo.length} disciplinas${marcados ? ` · ☑ ${marcados} já marcados como estudados (${Math.round((100 * marcados) / tot)}%)` : ''}. Use os quadradinhos para marcar o que já estudou.</p>
      ${conteudo.map((d, i) => { const t = d.topicos || []; return `<div class="disc ${t.length > 14 ? 'longa' : ''}" style="--cor:${CORES[i % CORES.length]}"><b class="t">${esc(d.disciplina)}</b> <span class="dica">· ${t.length} tópicos</span>
        <ul class="topicos ${t.length < 6 ? 'uma' : ''}">${t.map((x, j) => `<li class="${feitos.has(i + '|' + j) ? 'ok' : ''}">${esc(x)}</li>`).join('')}</ul></div>`; }).join('')}</section>`;
  }

  h += sec('atencao', '⚠️ Pontos de atenção — não perca', (a.pontos_de_atencao || []).length ? `<ul>${a.pontos_de_atencao.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '', 'atencao');
  h += sec('desempate', '⚖️ Critérios de desempate', (a.criterios_desempate || []).length ? `<ol>${a.criterios_desempate.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>` : '');
  h += sec('documentos', '📂 Documentos exigidos', (a.documentos_exigidos || []).length ? `<ul>${a.documentos_exigidos.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '');
  h += `<p class="rodape">Feito pelo Estudos Pendrive de ${esc(cfg.nome || 'Vinícius')} em ${new Date().toLocaleDateString('pt-BR')} · confira sempre o edital original e as retificações.</p>`;
  $('#folha').innerHTML = h;

  montarOpcoes();
  $('#bImprimir').onclick = () => window.print();
  if (!e.ia) $('#status').textContent = '⚡ Leitura automática (sem IA). Para mais detalhes, use “Analisar com IA” na página do edital.';
  if (e.caminho && /\.pdf$/i.test(e.caminho)) imagensTAF(url(e.caminho), taf.existe || (taf.provas || []).length > 0).catch((err) => { $('#status').textContent = 'Não consegui ler as imagens do edital: ' + err.message; });
}

// caixinhas para escolher as seções que entram no PDF (lembra da escolha)
function montarOpcoes() {
  const desligadas = new Set(JSON.parse(localStorage.getItem('edital-pdf-desligadas') || '[]'));
  const presentes = new Set([...document.querySelectorAll('[data-sec]')].map((x) => x.dataset.sec));
  $('#secoes').innerHTML = SECOES.filter(([k]) => presentes.has(k)).map(([k, t]) => `<label><input type="checkbox" data-k="${k}" ${desligadas.has(k) ? '' : 'checked'}> ${t}</label>`).join('');
  const aplicar = () => {
    const off = [...document.querySelectorAll('#secoes input')].filter((x) => !x.checked).map((x) => x.dataset.k);
    localStorage.setItem('edital-pdf-desligadas', JSON.stringify(off));
    document.querySelectorAll('[data-sec]').forEach((el) => el.classList.toggle('desligada', off.includes(el.dataset.sec)));
  };
  document.querySelectorAll('#secoes input').forEach((x) => { x.onchange = aplicar; });
  const st = document.createElement('style');
  st.textContent = '.desligada{display:none!important}';
  document.head.append(st);
  aplicar();
}

// procura no PDF do edital as páginas do TAF (de preferência as que têm imagens) e as mostra como figuras
const reTAF = /aptid[aã]o\s+f[ií]sica|\bT\.?A\.?F\b|teste\s+f[ií]sico|exame\s+f[ií]sico|prova\s+f[ií]sica|capacidade\s+f[ií]sica/gi;
const reExercicio = /barra\s+fixa|flex[aã]o|abdominal|corrida|impuls[aã]o|nata[cç][aã]o|apoio\s+de\s+frente|shuttle|meio\s+sugado|resist[eê]ncia\s+aer[oó]bica|posi[cç][aã]o\s+inicial|execu[cç][aã]o|repeti[cç][oõ]es|cron[oô]metro/gi;

async function imagensTAF(arquivo, temTAF) {
  $('#status').textContent = '🔎 Procurando as imagens do TAF no edital…';
  const pdfjs = await import('/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ url: arquivo, isEvalSupported: false }).promise;
  const opsImg = new Set([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintImageMaskXObject, pdfjs.OPS.paintImageXObjectRepeat].filter((x) => x !== undefined));
  const cands = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const texto = (await pg.getTextContent()).items.map((i) => i.str || '').join(' ');
    const sTaf = (texto.match(reTAF) || []).length, sEx = (texto.match(reExercicio) || []).length;
    // página com o tema TAF e exercícios, ou página quase sem texto logo depois de uma página do TAF (figura escaneada)
    const anteriorTAF = cands.length && cands[cands.length - 1].p === p - 1;
    if ((sTaf && sEx >= 2) || sEx >= 4 || (anteriorTAF && texto.trim().length < 400)) {
      const ops = await pg.getOperatorList();
      const imgs = ops.fnArray.filter((f) => opsImg.has(f)).length;
      cands.push({ p, pontos: sTaf * 3 + sEx, imgs, poucoTexto: texto.trim().length < 400 });
    }
    pg.cleanup();
  }
  let escolhidas = cands.filter((c) => c.imgs > 0 && (c.pontos >= 3 || c.poucoTexto));
  if (!escolhidas.length && temTAF) escolhidas = [...cands].sort((x, y) => y.pontos - x.pontos).slice(0, 3);
  escolhidas = escolhidas.slice(0, 10).sort((x, y) => x.p - y.p);
  if (!escolhidas.length) { $('#status').textContent = temTAF ? 'ℹ️ Não achei páginas com imagens do TAF neste edital.' : ''; await doc.destroy(); return; }
  const lista = $('#tafLista');
  for (const c of escolhidas) {
    $('#status').textContent = `🖼️ Preparando a página ${c.p} do edital…`;
    const pg = await doc.getPage(c.p);
    const v1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: Math.min(2.2, 1400 / v1.width) });
    const cv = document.createElement('canvas');
    cv.width = vp.width; cv.height = vp.height;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    const fig = document.createElement('figure');
    fig.className = 'taf-img';
    fig.innerHTML = `<img src="${cv.toDataURL('image/jpeg', 0.85)}" alt="Página ${c.p} do edital"><figcaption>Página ${c.p} do edital${c.imgs ? '' : ' (tabela de índices)'}</figcaption><button class="btn-mini so-tela" title="Tirar esta página do PDF">✕ tirar</button>`;
    fig.querySelector('button').onclick = () => { fig.remove(); if (!lista.children.length) $('#tafImagens').classList.add('oculto'); };
    lista.append(fig);
    $('#tafImagens').classList.remove('oculto');
    pg.cleanup();
  }
  await doc.destroy();
  $('#status').textContent = `✅ ${escolhidas.length} página(s) do TAF adicionadas ao PDF (tire as que não quiser).`;
}

iniciar().catch((err) => { $('#folha').innerHTML = `<p>Não consegui montar o resumo: ${esc(err.message)}</p>`; });

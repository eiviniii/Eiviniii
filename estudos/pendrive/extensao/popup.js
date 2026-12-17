const $ = (s) => document.querySelector(s);
const saida = $('#saida');
let aba, materiaisAchados = null, servidorURL = 'http://localhost:8765';

const enviar = (msg) => new Promise((ok, falha) => chrome.runtime.sendMessage({ ...msg, tabId: aba?.id }, (r) => {
  if (chrome.runtime.lastError) return falha(new Error(chrome.runtime.lastError.message));
  r?.ok ? ok(r.r) : falha(new Error(r?.erro || 'falhou'));
}));
const mostrar = (html, cls = '') => { $('#caixaSaida').hidden = false; saida.className = cls; saida.innerHTML = html; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtMin = (m) => m == null ? '—' : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;

async function ocupado(botao, fn) {
  botao.disabled = true;
  try { await fn(); } catch (e) { mostrar('⚠️ ' + esc(e.message), 'erro'); } finally { botao.disabled = false; }
}

const materiaEscolhida = () => $('#novaMateria').value.trim() || $('#materia').value;
// a aula do cronograma já reconhecida (id) vai junto: assim o arquivo/vídeo entra na aula certa, mesmo se o título da página for diferente
const metaAula = () => ({ materia: materiaEscolhida() || materiaisAchados?.materia || materiaisAchados?.aula?.materia || '', aula_url: aba.url, titulo: materiaisAchados?.titulo || aba.title, aula_id: materiaisAchados?.aula?.encontrada !== false ? materiaisAchados?.aula?.id || '' : '', curso_url: materiaisAchados?.curso_url || '' });
const ehProdez = (h) => /(^|\.)prodezconcursos\.com\.br$/.test(h);

async function iniciar() {
  [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  servidorURL = (await chrome.storage.local.get('servidor')).servidor || servidorURL;
  enviar({ tipo: 'status' }).then((st) => { if (st?.endereco) servidorURL = st.endereco; }).catch(() => {});
  $('#abrir').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: servidorURL }); };

  try { await enviar({ tipo: 'status' }); $('#st').innerHTML = '<span class="ponto on"></span> pendrive conectado'; carregarHoje(); mostrarFaltando(); window.depoisDeConectar?.(); }
  catch { $('#st').innerHTML = '<span class="ponto off"></span> desligado — rode INICIAR-ESTUDOS'; }
  document.querySelectorAll('[data-ir]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: servidorURL + '/' + a.dataset.ir }); }; });
  document.querySelectorAll('nav button').forEach((b) => { b.onclick = () => trocarAba(b.dataset.aba); });
  const { abaPopup, ajustes = {} } = await chrome.storage.local.get(['abaPopup', 'ajustes']);
  // numa aula do Prodez, abre direto na aba Aula
  const naAula = /\/aula\//.test(aba?.url || '') && /^https?:/.test(aba?.url || '') && ehProdez(new URL(aba.url).hostname);
  const inicial = location.hash === '#opcoes' ? 'ajustes' : ajustes.abaInicial || (naAula ? 'aula' : abaPopup);
  if (inicial && document.getElementById('aba-' + inicial)) trocarAba(inicial);
  enviar({ tipo: 'statusFlashcards' }).then((st) => { if (st?.emAndamento) mostrarImportando(st); }).catch(() => {});

  const host = aba?.url?.startsWith('http') ? new URL(aba.url).hostname : '';
  const { auto = {} } = await chrome.storage.local.get('auto');
  $('#auto').checked = auto[host] ?? ehProdez(host);
  $('#auto').onchange = async () => {
    const { auto = {} } = await chrome.storage.local.get('auto');
    auto[host] = $('#auto').checked;
    await chrome.storage.local.set({ auto });
  };

  const { gravando, interceptar } = await chrome.storage.session.get(['gravando', 'interceptar']);
  atualizarGravar(gravando);
  $('#interceptar').checked = !!(interceptar && interceptar.expira > Date.now());

  // pré-carrega matérias e detecta se esta página é uma aula do cronograma
  carregarMateriais(false).catch(() => {});
}

async function carregarMateriais(mostrarLista = true) {
  const r = await enviar({ tipo: 'materiais', clicar: mostrarLista });
  materiaisAchados = r;
  const sel = $('#materia');
  const opcoes = [...new Set((r.materias || []).filter(Boolean))];
  sel.innerHTML = '<option value="">Matéria (automática)</option>' + opcoes.map((m) => `<option>${esc(m)}</option>`).join('');
  const mat = r.materia || r.aula?.materia;
  if (r.titulo) { $('#infoTitulo').textContent = r.titulo; $('#infoAula').textContent = `${mat || 'matéria?'}${r.aula?.encontrada ? ` · Semana ${r.aula.semana} do cronograma` : ''}`; }
  if (!mostrarLista) return r;
  const tipos = ['Apresentação', 'Exercícios', 'Mapa mental', 'Outros'];
  const icone = (it) => it.bytes || it.disco ? '💾' : it.pagina ? '🌐' : '🔗';
  const falhas = r.itens.filter((it) => it.falhou);
  const bons = r.itens.map((it, i) => [it, i]).filter(([it]) => !it.falhou);
  $('#listaMat').innerHTML = (bons.length ? bons.map(([it, i]) => `<div class="item"><input type="checkbox" data-i="${i}" ${it.tipo !== 'Outros' ? 'checked' : ''}>
    <span style="flex:1" title="${it.bytes || it.disco ? 'arquivo já capturado' : it.pagina ? 'abre o visualizador escondido e pega o arquivo' : 'link do arquivo'}">${icone(it)} ${esc(it.nome)}</span><select data-t="${i}">${tipos.map((t) => `<option ${t === it.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`).join('') : '') +
    (falhas.length ? `<div class="dica erro">Não achei o arquivo de: ${falhas.map((f) => esc(f.nome)).join(', ')}. Abra o material no site e use “💾 Salvar o que está aberto” abaixo.</div>` : '') +
    (bons.length ? '<div class="linha"><button class="pri" id="bConfirma">Baixar selecionados para o pendrive</button></div>' : '');
  if (!bons.length && !falhas.length) $('#listaMat').innerHTML +=
    '<div class="dica">Não achei materiais nesta página. Abra o material no site e use “💾 Salvar o que está aberto”.</div>';
  const b = $('#bConfirma');
  if (b) b.onclick = () => ocupado(b, baixarSelecionados);
  return r;
}

async function baixarSelecionados() {
  const meta = metaAula();
  if (!meta.materia) throw new Error('Não identifiquei a matéria: escolha ou digite.');
  const itens = [...document.querySelectorAll('#listaMat input[data-i]')].filter((c) => c.checked).map((c) => ({ ...materiaisAchados.itens[c.dataset.i], tipo: document.querySelector(`[data-t="${c.dataset.i}"]`).value }));
  if (!itens.length) throw new Error('Nenhum arquivo marcado.');
  mostrar(`Baixando ${itens.length} arquivo(s)…`);
  const res = await enviar({ tipo: 'baixar', itens, meta });
  mostrar(res.map((x) => x.ok ? `<span class="ok">✔ ${esc(x.nome)}${x.duplicado ? ' (já estava salvo)' : ''}</span>` : `<span class="erro">✘ ${esc(x.nome)}: ${esc(x.erro)}</span>`).join('\n'));
}

$('#bPainel').onclick = () => ocupado($('#bPainel'), async () => {
  mostrar('Lendo a tela…');
  const { dados: d, achados } = await enviar({ tipo: 'painel' });
  const n = Object.keys(achados).length;
  mostrar(`<b class="${n ? 'ok' : 'erro'}">${n ? '✔ Painel salvo no pendrive' : 'Não reconheci os números desta tela'}</b>
⏱️ Hoje: ${fmtMin(d.tempo_hoje_min)} · Total: ${fmtMin(d.tempo_total_min)}
🔥 Sequência: ${d.sequencia ?? '—'} · ✍️ Questões: ${d.questoes ?? '—'}
✅ Acertos: ${d.acertos ?? '—'} · ❌ Erros: ${d.erros ?? '—'}
📚 Matérias: ${d.materias.length} · 🎯 Tópicos: ${d.topicos.length}
${d.materias.slice(0, 6).map((m) => `  • ${esc(m.nome)}: ${m.percentual ?? '—'}%`).join('\n')}
<span class="dica">Algum valor errado ou faltando? Use "Ensinar" abaixo.</span>`);
});

// captura em andamento (a janelinha fecha quando você clica na página, mas a captura continua)
let vigiaPopup = null;
function desenharAndamento(st) {
  const c = st.captura || {};
  const total = st.total || c.totalModulos || 0;
  mostrar(`⏳ Capturando o cronograma: módulo ${Math.min((st.feitos || 0) + 1, total || 1)} de ${total || '?'}${st.modulo ? ` (${esc(st.modulo)})` : ''}.${st.aulasVisitadas ? `\n⏱ ${st.aulasVisitadas} aulas já abertas (duração + PDFs).` : ''}
Não mexa nesta aba. Pode fechar esta janelinha: a captura continua e avisamos quando terminar.
Se travar, o sistema tenta de novo sozinho; ou pare e continue depois.
<button id="bParar" class="perigo">⏹ Parar tudo</button>`);
  $('#bCrono').disabled = true;
  $('#bParar').onclick = async () => {
    clearInterval(vigiaPopup);
    await enviar({ tipo: 'pararCaptura' });
    const s2 = await enviar({ tipo: 'statusCaptura' }).catch(() => null);
    $('#bCrono').disabled = false;
    mostrarCapturaParada(s2?.captura, 'Parado. O que já foi lido está salvo.');
  };
}
async function mostrarCapturaEmAndamento(st) {
  desenharAndamento(st);
  clearInterval(vigiaPopup);
  vigiaPopup = setInterval(async () => {
    const s2 = await enviar({ tipo: 'statusCaptura' }).catch(() => null);
    if (!s2) return;
    if (s2.emAndamento) return desenharAndamento(s2);
    clearInterval(vigiaPopup);
    $('#bCrono').disabled = false;
    mostrarFimCaptura(s2.captura);
  }, 3000);
}
function mostrarCapturaParada(c, titulo) {
  if (!c) return mostrar(titulo || 'Parado.');
  const onde = c.totalModulos ? `Parou no módulo ${Math.min((c.proximo || 0) + 1, c.totalModulos)} de ${c.totalModulos}${c.modulo ? ` (${esc(c.modulo)})` : ''}.` : '';
  mostrar(`<b class="${c.status === 'erro' ? 'erro' : ''}">${esc(titulo || (c.status === 'erro' ? '⚠️ A captura parou' : '⏸ Captura parada'))}</b>
${onde}${c.erro ? `\nMotivo: ${esc(c.erro)}` : ''}
${(c.relatorio || []).slice(-6).map(esc).join('\n')}
<button id="bContinuar" class="pri">▶ Continuar de onde parou</button> <button id="bDescartar">✕ Descartar</button>`, c.status === 'erro' ? 'erro' : '');
  $('#bContinuar').onclick = () => ocupado($('#bContinuar'), async () => {
    mostrar('Voltando para o curso e continuando…');
    const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const r = await enviar({ tipo: 'continuarCaptura', tabId: tab?.id });
    if (r?.emAndamento) { await new Promise((ok) => setTimeout(ok, 800)); const s2 = await enviar({ tipo: 'statusCaptura' }); mostrarCapturaEmAndamento(s2.emAndamento ? s2 : { feitos: 0, total: 0, captura: s2.captura }); }
  });
  $('#bDescartar').onclick = async () => { await enviar({ tipo: 'descartarCaptura' }); mostrar('Ok. O que já foi salvo continua no sistema.'); };
}
function mostrarFimCaptura(c) {
  if (!c) return;
  if (c.status === 'concluida' && c.resultado) {
    enviar({ tipo: 'resultadoVisto' }).catch(() => {});
    return mostrar(`<b class="ok">✔ ${c.resultado.total} aulas salvas em "${esc(c.resultado.curso || '')}"</b>\n${(c.resultado.relatorio || []).map(esc).join('\n')}`);
  }
  if (c.status === 'parada' || c.status === 'erro' || c.status === 'rodando') mostrarCapturaParada(c);
}
enviar({ tipo: 'statusCaptura' }).then((st) => {
  if (st?.emAndamento) return mostrarCapturaEmAndamento(st);
  const c = st?.captura;
  if (!c) return;
  if (c.status === 'concluida' && !c.visto) return mostrarFimCaptura(c);
  if (c.status === 'parada' || c.status === 'erro' || c.status === 'rodando') mostrarCapturaParada(c);
}).catch(() => {});

// quantas aulas ainda estão sem duração ou sem PDF (para o botão "Rever o que falta")
async function mostrarFaltando() {
  const f = await enviar({ tipo: 'faltando' }).catch(() => null);
  if (!f || !f.total) return;
  $('#faltaInfo').innerHTML = f.faltam
    ? `Faltam <b>${f.faltam}</b> de ${f.total} aulas: <b>${f.sem_tempo}</b> sem a duração do vídeo e <b>${f.sem_pdf}</b> sem PDF. O botão abre só essas (aula sem material no site é pulada).`
    : `<span class="ok">✔ Todas as ${f.total} aulas já têm duração e PDF.</span>`;
}

$('#bRever').onclick = () => ocupado($('#bRever'), async () => {
  const st = await enviar({ tipo: 'statusCaptura' }).catch(() => null);
  if (st?.emAndamento) return mostrarCapturaEmAndamento(st);
  mostrar('Revendo o cronograma: abrindo só as aulas que estão sem duração ou sem PDF… Não mexa nesta aba; se a janelinha fechar, continua e avisamos no fim. Abra esta janelinha na página do curso (onde aparecem as semanas).');
  const r = await enviar({ tipo: 'cronograma', rever: true, todas: true, baixar: true, nomeCurso: $('#nomeCurso').value.trim() });
  if (r.emAndamento) return mostrarCapturaEmAndamento({ ...r, captura: (await enviar({ tipo: 'statusCaptura' }).catch(() => ({})))?.captura });
});

$('#bCrono').onclick = () => ocupado($('#bCrono'), async () => {
  const st = await enviar({ tipo: 'statusCaptura' }).catch(() => null);
  if (st?.emAndamento) return mostrarCapturaEmAndamento(st);
  mostrar('Lendo o cronograma… (pode levar alguns segundos por semana). Não mexa nesta aba; se a janelinha fechar, a captura continua e avisamos no fim.');
  chrome.storage.local.set({ visitarAulas: $('#visitar').checked, visitarPdf: $('#visitarPdf').checked });
  const r = await enviar({ tipo: 'cronograma', todas: $('#todas').checked, nomeCurso: $('#nomeCurso').value.trim(), visitar: $('#visitar').checked, baixar: $('#visitarPdf').checked });
  if (r.emAndamento) return mostrarCapturaEmAndamento({ ...r, captura: (await enviar({ tipo: 'statusCaptura' }).catch(() => ({})))?.captura });
  if (r.visita) r.relatorio = [`⏱ ${r.visita.visitadas} aulas abertas · ${r.visita.pdfs} PDFs · ${Math.round(r.visita.minutos / 6) / 10} h de vídeo${r.visita.falhas ? ` · ${r.visita.falhas} não abriram` : ''}`];
  if (r.jaSalvo) return mostrar(`<b class="ok">✔ ${r.total} aulas salvas em "${esc(r.curso.nome)}"</b>\n${r.relatorio.map(esc).join('\n')}`);
  if (!r.aulas.length) return mostrar('Não encontrei aulas nesta página. Abra o cronograma do curso. Se ele estiver aberto, use Ensinar → "Uma aula do cronograma".', 'erro');
  const porSemana = {};
  r.aulas.forEach((a) => { porSemana[a.semana] = (porSemana[a.semana] || 0) + 1; });
  const ex = r.aulas.slice(0, 4).map((a) => `  • S${a.semana} ${a.dia || '?'} — ${esc(a.materia || '?')} — ${esc(a.titulo)} ${a.professor ? '(' + esc(a.professor) + ')' : ''}`).join('\n');
  mostrar(`<b class="ok">✔ ${r.enviado.aulas} aulas salvas em "${esc(r.curso.nome)}"</b>
${r.relatorio ? r.relatorio.map(esc).join('\n') : Object.entries(porSemana).map(([s, n]) => `${+s ? 'Semana ' + s : 'Extras'}: ${n} aulas`).join(' · ')}
Exemplos:
${ex}`);
});

$('#bMat').onclick = () => ocupado($('#bMat'), async () => {
  mostrar('Abrindo cada material para achar o arquivo… (não clique na página)');
  await carregarMateriais(true);
  const n = materiaisAchados.itens.filter((x) => !x.falhou).length;
  const diag = (materiaisAchados.diagnostico || []).slice(0, 6);
  mostrar(n ? `Encontrei ${n} arquivo(s). Confira os tipos e clique em baixar.` : 'Nenhum arquivo encontrado.' + (diag.length ? `<div class="dica">O que aconteceu (mande um print disto se precisar):<br>${diag.map(esc).join('<br>')}</div>` : ''), n ? '' : 'erro');
});

$('#bProx').onclick = () => ocupado($('#bProx'), async () => {
  const quantas = parseInt($('#quantas').value, 10) || 1;
  mostrar(`Baixando materiais de ${quantas} aula(s), avançando com "Próximo"… Não mexa nesta aba. Pode fechar esta janelinha: o resultado aparece no sistema.`);
  const res = await enviar({ tipo: 'proximas', quantas, meta: { materia: materiaEscolhida() } });
  mostrar(res.map((r) => `${r.falhas ? '⚠️' : '✔'} ${esc(r.materia)} — ${esc(r.titulo)}: ${r.ok} arquivo(s)${r.falhas ? `, ${r.falhas} não achado(s)` : ''}`).join('\n'));
});

$('#bDiag').onclick = () => ocupado($('#bDiag'), async () => {
  const r = await enviar({ tipo: 'diagnostico' });
  mostrar(`<span class="ok">✔ Relatório salvo:</span>\n${esc(r.arquivo)}\n<span class="dica">Ele contém a estrutura desta página (textos e links visíveis, sem senhas). Confira antes de enviar.</span>`);
});

$('#interceptar').onchange = async () => {
  const ligar = $('#interceptar').checked;
  if (ligar && !metaAula().materia) { $('#interceptar').checked = false; return mostrar('Escolha a matéria antes.', 'erro'); }
  await enviar({ tipo: 'interceptar', ligar, meta: metaAula() });
  mostrar(ligar ? 'Ligado: os próximos downloads desta aula vão direto para o pendrive (pasta da matéria).' : 'Desligado.');
};

function atualizarGravar(g) {
  const b = $('#bGravar');
  if (!g) { b.textContent = '⏺ Gravar aula'; b.className = ''; $('#gravAula')?.remove(); return; }
  const txt = { esperando: '⏹ Parar (esperando o play)', pausado: '⏹ Parar (pausado)', gravando: `⏹ Parar gravação (${Math.round((Date.now() - g.inicio) / 60000)} min)` }[g.status] || '⏹ Parar gravação';
  b.textContent = txt; b.className = 'rec';
  // mostra a qual aula do cronograma a gravação ficou ligada
  let el = $('#gravAula');
  if (!el) { b.insertAdjacentHTML('afterend', '<div class="dica" id="gravAula"></div>'); el = $('#gravAula'); }
  el.innerHTML = g.status === 'esperando' && !g.titulo ? '' : g.aula_id ? `🔗 Ligada à aula: <b>${esc(g.titulo || '')}</b>` : g.titulo ? `⚠️ Não achei "<b>${esc(g.titulo)}</b>" no cronograma — o vídeo fica salvo, mas sem aula. Capture o cronograma do curso primeiro.` : '';
}
chrome.storage.local.get('gravOpc').then(({ gravOpc = {} }) => {
  if (gravOpc.concluir === false) $('#gravConcluir').checked = false;
  if (gravOpc.seguir === false) $('#gravSeguir').checked = false;
  if (gravOpc.qualidade) $('#qualidade').value = gravOpc.qualidade;
});

$('#bGravar').onclick = () => ocupado($('#bGravar'), async () => {
  const { gravando } = await chrome.storage.session.get('gravando');
  if (gravando) {
    await enviar({ tipo: 'parar' });
    atualizarGravar(null);
    return mostrar('<span class="ok">✔ Gravação encerrada. O vídeo está no pendrive (menu Vídeos do sistema).</span>');
  }
  const meta = metaAula();
  const opc = { concluir: $('#gravConcluir').checked, seguir: $('#gravSeguir').checked, qualidade: $('#qualidade').value };
  chrome.storage.local.set({ gravOpc: opc });
  const streamId = await new Promise((ok, falha) => chrome.tabCapture.getMediaStreamId({ targetTabId: aba.id }, (id) => chrome.runtime.lastError ? falha(new Error(chrome.runtime.lastError.message)) : ok(id)));
  const r = await enviar({ tipo: 'gravar', streamId, meta, ...opc });
  atualizarGravar({ inicio: Date.now(), status: r.esperando ? 'esperando' : 'gravando' });
  mostrar(`<span class="ok">${r.esperando ? '▶ Pronto! A gravação começa quando você der play na aula.' : '⏺ Gravando!'}</span>
${r.modo === 'quadro' ? 'Gravando só o quadro do vídeo: pode abrir PDFs, mexer o mouse ou trocar de janela.' : 'Este player não deixa gravar direto: gravo a aba recortando só o player. Não abra nada por cima do vídeo.'}
Pausou o vídeo → pausa a gravação. Acabou o vídeo → salva${opc.concluir ? ' e marca a aula como concluída' : ''}.${opc.seguir && r.modo === 'quadro' ? '\nDepois, a próxima aula grava sozinha quando você der play.' : ''}
<span class="dica">Pode fechar esta janelinha. No ícone: ▶? esperando o play · REC gravando · ❚❚ pausado.</span>`);
});

$('#bEnsinar').onclick = async () => {
  const campo = $('#campo').value;
  enviar({ tipo: 'ensinar', campo, card: campo === 'card_aula' }).catch(() => {});
  setTimeout(() => window.close(), 150); // fecha o popup para você poder clicar na página
};
$('#esquecer').onclick = async (e) => {
  e.preventDefault();
  await enviar({ tipo: 'esquecer', host: new URL(aba.url).hostname });
  mostrar('Esqueci os campos ensinados deste site.');
};

// ===== novidades =====
function trocarAba(nome) {
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === nome));
  document.querySelectorAll('.aba').forEach((a) => { a.hidden = a.id !== 'aba-' + nome; });
  chrome.storage.local.set({ abaPopup: nome });
}

async function carregarHoje() {
  try {
    const h = await enviar({ tipo: 'hoje' });
    const pct = h.meta ? Math.min(100, Math.round(100 * h.minutos / h.meta)) : 0;
    $('#anelHoje').style.setProperty('--p', pct);
    $('#anelHoje').textContent = h.meta ? pct + '%' : fmtMin(h.minutos);
    $('#tHoje').textContent = h.meta ? `${fmtMin(h.minutos)} de ${fmtMin(h.meta)}` : 'estudo hoje';
    $('#tRev').textContent = h.revisoes + (h.sugestoes || 0);
    $('#tCards').textContent = h.flashcards;
    $('#tErr').textContent = h.questoes_erradas;
    const ev = (h.eventos || [])[0];
    if (ev?.data) {
      const dias = Math.round((new Date(ev.data + 'T12:00') - new Date()) / 864e5);
      $('#evento').hidden = false;
      $('#evento').innerHTML = `<b>${dias <= 0 ? 'HOJE' : dias + 'd'}</b><span>📅 ${esc(ev.evento)} — ${esc(ev.concurso || '')} (${ev.data.split('-').reverse().join('/')})</span>`;
    }
  } catch { /* sem servidor */ }
}

$('#bAberto').onclick = () => ocupado($('#bAberto'), async () => {
  mostrar('Procurando o arquivo aberto na página…');
  const meta = metaAula();
  const res = await enviar({ tipo: 'capturarAberto', tipoMaterial: $('#tipoAberto').value, meta });
  mostrar(res.map((x) => x.ok ? `<span class="ok">✔ ${esc(x.nome)}${x.duplicado ? ' (já estava salvo)' : ''}</span>` : `<span class="erro">✘ ${esc(x.nome)}: ${esc(x.erro)}</span>`).join('\n'));
});

$('#bNota').onclick = () => ocupado($('#bNota'), async () => {
  const texto = $('#notaTxt').value.trim();
  if (!texto) throw new Error('Escreva a anotação.');
  const meta = metaAula();
  await enviar({ tipo: 'nota', nota: { titulo: meta.titulo || 'Anotação rápida', materia: meta.materia, texto: texto + (aba?.url ? `\n\n[Aula](${aba.url})` : '') } });
  $('#notaTxt').value = '';
  mostrar('<span class="ok">✔ Anotação salva em Anotações.</span>');
});

function mostrarImportando(st) {
  $('#fcBarra').hidden = false;
  $('#fcBarra i').style.width = st.total ? Math.min(100, 100 * st.feitos / Math.min(st.total, +$('#fcMax').value || st.total)) + '%' : '30%';
  mostrar(`⏳ Importando flashcards: ${st.feitos}${st.total ? ' de ' + st.total : ''} lidos, ${st.novos} novos.\nNão mexa na aba. Pode fechar esta janelinha.\n<button id="bPararFC">⏹ Parar</button>`);
  $('#bPararFC').onclick = () => enviar({ tipo: 'pararFlashcards' });
  clearTimeout(mostrarImportando.t);
  mostrarImportando.t = setTimeout(() => enviar({ tipo: 'statusFlashcards' }).then((s) => s?.emAndamento && mostrarImportando(s)).catch(() => {}), 1500);
}

$('#bFC').onclick = () => ocupado($('#bFC'), async () => {
  const st = await enviar({ tipo: 'statusFlashcards' }).catch(() => null);
  if (st?.emAndamento) return mostrarImportando(st);
  mostrarImportando({ feitos: 0, novos: 0, total: 0 });
  const r = await enviar({ tipo: 'flashcards', maximo: +$('#fcMax').value || 300 });
  clearTimeout(mostrarImportando.t);
  $('#fcBarra i').style.width = '100%';
  mostrar(`<b class="ok">✔ ${r.novos} flashcards novos</b> (${r.repetidos} já existiam, ${r.feitos} lidos${r.viaJSON ? `, ${r.viaJSON} pela lista do site` : ''}).\nEstão em Flashcards, com revisão espaçada.`);
  carregarHoje();
});

iniciar();

// ---------- opções da visita às aulas e modo análise dos flashcards ----------
chrome.storage.local.get(['visitarAulas', 'visitarPdf', 'fcAnalise']).then((o) => {
  $('#visitar').checked = !!o.visitarAulas;
  $('#visitarPdf').checked = o.visitarPdf !== false;
  $('#linhaBaixarPdf').style.opacity = $('#visitar').checked ? 1 : 0.5;
  $('#fcAnalise').checked = !!o.fcAnalise;
  infoAnalise();
});
$('#visitar').onchange = () => { $('#linhaBaixarPdf').style.opacity = $('#visitar').checked ? 1 : 0.5; chrome.storage.local.set({ visitarAulas: $('#visitar').checked }); };
$('#visitarPdf').onchange = () => chrome.storage.local.set({ visitarPdf: $('#visitarPdf').checked });
$('#fcAnalise').onchange = async () => {
  const ligar = $('#fcAnalise').checked;
  await enviar({ tipo: 'analiseFlashcards', ligar });
  infoAnalise();
};
async function infoAnalise() {
  const st = await enviar({ tipo: 'statusAnalise' }).catch(() => null);
  const el = $('#fcAnalise').checked ? (st ? `Ligado. Hoje: <b>${st.hoje || 0}</b> cards anotados${st.pct != null ? ` · ${st.pct}% de acerto` : ''}. Estude normalmente no site.` : 'Ligado.') : 'Selecione o assunto nos flashcards do Prodez e ligue aqui.';
  $('#fcAnaliseInfo').innerHTML = el;
}

const $ = (s) => document.querySelector(s);
const saida = $('#saida');
let aba, materiaisAchados = null, servidorURL = 'http://localhost:8765';

const enviar = (msg) => new Promise((ok, falha) => chrome.runtime.sendMessage({ ...msg, tabId: aba?.id }, (r) => {
  if (chrome.runtime.lastError) return falha(new Error(chrome.runtime.lastError.message));
  r?.ok ? ok(r.r) : falha(new Error(r?.erro || 'falhou'));
}));
const mostrar = (html, cls = '') => { saida.className = cls; saida.innerHTML = html; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtMin = (m) => m == null ? '—' : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;

async function ocupado(botao, fn) {
  botao.disabled = true;
  try { await fn(); } catch (e) { mostrar('⚠️ ' + esc(e.message), 'erro'); } finally { botao.disabled = false; }
}

const materiaEscolhida = () => $('#novaMateria').value.trim() || $('#materia').value;
const metaAula = () => ({ materia: materiaEscolhida(), aula_url: aba.url, titulo: materiaisAchados?.titulo || aba.title });

async function iniciar() {
  if (location.hash === '#opcoes') {
    $('#principal').hidden = true; $('#opcoes').hidden = false;
    $('#servidor').value = (await chrome.storage.local.get('servidor')).servidor || '';
    $('#salvarOp').onclick = async () => { await chrome.storage.local.set({ servidor: $('#servidor').value.trim().replace(/\/$/, '') }); $('#opMsg').textContent = 'Salvo ✔'; };
    return;
  }
  [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  servidorURL = (await chrome.storage.local.get('servidor')).servidor || servidorURL;
  $('#abrir').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: servidorURL }); };

  try { await enviar({ tipo: 'status' }); $('#st').textContent = '🟢 pendrive conectado'; }
  catch { $('#st').textContent = '🔴 servidor desligado — rode INICIAR-ESTUDOS'; }

  const host = aba?.url?.startsWith('http') ? new URL(aba.url).hostname : '';
  const { auto = {} } = await chrome.storage.local.get('auto');
  $('#auto').checked = !!auto[host];
  $('#auto').onchange = async () => {
    const { auto = {} } = await chrome.storage.local.get('auto');
    if ($('#auto').checked) auto[host] = true; else delete auto[host];
    await chrome.storage.local.set({ auto });
  };

  const { gravando, interceptar } = await chrome.storage.session.get(['gravando', 'interceptar']);
  atualizarGravar(gravando);
  $('#interceptar').checked = !!(interceptar && interceptar.expira > Date.now());

  // pré-carrega matérias e detecta se esta página é uma aula do cronograma
  carregarMateriais(false).catch(() => {});
}

async function carregarMateriais(mostrarLista = true) {
  const r = await enviar({ tipo: 'materiais' });
  materiaisAchados = r;
  const sel = $('#materia');
  const opcoes = [...new Set([r.aula?.materia, ...(r.materias || [])].filter(Boolean))];
  sel.innerHTML = '<option value="">Matéria…</option>' + opcoes.map((m) => `<option ${m === r.aula?.materia ? 'selected' : ''}>${esc(m)}</option>`).join('');
  if (r.aula?.encontrada) $('#st').textContent += ` · aula do cronograma: ${r.aula.titulo}`;
  if (!mostrarLista) return r;
  const tipos = ['Apresentação', 'Exercícios', 'Mapa mental', 'Outros'];
  $('#listaMat').innerHTML = r.itens.length ? r.itens.map((it, i) => `<div class="item"><input type="checkbox" data-i="${i}" ${it.tipo !== 'Outros' ? 'checked' : ''}>
    <span style="flex:1">${esc(it.nome)}</span><select data-t="${i}">${tipos.map((t) => `<option ${t === it.tipo ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`).join('') +
    '<div class="linha"><button class="pri" id="bConfirma">Baixar selecionados para o pendrive</button></div>'
    : '<div class="dica">Não achei links de materiais nesta página. Abra a aba "Materiais complementares" da aula e tente de novo, ou marque "Mandar para o pendrive tudo que eu baixar" e clique nos botões de download do site.</div>';
  const b = $('#bConfirma');
  if (b) b.onclick = () => ocupado(b, baixarSelecionados);
  return r;
}

async function baixarSelecionados() {
  const meta = metaAula();
  if (!meta.materia && !materiaisAchados.aula?.encontrada) throw new Error('Escolha ou digite a matéria desta aula.');
  const itens = [...document.querySelectorAll('[data-i]')].filter((c) => c.checked).map((c) => ({ ...materiaisAchados.itens[c.dataset.i], tipo: document.querySelector(`[data-t="${c.dataset.i}"]`).value }));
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

$('#bCrono').onclick = () => ocupado($('#bCrono'), async () => {
  mostrar('Lendo o cronograma… (pode levar alguns segundos por semana)');
  const r = await enviar({ tipo: 'cronograma', todas: $('#todas').checked, nomeCurso: $('#nomeCurso').value.trim() });
  if (!r.aulas.length) return mostrar('Não encontrei aulas nesta página. Abra o cronograma do curso. Se ele estiver aberto, use Ensinar → "Uma aula do cronograma".', 'erro');
  const porSemana = {};
  r.aulas.forEach((a) => { porSemana[a.semana] = (porSemana[a.semana] || 0) + 1; });
  const ex = r.aulas.slice(0, 4).map((a) => `  • S${a.semana} ${a.dia || '?'} — ${esc(a.materia || '?')} — ${esc(a.titulo)} ${a.professor ? '(' + esc(a.professor) + ')' : ''}`).join('\n');
  mostrar(`<b class="ok">✔ ${r.enviado.aulas} aulas salvas em "${esc(r.curso.nome)}"</b>
${Object.entries(porSemana).map(([s, n]) => `Semana ${s}: ${n} aulas`).join(' · ')}
Exemplos:
${ex}`);
});

$('#bMat').onclick = () => ocupado($('#bMat'), async () => { mostrar('Procurando materiais…'); await carregarMateriais(true); mostrar(`Encontrei ${materiaisAchados.itens.length} arquivo(s). Confira os tipos e clique em baixar.`); });

$('#interceptar').onchange = async () => {
  const ligar = $('#interceptar').checked;
  if (ligar && !materiaEscolhida() && !materiaisAchados?.aula?.encontrada) { $('#interceptar').checked = false; return mostrar('Escolha a matéria antes.', 'erro'); }
  await enviar({ tipo: 'interceptar', ligar, meta: metaAula() });
  mostrar(ligar ? 'Ligado: os próximos downloads desta aula vão direto para o pendrive (pasta da matéria).' : 'Desligado.');
};

function atualizarGravar(g) {
  const b = $('#bGravar');
  if (g) { b.textContent = `⏹ Parar gravação (${Math.round((Date.now() - g.inicio) / 60000)} min)`; b.className = 'rec'; }
  else { b.textContent = '⏺ Gravar vídeo'; b.className = ''; }
}

$('#bGravar').onclick = () => ocupado($('#bGravar'), async () => {
  const { gravando } = await chrome.storage.session.get('gravando');
  if (gravando) {
    const r = await enviar({ tipo: 'parar' });
    atualizarGravar(null);
    return mostrar(`<span class="ok">✔ Gravação salva no pendrive${r.minutos != null ? ` (${r.minutos} min)` : ''}.</span>`);
  }
  const meta = metaAula();
  if (!meta.materia && !materiaisAchados?.aula?.encontrada) throw new Error('Escolha a matéria antes de gravar.');
  const streamId = await new Promise((ok, falha) => chrome.tabCapture.getMediaStreamId({ targetTabId: aba.id }, (id) => chrome.runtime.lastError ? falha(new Error(chrome.runtime.lastError.message)) : ok(id)));
  await enviar({ tipo: 'gravar', streamId, meta, qualidade: $('#qualidade').value });
  atualizarGravar({ inicio: Date.now() });
  mostrar('<span class="ok">⏺ Gravando! Dê play na aula. Pode fechar esta janelinha.</span>\n<span class="dica">Se o vídeo sair preto, a plataforma protege o vídeo contra gravação (DRM).</span>');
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

iniciar();

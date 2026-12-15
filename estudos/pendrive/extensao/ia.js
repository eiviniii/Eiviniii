const id = new URLSearchParams(location.search).get('id');
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// markdown simples: títulos, negrito, itálico, listas
const md = (t) => esc(t).replace(/^### (.*)$/gm, '<h3>$1</h3>').replace(/^## (.*)$/gm, '<h2>$1</h2>').replace(/^# (.*)$/gm, '<h1>$1</h1>')
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>').replace(/^\s*[-*•] (.*)$/gm, '• $1').replace(/\n/g, '<br>');
const pedir = (msg) => new Promise((ok, falha) => chrome.runtime.sendMessage(msg, (r) => r?.ok ? ok(r.r) : falha(new Error(r?.erro || chrome.runtime.lastError?.message || 'falhou'))));
let historico = [], ultima = '', contexto = '';

async function perguntar(pergunta) {
  $('#resposta').innerHTML = '<span class="girando">⏳</span> Pensando…';
  try {
    const texto = contexto ? `${pergunta}\n\nTRECHO:\n${contexto}` : pergunta;
    const r = await pedir({ tipo: 'api', caminho: 'ia', json: { pergunta: texto, usar_busca: true, historico } });
    ultima = r.resposta;
    historico.push({ papel: 'usuario', texto }, { papel: 'ia', texto: r.resposta });
    contexto = '';
    $('#resposta').innerHTML = md(r.resposta);
    $('#msg').textContent = r.fontes?.length ? 'Usei seus materiais: ' + r.fontes.join(', ') : '';
  } catch (e) { $('#resposta').innerHTML = '⚠️ ' + esc(e.message); }
}
chrome.storage.session.get('ia-' + id).then((o) => {
  const p = o['ia-' + id] || {};
  contexto = p.contexto || '';
  if (contexto) { $('#trecho').hidden = false; $('#trecho').textContent = contexto; }
  perguntar(p.pergunta || 'Olá!');
});
$('#bSeguir').onclick = () => { const q = $('#seguir').value.trim(); if (q) { $('#seguir').value = ''; perguntar(q); } };
$('#seguir').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#bSeguir').click(); } };
$('#bNota').onclick = async () => {
  if (!ultima) return;
  await pedir({ tipo: 'nota', nota: { titulo: 'IA: ' + ($('#trecho').textContent || historico[0]?.texto || '').slice(0, 60), texto: ultima } }).then(() => $('#msg').textContent = '✔ Salvo em Anotações.', (e) => $('#msg').textContent = '⚠️ ' + e.message);
};
$('#bCards').onclick = async () => {
  if (!ultima) return;
  $('#msg').textContent = '⏳ Criando flashcards…';
  try { const r = await pedir({ tipo: 'api', caminho: 'flashcards/gerar', json: { texto: ultima, quantidade: 5 } }); $('#msg').textContent = `✔ ${r.criados} flashcards criados.`; }
  catch (e) { $('#msg').textContent = '⚠️ ' + e.message; }
};

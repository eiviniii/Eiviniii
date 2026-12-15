const q = new URLSearchParams(location.search);
document.getElementById('site').textContent = q.get('site') || 'Este site';
const frases = ['A vaga tem o nome de quem não parou.', 'Mais alguns minutos e a pausa é sua.', 'Disciplina é lembrar o que você quer.', 'Seu futuro eu agradece este foco.'];
document.getElementById('frase').textContent = '“' + frases[Math.floor(Math.random() * frases.length)] + '”';
chrome.storage.local.get(['ajustes']).then(({ ajustes = {} }) => {
  const nome = (ajustes.nome ?? 'Vinícius').trim();
  document.getElementById('titulo').textContent = nome ? `Foco, ${nome}!` : 'Foco!';
});
async function tique() {
  const { foco } = await chrome.storage.local.get('foco');
  if (!foco || foco.fase !== 'foco' || foco.aguardando) { document.getElementById('tempo').textContent = '00:00'; return; }
  const s = Math.max(0, Math.round((foco.pausadoRest ?? (foco.fim - Date.now())) / 1000));
  document.getElementById('tempo').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
tique(); setInterval(tique, 1000);
document.getElementById('voltar').onclick = () => history.length > 2 ? history.go(-2) : window.close();
document.getElementById('liberar').onclick = () => chrome.runtime.sendMessage({ tipo: 'focoPausar' }, () => { const v = q.get('volta'); if (v) location.href = v; });

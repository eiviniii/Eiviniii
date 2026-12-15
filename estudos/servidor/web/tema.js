// Tema personalizável: cores, fundo (cor, degradê ou imagem), claro/escuro, tamanho da letra e cor por curso.
// Carrega ANTES do resto da página (no <head>) para não piscar com as cores padrão.
const TEMAS_PRONTOS = {
  indigo: { nome: 'Índigo', pri: '#3b5bdb', g: ['#4c6ef5', '#7048e8', '#ae3ec9'] },
  oceano: { nome: 'Oceano', pri: '#1c7ed6', g: ['#1098ad', '#1c7ed6', '#4263eb'] },
  floresta: { nome: 'Floresta', pri: '#2b8a3e', g: ['#37b24d', '#2b8a3e', '#087f5b'] },
  por_do_sol: { nome: 'Pôr do sol', pri: '#e8590c', g: ['#f59f00', '#f76707', '#e64980'] },
  rosa: { nome: 'Rosa', pri: '#d6336c', g: ['#f06595', '#d6336c', '#ae3ec9'] },
  policia: { nome: 'Farda', pri: '#1b3a6b', g: ['#1b3a6b', '#24508f', '#c9a227'] },
  vinho: { nome: 'Vinho', pri: '#a61e4d', g: ['#862e9c', '#a61e4d', '#e03131'] },
  grafite: { nome: 'Grafite', pri: '#495057', g: ['#343a40', '#495057', '#868e96'] },
};
const FUNDOS_PRONTOS = {
  aurora: 'linear-gradient(135deg,#e0e7ff 0%,#f3e8ff 50%,#ffe4e6 100%)',
  ceu: 'linear-gradient(160deg,#dbeafe 0%,#e0f2fe 60%,#f0fdfa 100%)',
  menta: 'linear-gradient(160deg,#dcfce7 0%,#ecfeff 100%)',
  pessego: 'linear-gradient(160deg,#ffedd5 0%,#fee2e2 100%)',
  noite: 'linear-gradient(160deg,#0f172a 0%,#1e1b4b 60%,#312e81 100%)',
  galaxia: 'radial-gradient(circle at 20% 20%,#4c1d95 0%,#1e1b4b 45%,#020617 100%)',
  floresta_noite: 'linear-gradient(160deg,#052e16 0%,#14532d 100%)',
};

function corMisturar(hex, alvo, p) {
  const h = (x) => parseInt(x, 16);
  const a = hex.replace('#', ''), b = alvo.replace('#', '');
  const c = [0, 2, 4].map((i) => Math.round(h(a.substr(i, 2)) * (1 - p) + h(b.substr(i, 2)) * p));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}
function corEscura(hex) {
  const v = parseInt((hex || '#ffffff').replace('#', '').padEnd(6, 'f').slice(0, 6), 16);
  return ((v >> 16) * 299 + ((v >> 8) & 255) * 587 + (v & 255) * 114) / 1000 < 128;
}

let temaAtual = {};
let coresCursos = {};
function aplicarTema(t = temaAtual) {
  temaAtual = t || {};
  const r = document.documentElement;
  const pronto = TEMAS_PRONTOS[t.preset] || TEMAS_PRONTOS.indigo;
  // cor do curso que você está fazendo (se escolheu "seguir o curso")
  const cursoCor = t.seguirCurso && t.cursoAtivo && coresCursos[t.cursoAtivo];
  const pri = cursoCor || t.pri || pronto.pri;
  const g = cursoCor ? [corMisturar(cursoCor, '#ffffff', 0.15), cursoCor, corMisturar(cursoCor, '#000000', 0.3)]
    : [t.g1 || pronto.g[0], t.g2 || pronto.g[1], t.g3 || pronto.g[2]];
  // claro / escuro / do sistema
  let modo = t.modo || 'auto';
  if (modo === 'auto') modo = matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro';
  r.dataset.tema = modo;
  r.style.setProperty('--pri', modo === 'escuro' ? corMisturar(pri, '#ffffff', 0.25) : pri);
  r.style.setProperty('--pri-claro', modo === 'escuro' ? corMisturar(pri, '#1b2029', 0.75) : corMisturar(pri, '#ffffff', 0.88));
  r.style.setProperty('--g1', g[0]); r.style.setProperty('--g2', g[1]); r.style.setProperty('--g3', g[2]);
  r.style.setProperty('--grad', `linear-gradient(135deg, ${g[0]}, ${g[1]} 60%, ${g[2]})`);
  r.style.fontSize = '';
  document.body && (document.body.style.fontSize = t.fonte ? t.fonte + 'px' : '');
  // fundo
  let fundo = '';
  if (t.fundo === 'cor' && t.fundoCor) fundo = t.fundoCor;
  else if (t.fundo === 'gradiente') fundo = FUNDOS_PRONTOS[t.fundoGrad] || FUNDOS_PRONTOS.aurora;
  else if (t.fundo === 'tema') fundo = `linear-gradient(160deg, ${corMisturar(g[0], modo === 'escuro' ? '#000000' : '#ffffff', 0.85)}, ${corMisturar(g[2], modo === 'escuro' ? '#000000' : '#ffffff', 0.8)})`;
  else if (t.fundo === 'imagem' && t.fundoImg) fundo = `url("${t.fundoImg}") center / cover fixed no-repeat`;
  r.style.setProperty('--fundo-pagina', fundo || 'var(--fundo)');
  r.dataset.fundo = fundo ? (t.fundo === 'imagem' ? 'imagem' : 'cor') : '';
  // fundo escuro com tema claro (ou o contrário): ajusta o texto que fica direto sobre o fundo
  r.style.setProperty('--vidro', t.vidro === false ? '1' : '0.86');
  if (t.fundo === 'cor' && t.fundoCor) r.dataset.fundoEscuro = corEscura(t.fundoCor) ? '1' : '';
  else if (t.fundo === 'gradiente') r.dataset.fundoEscuro = /noite|galaxia/.test(t.fundoGrad) ? '1' : '';
  else r.dataset.fundoEscuro = t.fundo === 'imagem' ? '1' : '';
  r.style.setProperty('--raio', (t.raio ?? 12) + 'px');
}

(function iniciarTema() {
  try { aplicarTema(JSON.parse(localStorage.getItem('tema') || '{}')); } catch { aplicarTema({}); }
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => aplicarTema());
  addEventListener('DOMContentLoaded', () => aplicarTema());
  fetch('/api/tema').then((r) => r.json()).then((d) => {
    coresCursos = Object.fromEntries((d.cursos || []).filter((c) => c.cor).map((c) => [String(c.id), c.cor]));
    localStorage.setItem('tema', JSON.stringify(d.tema || {}));
    aplicarTema(d.tema || {});
  }).catch(() => {});
})();

async function salvarTema(t) {
  temaAtual = t;
  localStorage.setItem('tema', JSON.stringify(t));
  aplicarTema(t);
  const r = await fetch('/api/tema', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || 'não consegui salvar');
}

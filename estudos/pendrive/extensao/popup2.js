// Popup — versão 1.6: saudação, aba Hoje, modo Foco (Pomodoro com bloqueio de distrações) e Ajustes.

const CORES_EXT = {
  indigo: ['#4c6ef5', '#7048e8', '#ae3ec9'], oceano: ['#1098ad', '#1c7ed6', '#4263eb'], floresta: ['#37b24d', '#2b8a3e', '#087f5b'],
  por_do_sol: ['#f59f00', '#f76707', '#e64980'], rosa: ['#f06595', '#d6336c', '#ae3ec9'], farda: ['#1b3a6b', '#24508f', '#c9a227'],
  vinho: ['#862e9c', '#a61e4d', '#e03131'], grafite: ['#343a40', '#495057', '#868e96'],
};
const FRASES = [
  'A aprovação é construída um dia de cada vez.', 'Constância vence talento quando o talento não é constante.',
  'Quem revisa, lembra. Quem lembra, acerta.', 'Hoje é dia de fazer o que o você do futuro vai agradecer.',
  'Uma aula por vez. Uma questão por vez. Uma vitória por vez.', 'Sua farda está sendo costurada a cada hora de estudo.',
  'Cansado? Descanse. Desistir, nunca.', 'O edital é grande, mas você é maior.',
  'Errar questão hoje é acertar na prova.', 'Disciplina é lembrar o que você quer.',
  'Pequenos passos todos os dias levam longe.', 'A vaga tem o nome de quem não parou.',
  'Foco no processo; o resultado vem.', 'Estudar quando não dá vontade é o que separa os aprovados.',
  'Revisão é o segredo que ninguém conta.', 'Você não precisa ser o melhor. Precisa ser constante.',
  'Mais 25 minutos. Só mais 25.', 'O concurso não escolhe o mais inteligente, escolhe o mais preparado.',
  'Cada flashcard é um tijolo da sua aprovação.', 'Hoje melhor que ontem, amanhã melhor que hoje.',
];
const NOME_PADRAO = 'Vinícius';

let ajustes = {};
const salvarAjustes = (mud) => { Object.assign(ajustes, mud); chrome.storage.local.set({ ajustes }); aplicarVisual(); };

function aplicarVisual() {
  const r = document.documentElement;
  let cores = CORES_EXT[ajustes.cor] || (Array.isArray(ajustes.coresSistema) && ajustes.seguirSistema ? ajustes.coresSistema : CORES_EXT.indigo);
  if (ajustes.seguirSistema && ajustes.coresSistema) cores = ajustes.coresSistema;
  r.style.setProperty('--pri', cores[0]); r.style.setProperty('--pri2', cores[1]); r.style.setProperty('--pri3', cores[2]);
  let modo = ajustes.modo || 'auto';
  if (modo === 'auto') modo = matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro';
  r.dataset.modo = modo;
  r.dataset.compacto = ajustes.compacto ? '1' : '';
  r.style.setProperty('--largura', (ajustes.largura || 400) + 'px');
  const h = new Date().getHours();
  const cumprimento = h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const nome = (ajustes.nome ?? NOME_PADRAO).trim();
  $('#saudacao').textContent = nome ? `${cumprimento}, ${nome}!` : `${cumprimento}!`;
  $('#avatar').textContent = ajustes.avatar || (nome ? nome[0].toUpperCase() : '📚');
  const dia = Math.floor(Date.now() / 864e5);
  $('#frase').textContent = ajustes.mostrarFrase === false ? '' : '“' + FRASES[(dia + (ajustes.fraseExtra || 0)) % FRASES.length] + '”';
  $('#frase').hidden = ajustes.mostrarFrase === false;
}

async function iniciarAjustes() {
  ({ ajustes = {} } = await chrome.storage.local.get('ajustes'));
  aplicarVisual();
  $('#frase').title = 'clique para outra frase';
  $('#frase').onclick = () => salvarAjustes({ fraseExtra: (ajustes.fraseExtra || 0) + 1 });
  // campos
  $('#nome').value = ajustes.nome ?? NOME_PADRAO;
  $('#avatarTxt').value = ajustes.avatar || '';
  $('#mostrarFrase').checked = ajustes.mostrarFrase !== false;
  $('#seguirSistema').checked = !!ajustes.seguirSistema;
  $('#modoExt').value = ajustes.modo || 'auto';
  $('#larguraExt').value = String(ajustes.largura || 400);
  $('#compacto').checked = !!ajustes.compacto;
  $('#abaInicial').value = ajustes.abaInicial || '';
  $('#avisoRevisao').checked = ajustes.avisoRevisao !== false;
  $('#avisoBadge').checked = ajustes.avisoBadge !== false;
  $('#avisoEstudar').checked = !!ajustes.avisoEstudar;
  $('#horaLembrete').value = ajustes.horaLembrete || '20:00';
  $('#coresExt').innerHTML = Object.entries(CORES_EXT).map(([k, c]) => `<button title="${k}" data-cor="${k}" class="${(ajustes.cor || 'indigo') === k && !ajustes.seguirSistema ? 'ativo' : ''}" style="background:linear-gradient(135deg,${c.join(',')})"></button>`).join('');
  document.querySelectorAll('#coresExt button').forEach((b) => b.onclick = () => {
    document.querySelectorAll('#coresExt button').forEach((x) => x.classList.toggle('ativo', x === b));
    $('#seguirSistema').checked = false;
    salvarAjustes({ cor: b.dataset.cor, seguirSistema: false });
  });
  let tNome;
  $('#nome').oninput = () => {
    salvarAjustes({ nome: $('#nome').value });
    clearTimeout(tNome);
    tNome = setTimeout(() => enviar({ tipo: 'api', caminho: 'config', json: { nome: $('#nome').value.trim() } }).catch(() => {}), 600);
  };
  $('#avatarTxt').oninput = () => salvarAjustes({ avatar: $('#avatarTxt').value.trim() });
  $('#mostrarFrase').onchange = () => salvarAjustes({ mostrarFrase: $('#mostrarFrase').checked });
  $('#seguirSistema').onchange = async () => {
    const seguir = $('#seguirSistema').checked;
    let coresSistema = ajustes.coresSistema;
    if (seguir) coresSistema = await coresDoSistema().catch(() => null) || coresSistema;
    salvarAjustes({ seguirSistema: seguir, coresSistema });
  };
  $('#modoExt').onchange = () => salvarAjustes({ modo: $('#modoExt').value });
  $('#larguraExt').onchange = () => salvarAjustes({ largura: +$('#larguraExt').value });
  $('#compacto').onchange = () => salvarAjustes({ compacto: $('#compacto').checked });
  $('#abaInicial').onchange = () => salvarAjustes({ abaInicial: $('#abaInicial').value });
  $('#avisoRevisao').onchange = () => salvarAjustes({ avisoRevisao: $('#avisoRevisao').checked });
  $('#avisoBadge').onchange = () => { salvarAjustes({ avisoBadge: $('#avisoBadge').checked }); enviar({ tipo: 'atualizarBadge' }).catch(() => {}); };
  $('#avisoEstudar').onchange = () => salvarAjustes({ avisoEstudar: $('#avisoEstudar').checked });
  $('#horaLembrete').onchange = () => salvarAjustes({ horaLembrete: $('#horaLembrete').value });
  $('#linkAtalhos').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); };
  $('#versaoExt').textContent = 'Extensão versão ' + chrome.runtime.getManifest().version;
  enviar({ tipo: 'status' }).then((st) => {
    const v = st?.versao || '?';
    $('#versaoExt').innerHTML = `Extensão ${chrome.runtime.getManifest().version} · Programa do pendrive ${esc(v)}` +
      (versaoMenor(v, '1.7.3') ? ' <b class="erro">— versão antiga aberta! Rode PARAR-ESTUDOS e depois INICIAR-ESTUDOS.</b>' : ' ✔');
    // aviso bem à vista no topo: com o programa antigo os PDFs não chegam ao pendrive e as telas novas não aparecem
    if (v !== '?' && versaoMenor(v, '1.7.3') && !document.querySelector('#avisoVersao')) document.body.insertAdjacentHTML('afterbegin',
      `<div id="avisoVersao" style="background:#fdecea;color:#b42318;padding:8px 10px;font-size:12px;border-bottom:1px solid #f5c2c0">⚠️ O programa aberto no computador é a versão <b>${esc(v)}</b> (antiga). Feche-o com <b>PARAR-ESTUDOS</b>, copie a pasta nova do pendrive por cima e abra <b>INICIAR-ESTUDOS</b>. Sem isso os PDFs não são salvos e as telas novas (edital em PDF, calendário) não aparecem.</div>`);
  }).catch(() => {});
  $('#servidor').value = (await chrome.storage.local.get('servidor')).servidor || '';
  $('#salvarOp').onclick = async () => { await chrome.storage.local.set({ servidor: $('#servidor').value.trim().replace(/\/$/, '') }); $('#opMsg').textContent = 'Salvo ✔'; };
  $('#bExportar').onclick = async () => {
    const tudo = await chrome.storage.local.get(null);
    const blob = new Blob([JSON.stringify(tudo, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'estudos-extensao-ajustes.json'; a.click();
  };
}

async function coresDoSistema() {
  const d = await enviar({ tipo: 'api', caminho: 'tema' });
  const t = d.tema || {};
  const cursoCor = t.seguirCurso && (d.cursos || []).find((c) => String(c.id) === String(t.cursoAtivo))?.cor;
  if (cursoCor) return [cursoCor, cursoCor, cursoCor];
  const p = { indigo: CORES_EXT.indigo, oceano: CORES_EXT.oceano, floresta: CORES_EXT.floresta, por_do_sol: CORES_EXT.por_do_sol, rosa: CORES_EXT.rosa, policia: CORES_EXT.farda, vinho: CORES_EXT.vinho, grafite: CORES_EXT.grafite }[t.preset || 'indigo'];
  return [t.g1 || p[0], t.g2 || p[1], t.g3 || p[2]];
}

// ---------- aba Hoje ----------
async function carregarAbaHoje() {
  try {
    const [planos, cfg] = await Promise.all([enviar({ tipo: 'api', caminho: 'plano' }), enviar({ tipo: 'api', caminho: 'config' })]);
    // o nome salvo no pendrive vale nos dois navegadores (Chrome e Opera)
    if (cfg?.nome && ajustes.nome == null) { ajustes.nome = cfg.nome; $('#nome').value = cfg.nome; salvarAjustes({}); }
    if (ajustes.seguirSistema) coresDoSistema().then((c) => c && salvarAjustes({ coresSistema: c })).catch(() => {});
    const aulas = planos.flatMap((p) => (p.para_hoje || []).map((a) => ({ ...a, curso: p.nome })));
    const min = aulas.reduce((s, a) => s + (a.minutos || 0), 0);
    $('#hojeResumo').textContent = aulas.length ? `${aulas.length} aula(s) · ~${fmtMin(min)}` : '';
    $('#listaHoje').innerHTML = aulas.length ? aulas.slice(0, 8).map((a, i) => `<a class="${a.atrasada ? 'atras' : ''}" data-i="${i}"><span class="bol"></span><div style="flex:1"><b>${esc(a.materia || 'Aula')}</b> · ${esc(a.titulo)}<small>${a.atrasada ? '⏳ acumulada · ' : ''}${esc(a.curso)} · ~${fmtMin(a.minutos)}${a.real ? ' ✓' : ''}</small></div><span>${a.url ? '▶' : '↗'}</span></a>`).join('') +
      (aulas.length > 8 ? `<div class="dica">+${aulas.length - 8} aulas</div>` : '')
      : `<div class="dica">${planos.length ? '🎉 Nada pendente para hoje. Que tal revisar ou fazer flashcards?' : 'Capture o cronograma do curso (aba Curso) para ver as aulas de cada dia aqui.'}</div>`;
    document.querySelectorAll('#listaHoje a').forEach((el) => el.onclick = () => {
      const a = aulas[+el.dataset.i];
      chrome.tabs.create({ url: a.url && /^https?:/.test(a.url) ? a.url : servidorURL + '/#/cursos/' + a.curso_id });
    });
  } catch { $('#listaHoje').innerHTML = '<div class="dica">Ligue o sistema do pendrive (INICIAR-ESTUDOS).</div>'; }
}

$('#bBusca').onclick = () => { const q = $('#busca').value.trim(); chrome.tabs.create({ url: servidorURL + '/#/busca/' + encodeURIComponent(q) }); };
$('#busca').onkeydown = (e) => { if (e.key === 'Enter') $('#bBusca').click(); };
$('#bNotaRapida').onclick = () => ocupado($('#bNotaRapida'), async () => {
  const texto = $('#notaRapida').value.trim();
  if (!texto) throw new Error('Escreva a anotação.');
  await enviar({ tipo: 'nota', nota: { titulo: texto.split('\n')[0].slice(0, 60), texto } });
  $('#notaRapida').value = '';
  mostrar('<span class="ok">✔ Anotação salva.</span>');
});
$('#bPerguntar').onclick = () => {
  const q = $('#notaRapida').value.trim();
  if (!q) return mostrar('Escreva a pergunta no campo acima.', 'erro');
  enviar({ tipo: 'abrirIA', pergunta: q }).catch(() => {});
};

// ---------- aba Foco ----------
let focoEstado = null, presetFoco = [25, 5];
function fmtRel(ms) { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
async function atualizarFoco() {
  focoEstado = await enviar({ tipo: 'focoStatus' }).catch(() => null);
  const f = focoEstado;
  const ativo = f && f.fase;
  $('#focoControles').hidden = !ativo;
  $('#bFoco').hidden = !!ativo && !f.aguardando;
  $('#relogio').classList.toggle('pausa', f?.fase === 'pausa');
  if (ativo) {
    const rest = f.pausadoRest ?? (f.fim - Date.now());
    const total = f.duracaoMin * 60e3;
    $('#focoTempo').textContent = fmtRel(rest);
    $('#relogio').style.setProperty('--p', Math.round(100 * (1 - rest / total)));
    $('#focoFase').textContent = f.aguardando ? (f.fase === 'pausa' ? 'foco concluído! hora da pausa' : 'pausa acabou! bora?') : f.pausadoRest != null ? '⏸ pausado' : f.fase === 'foco' ? `🎯 foco${f.materia ? ' · ' + f.materia : ''}` : '☕ pausa';
    $('#bFocoPausar').textContent = f.pausadoRest != null ? '▶ Continuar' : '⏸ Pausar';
    if (f.aguardando) $('#bFoco').textContent = f.fase === 'pausa' ? '☕ Começar pausa' : '▶ Próximo foco';
    $('#focoTopo').className = 'on'; $('#focoTopo').textContent = (f.fase === 'foco' ? '🎯 ' : '☕ ') + fmtRel(rest);
  } else {
    $('#focoTempo').textContent = fmtRel(presetFoco[0] * 60e3);
    $('#relogio').style.setProperty('--p', 0);
    $('#focoFase').textContent = 'pronto para começar';
    $('#bFoco').textContent = '▶ Começar foco';
    $('#focoTopo').className = '';
  }
  const c = f?.ciclosHoje || 0;
  $('#focoPontos').textContent = c ? '🍅'.repeat(Math.min(c, 12)) + (c > 12 ? ` +${c - 12}` : '') : '';
  $('#focoHoje').textContent = f?.minutosHoje ? `${fmtMin(f.minutosHoje)} de foco hoje` : '';
}
async function iniciarFoco() {
  const { foco: cfg = {} } = await chrome.storage.local.get('foco-cfg').then((o) => ({ foco: o['foco-cfg'] }));
  presetFoco = cfg.preset || [25, 5];
  $('#focoSites').value = (cfg.sites || ['instagram.com', 'tiktok.com', 'facebook.com', 'x.com', 'twitter.com', 'netflix.com']).join(', ');
  $('#focoBloquear').checked = cfg.bloquear !== false;
  $('#focoAuto').checked = !!cfg.auto;
  $('#focoSom').checked = cfg.som !== false;
  const marcar = () => document.querySelectorAll('#focoPresets .chip').forEach((b) => b.classList.toggle('ativo', +b.dataset.f === presetFoco[0] && +b.dataset.p === presetFoco[1] || (b.dataset.f === '0' && !$('#focoOutro').hidden)));
  const ehPreset = [[25, 5], [50, 10], [90, 15]].some(([a, b]) => a === presetFoco[0] && b === presetFoco[1]);
  if (!ehPreset) { $('#focoOutro').hidden = false; $('#focoMin').value = presetFoco[0]; $('#pausaMin').value = presetFoco[1]; }
  marcar();
  const salvarCfg = () => {
    presetFoco = $('#focoOutro').hidden ? presetFoco : [Math.max(5, Math.min(240, +$('#focoMin').value || 25)), Math.max(1, Math.min(60, +$('#pausaMin').value || 5))];
    chrome.storage.local.set({ 'foco-cfg': { preset: presetFoco, sites: $('#focoSites').value.split(/[\s,;]+/).map((s) => s.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '')).filter(Boolean), bloquear: $('#focoBloquear').checked, auto: $('#focoAuto').checked, som: $('#focoSom').checked } });
    if (!focoEstado?.fase) atualizarFoco();
  };
  document.querySelectorAll('#focoPresets .chip').forEach((b) => b.onclick = () => {
    if (b.dataset.f === '0') { $('#focoOutro').hidden = false; } else { $('#focoOutro').hidden = true; presetFoco = [+b.dataset.f, +b.dataset.p]; }
    marcar(); salvarCfg();
  });
  ['#focoMin', '#pausaMin', '#focoSites'].forEach((s) => $(s).onchange = salvarCfg);
  ['#focoBloquear', '#focoAuto', '#focoSom'].forEach((s) => $(s).onchange = salvarCfg);
  $('#bFoco').onclick = async () => {
    salvarCfg();
    if (focoEstado?.aguardando) await enviar({ tipo: 'focoProxima' });
    else await enviar({ tipo: 'focoIniciar', focoMin: presetFoco[0], pausaMin: presetFoco[1], materia: $('#focoMateria').value });
    atualizarFoco();
  };
  $('#bFocoPausar').onclick = async () => { await enviar({ tipo: 'focoPausar' }); atualizarFoco(); };
  $('#bFocoPular').onclick = async () => { await enviar({ tipo: 'focoPular' }); atualizarFoco(); };
  $('#bFocoParar').onclick = async () => { await enviar({ tipo: 'focoParar' }); atualizarFoco(); };
  $('#focoTopo').onclick = (e) => { e.preventDefault(); trocarAba('foco'); };
  enviar({ tipo: 'api', caminho: 'materias' }).then((ms) => {
    $('#focoMateria').innerHTML = '<option value="">Matéria (opcional)</option>' + [...new Set(ms.map((m) => m.materia).filter(Boolean))].map((m) => `<option>${esc(m)}</option>`).join('');
  }).catch(() => {});
  atualizarFoco();
  setInterval(atualizarFoco, 1000);
}

window.depoisDeConectar = () => carregarAbaHoje();
iniciarAjustes().then(iniciarFoco);

function versaoMenor(a, b) {
  const x = String(a).split('.').map((n) => parseInt(n) || 0), y = String(b).split('.').map((n) => parseInt(n) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}

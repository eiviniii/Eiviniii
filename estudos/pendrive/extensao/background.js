// Fundo da extensão: conversa com o servidor do pendrive, baixa materiais e controla a gravação.
const PADRAO = 'http://localhost:8765';
// O sistema usa a 8765; se ela estiver ocupada por outro programa, usa a próxima livre (até 8784).
// A extensão procura qual porta responde como "estudos-pendrive" e guarda.
let servidorAchado = null;
async function ehNosso(u) {
  try {
    const r = await fetch(u + '/api/status', { signal: AbortSignal.timeout(900) });
    return (await r.json()).app === 'estudos-pendrive';
  } catch { return false; }
}
async function servidor(procurar = false) {
  const { servidor: fixo } = await chrome.storage.local.get('servidor');
  if (fixo && fixo !== PADRAO) return fixo; // endereço informado à mão nas opções
  if (servidorAchado && !procurar) return servidorAchado;
  for (let p = 8765; p < 8785; p++) {
    const u = 'http://localhost:' + p;
    if (await ehNosso(u)) { servidorAchado = u; chrome.storage.session.set({ servidorAchado: u }).catch(() => {}); return u; }
  }
  return servidorAchado || PADRAO;
}
chrome.storage.session.get('servidorAchado').then((x) => { servidorAchado = servidorAchado || x.servidorAchado || null; }).catch(() => {});

async function api(caminho, opcoes = {}) {
  if (opcoes.json !== undefined) {
    opcoes = { ...opcoes, method: opcoes.method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opcoes.json) };
  }
  let r;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      r = await fetch((await servidor(tentativa > 0)) + '/api/' + caminho, opcoes);
      // respondeu, mas não é o sistema (outro programa nessa porta)? procura de novo
      if (!(r.headers.get('content-type') || '').includes('json') && tentativa === 0) { r = null; continue; }
      break;
    } catch { r = null; }
  }
  if (!r) throw new Error('Pendrive desligado: rode INICIAR-ESTUDOS no pendrive.');
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || 'Erro ' + r.status);
  return d;
}

// roda uma função do coletor.js dentro da aba
async function noSite(tabId, funcao, ...args) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['coletor.js'] });
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (f, a) => window.__estudos[f](...a),
    args: [funcao, args],
  });
  return res?.result;
}

// Instala no próprio site (mundo MAIN) um registro dos arquivos que a página baixa (fetch/XHR/window.open).
// Assim pegamos o endereço real do PDF quando o site abre um visualizador em vez de um link.
async function instalarEspiao(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN',
    func: () => {
      if (window.__estudosEspiao) return;
      window.__estudosEspiao = true;
      const RE = /pdf|image\/(png|jpe?g|webp)|octet-stream|officedocument/i;
      const guardar = (u) => {
        try {
          const abs = new URL(u, location.href).href;
          const d = document.documentElement.dataset;
          const l = JSON.parse(d.estudosUrls || '[]');
          l.push(abs); // repete de propósito: abrir o mesmo arquivo de novo também conta
          d.estudosUrls = JSON.stringify(l.slice(-300));
          d.estudosTotal = String(+(d.estudosTotal || 0) + 1);
        } catch {}
      };
      const fetchOrig = window.fetch;
      window.fetch = async function (...a) {
        const r = await fetchOrig.apply(this, a);
        try { if (RE.test(r.headers.get('content-type') || '')) guardar(r.url || (a[0]?.url ?? a[0])); } catch {}
        return r;
      };
      const abrir = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (m, u, ...r) {
        this.addEventListener('load', () => { try { if (RE.test(this.getResponseHeader('content-type') || '')) guardar(this.responseURL || u); } catch {} });
        return abrir.call(this, m, u, ...r);
      };
      const winOpen = window.open;
      window.open = function (u, ...r) {
        if (u) guardar(u);
        if (document.documentElement.dataset.estudosCaptura === '1') return null; // durante a captura não abre abas
        return winOpen.call(this, u, ...r);
      };
    },
  }).catch(() => {});
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// espera a aba carregar e a condição ficar verdadeira (sites SPA trocam o conteúdo sem recarregar)
async function esperarPagina(tabId, funcao, args, condicao, limite = 20000) {
  const fim = Date.now() + limite;
  while (Date.now() < fim) {
    await dormir(900);
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status !== 'complete') continue;
      const r = await noSite(tabId, funcao, ...args);
      if (condicao(r)) return r;
    } catch {}
  }
  return null;
}

// condição "a lista de aulas apareceu e parou de crescer" (duas leituras seguidas iguais)
function estavel() {
  let antes = -1;
  return (r) => { const n = r?.aulas?.length || 0; const ok = n > 0 && n === antes; antes = n; return ok; };
}

// Página do curso (Prodez): abre cada card "Semana NN" / módulo, lê as aulas e volta.
// Só UMA captura do cronograma por vez. Antes, clicar de novo (com a janelinha fechada) iniciava
// uma segunda captura em paralelo e as duas ficavam navegando na mesma aba, abrindo páginas aleatórias.
let capturaAtual = null; // { tabId, feitos, total, modulo, cancelar }

function progressoCaptura() {
  if (!capturaAtual) return;
  const { tabId, feitos, total } = capturaAtual;
  chrome.action.setBadgeText({ tabId, text: total ? `${feitos}/${total}` : '…' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#3b5bdb' }).catch(() => {});
}

async function capturarCursoInteiro(tabId, nomeCurso) {
  const tab = await chrome.tabs.get(tabId);
  const urlCurso = tab.url;
  const info = await noSite(tabId, 'cursoInfo');
  const mods = await noSite(tabId, 'listarModulos');
  if (!mods || mods.length < 2) return null; // não é a página de módulos
  const mesmaOrigem = (u) => { try { return new URL(u).origin === new URL(urlCurso).origin; } catch { return false; } };
  const noCurso = (u) => mesmaOrigem(u) && (!info.seguro || u.split(/[?#]/)[0].startsWith(info.base));
  capturaAtual.total = mods.length;
  progressoCaptura();
  let curso = null, total = 0, semAulasSeguidos = 0;
  const relatorio = [];
  try {
    for (let i = 0; i < mods.length; i++) {
      if (capturaAtual.cancelar) { relatorio.push('⏹ Parado por você.'); break; }
      const m = mods[i];
      capturaAtual.feitos = i; capturaAtual.modulo = m.rotulo; progressoCaptura();
      if (i > 0 || (await chrome.tabs.get(tabId)).url !== urlCurso) {
        await chrome.tabs.update(tabId, { url: urlCurso });
        await esperarPagina(tabId, 'listarModulos', [], (r) => r?.length >= 1, 25000);
      }
      if (capturaAtual.cancelar) { relatorio.push('⏹ Parado por você.'); break; }
      if (m.href) await chrome.tabs.update(tabId, { url: m.href });
      else await noSite(tabId, 'clicarModulo', m.indice ?? i);
      await dormir(1200);
      // o clique levou para fora do curso? não lê nada de lá e volta
      const agora = (await chrome.tabs.get(tabId)).url;
      if (!noCurso(agora)) {
        relatorio.push(`${m.rotulo}: ignorado (abriu outra página)`);
        if (++semAulasSeguidos >= 3) { relatorio.push('Parei: 3 módulos seguidos sem aulas.'); break; }
        continue;
      }
      const r = await esperarPagina(tabId, 'lerCronograma', [{ semana: m.semana, dia: m.semana ? '' : m.rotulo }], estavel(), 25000);
      if (r?.aulas?.length) {
        semAulasSeguidos = 0;
        curso = curso || r.curso;
        if (nomeCurso) curso.nome = nomeCurso;
        // salva a cada módulo: se algo parar no meio, o que já foi lido fica guardado
        const env = await api('cronograma', { json: { curso, aulas: r.aulas } }).catch(() => ({ aulas: 0 }));
        total += env.aulas || 0;
        relatorio.push(`${m.rotulo}: ${r.aulas.length} aulas`);
      } else {
        relatorio.push(`${m.rotulo}: não consegui ler`);
        if (++semAulasSeguidos >= 3) { relatorio.push('Parei: 3 módulos seguidos sem aulas.'); break; }
      }
    }
  } finally {
    capturaAtual.feitos = capturaAtual.total;
    await chrome.tabs.update(tabId, { url: urlCurso }).catch(() => {});
  }
  curso = curso || { nome: nomeCurso || 'Curso', url: urlCurso };
  return { curso, aulas: [], total, relatorio, jaSalvo: true };
}

async function lerAulaAtual(tabId) {
  await instalarEspiao(tabId);
  const r = await noSite(tabId, 'lerMateriais', { clicar: true });
  // liga a aula ao cronograma (pelo endereço ou pelo título) e corrige a matéria
  const aula = await api('aula/vincular', { json: { url: r.aula_url, titulo: r.titulo, materia: r.materia, curso_url: r.curso_url } }).catch(() => ({}));
  return { ...r, aula };
}

async function baixarAulas(tabId, quantas, meta = {}) {
  const resumo = [];
  for (let i = 0; i < quantas; i++) {
    const r = await lerAulaAtual(tabId);
    const itens = r.itens.filter((x) => x.url);
    const res = await baixarTodos(tabId, itens, { materia: meta.materia || r.materia || r.aula?.materia || '', aula_url: r.aula_url, titulo: r.titulo });
    resumo.push({ titulo: r.titulo, materia: r.materia, ok: res.filter((x) => x.ok).length, falhas: res.filter((x) => !x.ok).length + r.itens.filter((x) => !x.url).length });
    if (i === quantas - 1) break;
    const antes = (await chrome.tabs.get(tabId)).url;
    if (!(await noSite(tabId, 'clicarProximaAula'))) break;
    const ok = await esperarPagina(tabId, 'lerMateriais', [], (x) => x && x.aula_url !== antes && x.titulo, 25000);
    if (!ok) break;
    await dormir(1500);
  }
  return resumo;
}

// ---------- download de materiais ----------
function nomeDoArquivo(disp, url, sugestao, tipoMime) {
  let nome = '';
  const m = disp && (disp.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i) || disp.match(/filename\s*=\s*"?([^";]+)"?/i));
  if (m) { try { nome = decodeURIComponent(m[1].trim().replace(/^"|"$/g, '')); } catch { nome = m[1]; } }
  if (!nome) { try { nome = decodeURIComponent(new URL(url).pathname.split('/').pop()); } catch {} }
  if (!/\.[a-z0-9]{2,4}$/i.test(nome)) {
    const ext = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'application/zip': '.zip',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx' }[(tipoMime || '').split(';')[0]] || '.pdf';
    nome = (sugestao || nome || 'material').replace(/[\\/:*?"<>|]+/g, ' ').trim() + ext;
  }
  return nome;
}

async function baixar(tabId, url) {
  // 1º: pelo fundo da extensão (pega arquivos de CDN/S3 de outros domínios)
  try {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const tipo = r.headers.get('content-type') || '';
    if (/text\/html/i.test(tipo)) throw new Error('html');
    return { blob: await r.blob(), tipo, disp: r.headers.get('content-disposition') || '', final: r.url };
  } catch (e) {
    if (!tabId) throw e;
  }
  // 2º: pela própria página (usa a sessão logada do site)
  const d = await noSite(tabId, 'baixarAqui', url);
  if (!d || /text\/html/i.test(d.tipo)) throw new Error('o link abre uma página, não um arquivo');
  const blob = await (await fetch(d.dataUrl)).blob();
  return { blob, tipo: d.tipo, disp: d.disp, final: d.final };
}

async function enviarArquivo({ blob, tipo, disp, final }, item, meta) {
  const nome = nomeDoArquivo(disp, final || item.url, item.nome, tipo);
  const fd = new FormData();
  fd.append('arquivo', blob, nome);
  fd.append('nome', nome);
  fd.append('tipo', item.tipo || tipoPorNome(nome));
  fd.append('materia', meta.materia || '');
  fd.append('aula_url', meta.aula_url || '');
  fd.append('aula_titulo', meta.titulo || '');
  fd.append('origem_url', item.url);
  return api('arquivos', { method: 'POST', body: fd });
}

function tipoPorNome(n) {
  n = (n || '').toLowerCase();
  if (/mapa|mental/.test(n)) return 'Mapa mental';
  if (/exerc|lista|quest|caderno|simulado/.test(n)) return 'Exercícios';
  if (/apresenta|slide|aula/.test(n)) return 'Apresentação';
  return 'Outros';
}

async function baixarTodos(tabId, itens, meta) {
  const resultado = [];
  for (const item of itens) {
    try {
      const arq = await baixar(tabId, item.url);
      const r = await enviarArquivo(arq, item, meta);
      resultado.push({ nome: item.nome, ok: true, duplicado: r.duplicado, caminho: r.caminho });
    } catch (e) {
      resultado.push({ nome: item.nome, ok: false, erro: e.message });
    }
  }
  return resultado;
}

// ---------- modo "interceptar downloads": clique normal no botão de download do site vai para o pendrive ----------
chrome.downloads.onCreated.addListener(async (item) => {
  const { interceptar } = await chrome.storage.session.get('interceptar');
  if (!interceptar || Date.now() > interceptar.expira) return;
  if (item.byExtensionId === chrome.runtime.id) return;
  await chrome.downloads.cancel(item.id).catch(() => {});
  chrome.downloads.erase({ id: item.id }).catch(() => {});
  const url = item.finalUrl || item.url;
  try {
    const arq = await baixar(interceptar.tabId, url);
    const nome = nomeDoArquivo(arq.disp, url, item.filename?.split(/[\\/]/).pop(), arq.tipo);
    const r = await enviarArquivo(arq, { url, nome, tipo: tipoPorNome(nome) }, interceptar);
    avisar('Salvo no pendrive', `${nome} → ${interceptar.materia || 'matéria da aula'}${r.duplicado ? ' (já existia)' : ''}`);
  } catch (e) {
    avisar('Não consegui salvar', `${url.slice(0, 80)}: ${e.message}`);
  }
});

function avisar(titulo, msg) {
  chrome.notifications.create({ type: 'basic', iconUrl: 'icones/128.png', title: titulo, message: msg });
}

// ---------- gravação do vídeo (offscreen document + tabCapture) ----------
async function garantirOffscreen() {
  const existe = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existe.length) return;
  await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Gravar a videoaula para assistir offline' });
}

async function iniciarGravacao({ streamId, tabId, meta, qualidade }) {
  await garantirOffscreen();
  const r = await chrome.runtime.sendMessage({ alvo: 'offscreen', tipo: 'iniciar', streamId, servidor: await servidor(), meta, qualidade });
  if (!r?.ok) throw new Error(r?.erro || 'falha ao iniciar a gravação');
  await chrome.storage.session.set({ gravando: { tabId, inicio: Date.now(), titulo: meta.titulo, materia: meta.materia } });
  chrome.action.setBadgeText({ text: 'REC' });
  chrome.action.setBadgeBackgroundColor({ color: '#d6455d' });
  return r;
}

async function pararGravacao() {
  const r = await chrome.runtime.sendMessage({ alvo: 'offscreen', tipo: 'parar' }).catch(() => null);
  await chrome.storage.session.remove('gravando');
  chrome.action.setBadgeText({ text: '' });
  return r || { ok: true };
}

// fechou a aba que estava sendo gravada: finaliza
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { gravando } = await chrome.storage.session.get('gravando');
  if (gravando?.tabId === tabId) pararGravacao();
});

// ---------- captura automática do painel nos sites ativados ----------
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url?.startsWith('http')) return;
  if (capturaAtual) return; // a captura do cronograma está navegando nesta aba
  const { auto = {} } = await chrome.storage.local.get('auto');
  const host = new URL(tab.url).hostname;
  const padrao = /(^|\.)prodezconcursos\.com\.br$/.test(host) && auto[host] !== false;
  if (!auto[host] && !padrao) return;
  setTimeout(async () => {
    try {
      const { dados, achados } = await noSite(tabId, 'lerPainel', { auto: true });
      const util = Object.keys(achados).length >= 2 || dados.materias?.length >= 2 || dados.topicos?.length >= 2;
      if (util) {
        await api('painel', { json: dados });
        chrome.action.setBadgeText({ tabId, text: '✓' });
        chrome.action.setBadgeBackgroundColor({ tabId, color: '#2b9a66' });
      }
    } catch {}
  }, 4000);
});

// ---------- mensagens do popup ----------
chrome.runtime.onMessage.addListener((msg, remetente, responder) => {
  if (msg.alvo === 'offscreen') return false;
  if (msg.tipo === 'gravacaoTerminou') {
    chrome.storage.session.remove('gravando');
    chrome.action.setBadgeText({ text: '' });
    avisar('Vídeo salvo no pendrive', msg.info || '');
    return false;
  }
  (async () => {
    switch (msg.tipo) {
      case 'status': return { ...(await api('status')), endereco: await servidor() };
      case 'painel': {
        const r = await noSite(msg.tabId, 'lerPainel');
        const enviado = await api('painel', { json: r.dados });
        return { ...r, enviado };
      }
      case 'cronograma': {
        if (capturaAtual) return { emAndamento: true, feitos: capturaAtual.feitos, total: capturaAtual.total, modulo: capturaAtual.modulo };
        capturaAtual = { tabId: msg.tabId, feitos: 0, total: 0, modulo: '', cancelar: false };
        try {
          let r = msg.todas ? await capturarCursoInteiro(msg.tabId, msg.nomeCurso) : null;
          if (r?.jaSalvo) {
            avisar('Cronograma capturado', `${r.total} aulas salvas em "${r.curso.nome}". ${r.relatorio.slice(-1)[0] || ''}`);
            return { ...r, enviado: { aulas: r.total } };
          }
          if (!r) r = await noSite(msg.tabId, msg.todas ? 'lerTodasSemanas' : 'lerCronograma');
          if (msg.nomeCurso) r.curso.nome = msg.nomeCurso;
          if (!r.aulas.length) return { ...r, enviado: null };
          const enviado = await api('cronograma', { json: r });
          return { ...r, enviado };
        } finally {
          chrome.action.setBadgeText({ tabId: msg.tabId, text: '' }).catch(() => {});
          capturaAtual = null;
        }
      }
      case 'statusCaptura': return capturaAtual ? { emAndamento: true, feitos: capturaAtual.feitos, total: capturaAtual.total, modulo: capturaAtual.modulo } : { emAndamento: false };
      case 'pararCaptura': if (capturaAtual) capturaAtual.cancelar = true; return { ok: true };
      case 'materiais': {
        const r = msg.clicar ? await lerAulaAtual(msg.tabId) : await noSite(msg.tabId, 'lerMateriais');
        if (!msg.clicar) r.aula = await api('aula?url=' + encodeURIComponent(r.aula_url) + '&titulo=' + encodeURIComponent(r.titulo)).catch(() => ({}));
        const materias = await api('materias').catch(() => []);
        return { ...r, materias: materias.map((m) => m.materia) };
      }
      case 'proximas': return baixarAulas(msg.tabId, Math.max(1, Math.min(60, msg.quantas || 1)), msg.meta);
      case 'diagnostico': {
        await instalarEspiao(msg.tabId);
        const d = await noSite(msg.tabId, 'diagnostico');
        return api('diagnostico', { json: d });
      }
      case 'baixar': return baixarTodos(msg.tabId, msg.itens, msg.meta);
      case 'interceptar': {
        if (msg.ligar) await chrome.storage.session.set({ interceptar: { ...msg.meta, tabId: msg.tabId, expira: Date.now() + 30 * 60e3 } });
        else await chrome.storage.session.remove('interceptar');
        return { ok: true };
      }
      case 'ensinar': return noSite(msg.tabId, 'ensinar', msg.campo, msg.card);
      case 'esquecer': {
        const { aprendido = {} } = await chrome.storage.local.get('aprendido');
        delete aprendido[msg.host];
        await chrome.storage.local.set({ aprendido });
        return { ok: true };
      }
      case 'gravar': return iniciarGravacao(msg);
      case 'parar': return pararGravacao();
      default: throw new Error('comando desconhecido');
    }
  })().then((r) => responder({ ok: true, r }), (e) => responder({ ok: false, erro: e.message }));
  return true;
});

// ---------- lembretes de revisão (assunto antigo ou com dificuldade) ----------
// O servidor decide quando é hora (intervalo em Configurações) e entrega o lembrete só uma vez,
// para a página do sistema ou para cá — quem perguntar primeiro.
chrome.alarms.get('lembrete-revisao', (a) => { if (!a) chrome.alarms.create('lembrete-revisao', { delayInMinutes: 1, periodInMinutes: 5 }); });
chrome.alarms.onAlarm.addListener(async (alarme) => {
  if (alarme.name !== 'lembrete-revisao') return;
  let r;
  try { r = await api('revisoes/lembrete'); } catch { return; } // pendrive desligado: tudo bem
  if (!r.sugestao) return;
  const x = r.sugestao;
  chrome.notifications.create('revisar-' + Date.now(), {
    type: 'basic', iconUrl: 'icones/128.png', requireInteraction: true,
    title: '🔔 Hora de revisar: ' + x.assunto.slice(0, 60),
    message: x.motivo + (x.materia && x.materia !== x.assunto ? ` (${x.materia})` : ''),
    buttons: [{ title: 'Abrir revisões' }],
  });
});
async function abrirRevisoes(id) {
  if (!id.startsWith('revisar-')) return;
  chrome.notifications.clear(id);
  chrome.tabs.create({ url: (await servidor()) + '/#/revisoes' });
}
chrome.notifications.onClicked.addListener(abrirRevisoes);
chrome.notifications.onButtonClicked.addListener(abrirRevisoes);

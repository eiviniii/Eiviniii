// Fundo da extensão: conversa com o servidor do pendrive, baixa materiais e controla a gravação.
const PADRAO = 'http://localhost:8765';
const servidor = async () => (await chrome.storage.local.get('servidor')).servidor || PADRAO;

async function api(caminho, opcoes = {}) {
  if (opcoes.json !== undefined) {
    opcoes = { ...opcoes, method: opcoes.method || 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opcoes.json) };
  }
  let r;
  try { r = await fetch((await servidor()) + '/api/' + caminho, opcoes); }
  catch { throw new Error('Pendrive desligado: rode INICIAR-ESTUDOS no pendrive.'); }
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
  const { auto = {} } = await chrome.storage.local.get('auto');
  const host = new URL(tab.url).hostname;
  if (!auto[host]) return;
  setTimeout(async () => {
    try {
      const { dados, achados } = await noSite(tabId, 'lerPainel');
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
      case 'status': return api('status');
      case 'painel': {
        const r = await noSite(msg.tabId, 'lerPainel');
        const enviado = await api('painel', { json: r.dados });
        return { ...r, enviado };
      }
      case 'cronograma': {
        const r = await noSite(msg.tabId, msg.todas ? 'lerTodasSemanas' : 'lerCronograma');
        if (msg.nomeCurso) r.curso.nome = msg.nomeCurso;
        if (!r.aulas.length) return { ...r, enviado: null };
        const enviado = await api('cronograma', { json: r });
        return { ...r, enviado };
      }
      case 'materiais': {
        const r = await noSite(msg.tabId, 'lerMateriais');
        const aula = await api('aula?url=' + encodeURIComponent(r.aula_url)).catch(() => ({}));
        const materias = await api('materias').catch(() => []);
        return { ...r, aula, materias: materias.map((m) => m.materia) };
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

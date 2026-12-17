importScripts('webm.js');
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
      r = await fetch((await servidor(tentativa > 0)) + '/api/' + caminho, { signal: AbortSignal.timeout(opcoes.body instanceof FormData ? 300e3 : 120e3), ...opcoes });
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
// Nada pode ficar esperando para sempre (era isso que "travava" a captura): cada passo tem um prazo.
function comPrazo(promessa, ms, oque) {
  let t;
  return Promise.race([promessa, new Promise((_, nao) => { t = setTimeout(() => nao(new Error(`${oque} demorou demais (${Math.round(ms / 1000)} s)`)), ms); })]).finally(() => clearTimeout(t));
}
const PRAZO_SITE = { lerMateriais: 300e3, lerTodasSemanas: 240e3, ensinar: 600e3, observarFlashcards: 600e3 };
async function noSite(tabId, funcao, ...args) {
  return comPrazo((async () => {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['coletor.js'] });
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (f, a) => window.__estudos[f](...a),
      args: [funcao, args],
    });
    return res?.result;
  })(), PRAZO_SITE[funcao] || 60e3, 'A página');
}

// Instala no próprio site (mundo MAIN) um registro dos arquivos que a página baixa (fetch/XHR/window.open).
// Assim pegamos o endereço real do PDF quando o site abre um visualizador em vez de um link.
async function instalarEspiao(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, world: 'MAIN',
    func: () => {
      if (window.__estudosEspiao) return;
      window.__estudosEspiao = true;
      const RE = /pdf|image\/(png|jpe?g|webp)|octet-stream|officedocument|msword|powerpoint/i;
      const RE_BIN = /pdf|octet-stream|officedocument|msword|powerpoint|zip/i;
      const raiz = document.documentElement;
      // guarda os PRÓPRIOS BYTES dos arquivos que a página carrega: assim não depende do link
      // (links assinados expiram, visualizadores usam blob: e a extensão não consegue baixar de novo)
      const guardados = (window.__estudosArquivos = []);
      const guardar = (u) => {
        try {
          const abs = new URL(u, location.href).href;
          const d = raiz.dataset;
          const l = JSON.parse(d.estudosUrls || '[]');
          l.push(abs); // repete de propósito: abrir o mesmo arquivo de novo também conta
          d.estudosUrls = JSON.stringify(l.slice(-300));
          d.estudosTotal = String(+(d.estudosTotal || 0) + 1);
        } catch {}
      };
      const nomeDisp = (d) => { const m = d && (d.match(/filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i) || d.match(/filename\s*=\s*"?([^";]+)"?/i)); try { return m ? decodeURIComponent(m[1].trim()) : ''; } catch { return m ? m[1] : ''; } };
      const guardarBlob = async (blob, url, tipo, nome) => {
        try {
          if (!(blob instanceof Blob) || blob.size < 600 || blob.size > 120e6) return;
          const c = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
          const pdf = c[0] === 0x25 && c[1] === 0x50 && c[2] === 0x44 && c[3] === 0x46; // %PDF
          const zip = c[0] === 0x50 && c[1] === 0x4b; // docx/pptx
          const img = /image\/(png|jpe?g|webp)/i.test(tipo || blob.type) && blob.size > 40e3; // páginas de mapa mental
          if (!pdf && !zip && !img) return;
          if (guardados.some((g) => g.blob === blob || (g.blob.size === blob.size && !g.levado && Date.now() - g.t < 4000))) return; // mesmo arquivo (fetch + blob:)
          guardados.push({ blob, url: String(url || ''), tipo: pdf ? 'application/pdf' : (tipo || blob.type || ''), nome: nome || '', t: Date.now() });
          if (guardados.length > 60) guardados.splice(0, guardados.length - 60);
          raiz.dataset.estudosBytes = String(+(raiz.dataset.estudosBytes || 0) + 1);
        } catch {}
      };
      // respostas JSON da API: links de PDF dentro delas e PDF em base64 ("JVBERi0" = "%PDF-")
      const respostasJSON = (window.__estudosJSON = []);
      const olharJSON = (t, url) => {
        try {
          if (!t || t.length > 30e6) return;
          if (t.length < 3e6 && /^\s*[[{]/.test(t)) { respostasJSON.push({ url: String(url), t: Date.now(), texto: t }); if (respostasJSON.length > 80) respostasJSON.shift(); }
          const limpo = t.replace(/\\\//g, '/');
          for (const m of limpo.matchAll(/https?:\/\/[^"'\s<>\\]+?\.(pdf|pptx?|docx?)(\?[^"'\s<>\\]*)?(?=["'\s<>\\]|$)/gi)) guardar(m[0]);
          for (const m of t.matchAll(/(?:data:application\/pdf;base64,)?(JVBERi0[A-Za-z0-9+/=\\n]{300,})/g)) {
            const b64 = m[1].replace(/\\n|\s/g, '');
            const bin = atob(b64); const u8 = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
            guardarBlob(new Blob([u8], { type: 'application/pdf' }), url, 'application/pdf', '');
          }
        } catch {}
      };
      // o site usa um "token" de login no cabeçalho das chamadas da API (sem ele a API responde 403 "aula_paga");
      // guardamos o último de cada endereço para a extensão poder pedir o arquivo como o próprio site pede
      const auth = (window.__estudosAuth = window.__estudosAuth || {});
      const anotarAuth = (u, v) => { try { if (v && /^(bearer|token|jwt)\s/i.test(String(v))) auth[new URL(u, location.href).origin] = String(v); } catch {} };
      const authDe = (h) => { try { if (!h) return ''; if (h instanceof Headers) return h.get('authorization') || ''; if (Array.isArray(h)) return (h.find((x) => /^authorization$/i.test(x[0])) || [])[1] || ''; const k = Object.keys(h).find((x) => /^authorization$/i.test(x)); return k ? h[k] : ''; } catch { return ''; } };
      const fetchOrig = window.fetch;
      window.fetch = async function (...a) {
        try { const u = a[0]?.url ?? a[0]; anotarAuth(u, authDe(a[1]?.headers) || (a[0] instanceof Request ? a[0].headers.get('authorization') : '')); } catch {}
        const r = await fetchOrig.apply(this, a);
        try {
          const ct = r.headers.get('content-type') || '';
          const url = r.url || (a[0]?.url ?? a[0]);
          if (RE.test(ct)) guardar(url);
          if (r.status === 200 && (RE_BIN.test(ct) || /image\//.test(ct) || /\.pdf(\?|#|$)/i.test(url))) r.clone().blob().then((b) => guardarBlob(b, url, ct, nomeDisp(r.headers.get('content-disposition')))).catch(() => {});
          else if (r.status === 200 && /json|text\/plain/i.test(ct)) r.clone().text().then((t) => olharJSON(t, url)).catch(() => {});
        } catch {}
        return r;
      };
      const cab = XMLHttpRequest.prototype.setRequestHeader;
      XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
        try { if (/^authorization$/i.test(k)) anotarAuth(this.__estudosUrl || location.href, v); } catch {}
        return cab.call(this, k, v);
      };
      const abrir = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (m, u, ...r) {
        this.__estudosUrl = u;
        this.addEventListener('load', () => {
          try {
            const ct = this.getResponseHeader('content-type') || '';
            if (RE.test(ct)) guardar(this.responseURL || u);
            if (this.status !== 200) return;
            const disp = nomeDisp(this.getResponseHeader('content-disposition'));
            if ((this.responseType === '' || this.responseType === 'text') && /json|text\/plain/i.test(ct)) olharJSON(this.responseText, this.responseURL || u);
            else if (this.responseType === 'json' && this.response) olharJSON(JSON.stringify(this.response), this.responseURL || u);
            else if (this.responseType === 'blob') guardarBlob(this.response, this.responseURL || u, ct, disp);
            else if (this.responseType === 'arraybuffer') guardarBlob(new Blob([this.response], { type: ct }), this.responseURL || u, ct, disp);
          } catch {}
        });
        return abrir.call(this, m, u, ...r);
      };
      // visualizadores criam blob:… com o PDF inteiro
      const criarURL = URL.createObjectURL;
      URL.createObjectURL = function (o) {
        const u = criarURL.call(this, o);
        try { if (o instanceof Blob) guardarBlob(o, u, o.type, ''); } catch {}
        return u;
      };
      // botão "baixar" que cria um <a download> e clica: durante a captura guardamos em vez de abrir a janela de salvar
      const clicarA = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        try {
          if (raiz.dataset.estudosCaptura === '1' && (this.hasAttribute('download') || /^blob:/.test(this.href))) {
            guardar(this.href);
            if (/^(blob|data):/.test(this.href)) fetchOrig(this.href).then((r) => r.blob()).then((b) => guardarBlob(b, this.href, b.type, this.download)).catch(() => {});
            return;
          }
        } catch {}
        return clicarA.call(this);
      };
      const winOpen = window.open;
      window.open = function (u, ...r) {
        if (u) guardar(u);
        if (raiz.dataset.estudosCaptura === '1' && /^blob:/.test(String(u))) {
          fetchOrig(u).then((x) => x.blob()).then((b) => guardarBlob(b, u, b.type, '')).catch(() => {});
          return null; // o PDF já está aqui na página: não precisa abrir aba
        }
        // links normais abrem como num clique seu (o site pode precisar escrever na aba nova);
        // a extensão lê a aba aberta e o PDF dela vai direto para o pendrive
        return winOpen.call(this, u, ...r);
      };
    },
  }).catch(() => {});
}

// recolhe (de todos os frames da aba) os arquivos guardados pelo espião entre "desde" e "ate"
async function colherArquivos(tabId, desde = 0, ate = Infinity) {
  const res = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, world: 'MAIN',
    func: async (d, a) => {
      const l = (window.__estudosArquivos || []).filter((g) => g.t >= d && g.t <= a && !g.levado);
      const out = [];
      for (const g of l) {
        g.levado = true;
        const dataUrl = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(''); fr.readAsDataURL(g.blob); });
        if (dataUrl) out.push({ dataUrl, url: g.url, tipo: g.tipo, nome: g.nome, t: g.t, tamanho: g.blob.size });
      }
      return out;
    },
    args: [desde, ate === Infinity ? 9e15 : ate],
  }).catch(() => []);
  const todos = res.flatMap((r) => r.result || []);
  // o mesmo arquivo pode ter vindo de dois frames: fica o primeiro de cada tamanho
  const vistos = new Set();
  return todos.filter((x) => !vistos.has(x.tamanho) && vistos.add(x.tamanho));
}

async function blobDeDataUrl(d) { return (await fetch(d)).blob(); }
const dataUrlDe = (blob) => new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(''); fr.readAsDataURL(blob); });

// Google Drive / Docs: o visualizador é uma página; este é o endereço do arquivo de verdade
function urlDireta(u) {
  try {
    const x = new URL(u);
    let m;
    if (/(^|\.)drive\.google\.com$/.test(x.hostname)) {
      const id = (x.pathname.match(/\/file\/d\/([\w-]{10,})/) || [])[1] || x.searchParams.get('id');
      if (id) return `https://drive.google.com/uc?export=download&id=${id}`;
    }
    if (x.hostname === 'docs.google.com' && (m = x.pathname.match(/^\/(presentation|document|spreadsheets)\/d\/([\w-]{10,})/)))
      return `https://docs.google.com/${m[1]}/d/${m[2]}/export${m[1] === 'spreadsheets' ? '?format=pdf' : '/pdf'}`;
  } catch {}
  return '';
}

// Último recurso, e o mais parecido com você clicando em "baixar": o PRÓPRIO navegador baixa o arquivo
// (com a sua sessão, igual ao botão do visualizador de PDF) para Downloads/EstudosPendrive-temp,
// e o programa do pendrive pega o arquivo de lá e apaga o temporário.
const PASTA_TEMP = 'EstudosPendrive-temp';
const baixandoAgora = new Set();
const downloadNosso = (item) => item.byExtensionId === chrome.runtime.id || baixandoAgora.has(item.url) || baixandoAgora.has(item.finalUrl);
async function esperarDownload(id, limite = 180000) {
  const fim = Date.now() + limite;
  while (Date.now() < fim) {
    const [it] = await chrome.downloads.search({ id });
    if (!it) throw new Error('o download foi cancelado');
    if (it.state === 'complete') {
      if (/text\/html/i.test(it.mime || '')) { chrome.downloads.removeFile(id).catch(() => {}); chrome.downloads.erase({ id }).catch(() => {}); throw new Error('o navegador baixou uma página, não o arquivo'); }
      if (/json/i.test(it.mime || '')) { chrome.downloads.removeFile(id).catch(() => {}); chrome.downloads.erase({ id }).catch(() => {}); throw erroRecusa('resposta de erro em vez do arquivo'); }
      return { disco: it.filename, tipo: it.mime || '', final: it.finalUrl || it.url, disp: '', downloadId: id, nomeOriginal: (it.filename || '').split(/[\\/]/).pop().replace(/^\d{10,}-/, '') };
    }
    if (it.state === 'interrupted') throw /SERVER_(FORBIDDEN|UNAUTHORIZED)/.test(it.error || '') ? erroRecusa('acesso negado') : new Error('o download falhou (' + (it.error || '?') + ')');
    await dormir(400);
  }
  chrome.downloads.cancel(id).catch(() => {});
  throw new Error('o download demorou demais');
}
// nome do arquivo TEMPORÁRIO: sem acentos nem símbolos (alguns sistemas recusam "Invalid filename");
// o nome bonito, com acento, é dado pelo programa quando guarda no pendrive
const nomeTemp = (n) => (n || 'material').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w.\- ()]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'material';
async function baixarPeloNavegador(url, sugestao = '') {
  let nome = (sugestao || '').replace(/[\\/:*?"<>|~]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!nome) { try { nome = decodeURIComponent(new URL(url).pathname.split('/').pop()).replace(/[\\/:*?"<>|~]+/g, ' ').slice(0, 80); } catch {} }
  if (!/\.(pdf|pptx?|docx?|png|jpe?g|webp|zip|xlsx)$/i.test(nome)) nome = (nome || 'material') + '.pdf';
  nome = nomeTemp(nome);
  baixandoAgora.add(url); // o interceptador não deve pegar este (é nosso)
  try {
    const id = await chrome.downloads.download({ url, filename: `${PASTA_TEMP}/${Date.now()}-${nome}`, conflictAction: 'uniquify', saveAs: false });
    return await esperarDownload(id);
  } finally { setTimeout(() => baixandoAgora.delete(url), 3000); }
}

// Igual a você clicar no botão de baixar do visualizador de PDF: enquanto ligado, um PDF que o site abrir
// numa aba nova é BAIXADO em vez de mostrado (o servidor manda "attachment"), com o seu login e na primeira
// vez (links que só valem uma vez também funcionam). O download vai para EstudosPendrive-temp e o programa
// guarda no pendrive, ligado à aula. A aba do curso fica de fora.
const REGRA_PDF = 7001;
const suportaRegraPdf = () => !!chrome.declarativeNetRequest?.updateSessionRules && +((navigator.userAgent.match(/Chrom(?:e|ium)\/(\d+)/) || [])[1] || 0) >= 128;
async function forcarDownloadPdf(ligar, excluirTab) {
  if (!suportaRegraPdf()) return false;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [REGRA_PDF] });
    if (!ligar) return true;
    const condition = { resourceTypes: ['main_frame'], responseHeaders: [{ header: 'content-type', values: ['application/pdf*', 'application/x-pdf*', 'application/octet-stream*'] }] };
    if (excluirTab) condition.excludedTabIds = [excluirTab];
    await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ id: REGRA_PDF, priority: 1, condition,
      action: { type: 'modifyHeaders', responseHeaders: [{ header: 'content-disposition', operation: 'set', value: 'attachment' }] } }] });
    return true;
  } catch (e) { console.warn('regra de download', e); return false; }
}
chrome.alarms.onAlarm.addListener(async (alarme) => {
  if (alarme.name !== 'fim-interceptar') return;
  const { interceptar } = await chrome.storage.session.get('interceptar');
  if (!interceptar || interceptar.expira <= Date.now()) forcarDownloadPdf(false);
});

// abre um link (visualizador do site) numa aba escondida, espera carregar e pega o arquivo de lá
async function colherDeAba(url, espera = 9000, origemTab = null) {
  const tab = await chrome.tabs.create({ url, active: false });
  try { return await colherNaAba(tab.id, espera, origemTab); }
  finally { chrome.tabs.remove(tab.id).catch(() => {}); }
}

// lê o arquivo de uma aba de visualizador (a que o site abriu ou uma que nós abrimos):
// 1) a aba é o próprio PDF (https ou blob:)  2) bytes que a página baixou  3) iframe/embed/link de download
// 4) o botão "Baixar"/"Download" lá em cima: se for link, baixa o link; se for botão, clica e pega o que a página baixar
// só fecha abas de visualizador que a própria leitura abriu; nunca a aba do curso, da captura ou outra página de curso
function podeFechar(t, tabAula) {
  if (!t || t.id === tabAula || t.id === capturaAtual?.tabId) return false;
  const u = t.url || t.pendingUrl || '';
  if (/\/cursos?\//i.test(u) && !/\.pdf(\?|#|$)/i.test(u)) return false;
  if (capturaAtual?.urlCurso && u.split(/[?#]/)[0] === capturaAtual.urlCurso.split(/[?#]/)[0]) return false;
  return true;
}
const diagnosticoAbas = {};
function diag(tabId, txt) { (diagnosticoAbas[tabId] = diagnosticoAbas[tabId] || []).push(txt); }
async function colherNaAba(tabId, espera = 9000, origemTab = null) {
  const fim = Date.now() + espera;
  const nDownloads = downloadsColetados.length;
  let achados = [], clicouBaixar = false, tentouDireto = '';
  while (Date.now() < fim) {
    await dormir(900);
    if (downloadsColetados.length > nDownloads) { await Promise.allSettled(downloadsColetados.slice(nDownloads).map((d) => d.pronto)); break; } // o botão "baixar" do site funcionou
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) break;
    const u = t.url || t.pendingUrl || '';
    if (!u || u === 'about:blank') continue;
    // PDF aberto direto na aba como blob: (criado pela página da aula) — lê pela página que o criou
    if (/^blob:/.test(u)) {
      for (const origem of [origemTab, tabId].filter(Boolean)) {
        try {
          const d = await noSite(origem, 'baixarAqui', u);
          if (d && !/text\/html/i.test(d.tipo)) return [{ blob: await blobDeDataUrl(d.dataUrl), tipo: d.tipo || 'application/pdf', disp: '', final: u, viaUrl: u }];
        } catch {}
      }
      if (tentouDireto !== u && t.status === 'complete') {
        tentouDireto = u;
        try { return [{ ...(await baixarPeloNavegador(u)), viaUrl: u }]; } catch (e) { diag(tabId, 'blob: ' + e.message); }
      }
      continue;
    }
    // a aba é o arquivo (visualizador de PDF do navegador), mesmo sem ".pdf" no endereço
    if (/^https?:/.test(u) && tentouDireto !== u && t.status === 'complete') {
      tentouDireto = u;
      diag(tabId, 'aba: ' + u.slice(0, 140));
      const direta = urlDireta(u);
      let recusou = false;
      for (const x of [direta, u].filter(Boolean)) {
        try { const a = await baixar(origemTab || tabId, x); if (!/text\/html/i.test(a.tipo)) return [{ ...a, viaUrl: u }]; } catch (e) { recusou ||= ehRecusa(e); diag(tabId, 'leitura direta: ' + e.message); }
      }
      // a aba é o visualizador de PDF do navegador (botão de baixar no canto de cima) ou o Google Drive:
      // manda o navegador baixar, como se fosse o botão
      const tipoDoc = await chrome.scripting.executeScript({ target: { tabId }, func: () => document.contentType }).then((r) => r?.[0]?.result || '').catch(() => '?');
      if (recusou && /json/i.test(tipoDoc)) { diag(tabId, 'a aba mostra só um erro do site'); break; } // {"message":"aula_paga"}: não adianta esperar
      const ehPdf = tipoDoc === '?' || /pdf|octet-stream/i.test(tipoDoc);
      if (direta || ehPdf) {
        try { return [{ ...(await baixarPeloNavegador(direta || u)), viaUrl: u }]; } catch (e) { diag(tabId, 'download pelo navegador: ' + e.message); }
      }
    }
    await instalarEspiao(tabId).catch(() => {});
    achados = await colherArquivos(tabId).catch(() => []);
    if (achados.length) break;
    const vistos = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const urls = [...document.querySelectorAll('iframe[src],embed[src],object[data],a[download][href]')].map((e) => e.src || e.data || e.href).filter((x) => x && !/^javascript:/.test(x));
      const rot = (e) => [e.innerText, e.getAttribute('aria-label'), e.title, e.getAttribute('download') !== null ? 'download' : ''].join(' ');
      const botoes = [...document.querySelectorAll('a,button,[role=button]')].filter((e) => vis(e) && /baixar|download|fazer\s+download/i.test(rot(e)));
      return { urls, links: botoes.filter((b) => b.tagName === 'A' && b.href && !/^javascript:|#$/.test(b.href)).map((b) => b.href), botoes: botoes.length };
    } }).then((r) => r.map((x) => x.result || {})).catch(() => []);
    const urls = [...new Set(vistos.flatMap((v) => [...(v.links || []), ...(v.urls || [])]))];
    for (const x of urls) {
      try { const a = await baixar(tabId, x); if (!/text\/html/i.test(a.tipo)) return [{ ...a, viaUrl: x }]; } catch {}
    }
    if (!clicouBaixar && vistos.some((v) => v.botoes)) {
      clicouBaixar = true; // clica uma vez no botão de baixar; o espião pega os bytes (e o download real vai para o pendrive)
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => {
        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
        const b = [...document.querySelectorAll('a,button,[role=button]')].find((e) => vis(e) && /baixar|download/i.test([e.innerText, e.getAttribute('aria-label'), e.title].join(' ')));
        if (!b) return;
        // clique "de verdade" (alguns sites só reagem a mousedown/mouseup)
        const r = b.getBoundingClientRect(), o = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0 };
        for (const tp of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) b.dispatchEvent(new (tp.startsWith('pointer') ? PointerEvent : MouseEvent)(tp, o));
        b.click();
      } }).catch(() => {});
    }
  }
  return Promise.all(achados.map(async (x) => ({ blob: await blobDeDataUrl(x.dataUrl), tipo: x.tipo, disp: x.nome ? `attachment; filename="${x.nome}"` : '', final: x.url })));
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// espera a aba carregar e a condição ficar verdadeira (sites SPA trocam o conteúdo sem recarregar)
async function esperarPagina(tabId, funcao, args, condicao, limite = 20000) {
  const fim = Date.now() + limite;
  while (Date.now() < fim) {
    await dormir(450);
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
  capturaAtual.atualizado = Date.now();
  const { tabId, feitos, total } = capturaAtual;
  chrome.action.setBadgeText({ tabId, text: total ? `${feitos}/${total}` : '…' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#3b5bdb' }).catch(() => {});
}

// ---------- captura que não se perde: progresso guardado, roda separada da janelinha, vigia de travamento ----------
async function salvarCaptura(parcial) {
  const { captura = {} } = await chrome.storage.local.get('captura');
  const novo = { ...captura, ...parcial, atualizado: Date.now() };
  if (capturaAtual) capturaAtual.atualizado = novo.atualizado;
  await chrome.storage.local.set({ captura: novo });
  return novo;
}

// roda a captura "solta" (não depende da janelinha aberta nem do limite de 5 min do navegador para uma mensagem)
async function rodarCaptura(tabId, pedido, retomar = null) {
  const eu = (capturaAtual = { tabId, feitos: 0, total: 0, modulo: '', cancelar: false, atualizado: Date.now() });
  chrome.alarms.create('captura-vigia', { periodInMinutes: 1 });
  const opc = { visitar: !!pedido.visitar || !!pedido.rever, baixar: pedido.baixar !== false, refazer: !!pedido.refazer, rever: !!pedido.rever };
  if (!retomar) await chrome.storage.local.set({ captura: { status: 'rodando', pedido, tabId, iniciado: Date.now(), atualizado: Date.now(), proximo: 0, relatorio: [] } });
  else await salvarCaptura({ status: 'rodando', pedido, tabId, erro: '' });
  try {
    if (pedido.todas) {
      const r = await capturarCursoInteiro(tabId, pedido.nomeCurso, opc, retomar);
      if (capturaAtual !== eu) return; // foi parada ou substituída
      if (!r) throw new Error('Esta página não mostra as semanas/módulos do curso. Abra a página do curso (onde aparecem "Semana 01, Semana 02…").');
      const fim = eu.cancelar ? 'parada' : 'concluida';
      await salvarCaptura({ status: fim, resultado: { total: r.total, curso: r.curso.nome, relatorio: r.relatorio }, visto: false });
      if (fim === 'concluida') avisar('Cronograma capturado', `${r.total} aulas salvas em "${r.curso.nome}". ${r.relatorio.slice(-1)[0] || ''}`);
    } else {
      // só a semana aberta, abrindo cada aula
      const r = await noSite(tabId, 'lerCronograma');
      if (pedido.nomeCurso) r.curso.nome = pedido.nomeCurso;
      if (!r.aulas.length) throw new Error('Não encontrei aulas nesta página.');
      const env = await api('cronograma', { json: r });
      eu.total = r.aulas.length; eu.urlCurso = (await chrome.tabs.get(tabId)).url;
      await salvarCaptura({ urlCurso: eu.urlCurso });
      const v = await visitarAulasDoModulo(tabId, r.aulas, { ...opc, cursoUrl: r.curso.url, rotulo: 'Semana' });
      if (capturaAtual !== eu) return;
      const rel = [`⏱ ${v.visitadas} aulas abertas · ${v.pdfs} PDFs · ${Math.round(v.minutos / 6) / 10} h de vídeo${v.falhas ? ` · ${v.falhas} não abriram` : ''}`];
      await salvarCaptura({ status: eu.cancelar ? 'parada' : 'concluida', resultado: { total: env.aulas, curso: r.curso.nome, relatorio: rel }, visto: false });
      if (!eu.cancelar) avisar('Aulas visitadas', rel[0]);
    }
  } catch (e) {
    if (capturaAtual !== eu) return;
    await salvarCaptura({ status: 'erro', erro: e.message });
    avisar('A captura parou', `${e.message} — abra a extensão e clique em "Continuar de onde parou".`);
  } finally {
    if (capturaAtual === eu) {
      capturaAtual = null;
      chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
      chrome.alarms.clear('captura-vigia');
    }
  }
}

async function pararCaptura() {
  const eu = capturaAtual;
  if (eu) eu.cancelar = true;
  capturaAtual = null; // libera na hora, mesmo se algum passo estiver pendurado
  chrome.alarms.clear('captura-vigia');
  const { captura } = await chrome.storage.local.get('captura');
  if (captura?.status === 'rodando') await salvarCaptura({ status: 'parada' });
  const tabId = eu?.tabId ?? captura?.tabId;
  if (tabId != null) {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    const url = eu?.urlCurso || captura?.urlCurso;
    if (url) chrome.tabs.update(tabId, { url }).catch(() => {});
  }
  return { ok: true };
}

async function continuarCaptura(tabIdPreferido) {
  if (capturaAtual) return { emAndamento: true };
  const { captura } = await chrome.storage.local.get('captura');
  if (!captura?.pedido) throw new Error('Não há captura para continuar.');
  let tab = await chrome.tabs.get(captura.tabId).catch(() => null);
  if (!tab && tabIdPreferido != null) tab = await chrome.tabs.get(tabIdPreferido).catch(() => null);
  if (!tab) tab = await chrome.tabs.create({ url: captura.urlCurso || 'about:blank', active: true });
  if (captura.urlCurso && tab.url !== captura.urlCurso) await chrome.tabs.update(tab.id, { url: captura.urlCurso });
  if (captura.urlCurso) await esperarPagina(tab.id, captura.pedido.todas ? 'listarModulos' : 'lerCronograma', [], (r) => (Array.isArray(r) ? r.length >= 2 : r?.aulas?.length), 30000);
  rodarCaptura(tab.id, captura.pedido, captura); // não espera: roda solta
  return { emAndamento: true, continuando: true };
}

// vigia: a cada minuto confere se a captura está andando; se o navegador reiniciou a extensão, continua sozinha;
// se ficou parada muito tempo no mesmo passo, recomeça daquele módulo (na 2ª vez pula o módulo)
chrome.alarms.onAlarm.addListener(async (alarme) => {
  if (alarme.name !== 'captura-vigia') return;
  const { captura } = await chrome.storage.local.get('captura');
  if (!captura || captura.status !== 'rodando') { chrome.alarms.clear('captura-vigia'); return; }
  if (!capturaAtual) {
    if ((captura.autoRetomadas || 0) >= 3) { await salvarCaptura({ status: 'erro', erro: 'A extensão foi reiniciada várias vezes.' }); avisar('A captura parou', 'Abra a extensão e clique em "Continuar de onde parou".'); return; }
    await salvarCaptura({ autoRetomadas: (captura.autoRetomadas || 0) + 1 });
    continuarCaptura().catch(() => {});
    return;
  }
  if (Date.now() - (capturaAtual.atualizado || 0) < 8 * 60e3) return;
  const reinicios = (captura.reinicios || 0) + 1;
  const parcial = { reinicios };
  if (reinicios >= 2 && captura.pedido?.todas) {
    const i = capturaAtual.indice ?? captura.proximo ?? 0;
    parcial.proximo = i + 1; parcial.reinicios = 0;
    parcial.relatorio = [...(captura.relatorio || []), `⚠️ ${capturaAtual.modulo || 'módulo ' + (i + 1)}: travou duas vezes, pulei (use "Refazer" depois se quiser)`];
  }
  capturaAtual.cancelar = true;
  capturaAtual = null;
  await salvarCaptura(parcial);
  continuarCaptura().catch(() => {});
});

// Captura em DUAS fases (bem mais rápido ter o cronograma):
// 1) cronograma: passa por todas as semanas só lendo a lista de aulas (alguns segundos por semana) e já salva;
// 2) visitas (se pedido): abre cada aula para ler a duração do vídeo e baixar os PDFs.
async function capturarCursoInteiro(tabId, nomeCurso, opc = {}, retomar = null) {
  const tab = await chrome.tabs.get(tabId);
  const urlCurso = retomar?.urlCurso || tab.url;
  if (retomar && tab.url !== urlCurso) {
    await chrome.tabs.update(tabId, { url: urlCurso });
    await esperarPagina(tabId, 'listarModulos', [], (r) => r?.length >= 2, 30000);
  }
  const eu = capturaAtual;
  const parar = () => eu.cancelar || capturaAtual !== eu;
  const info = await noSite(tabId, 'cursoInfo');
  const mods = await noSite(tabId, 'listarModulos');
  if (!mods || mods.length < 2) return null; // não é a página de módulos
  const mesmaOrigem = (u) => { try { return new URL(u).origin === new URL(urlCurso).origin; } catch { return false; } };
  const noCurso = (u) => mesmaOrigem(u) && (!info.seguro || u.split(/[?#]/)[0].startsWith(info.base));
  eu.total = mods.length;
  eu.urlCurso = urlCurso;
  progressoCaptura();
  let curso = retomar?.curso || null, total = retomar?.total || 0;
  const relatorio = retomar?.relatorio || [];
  // "Rever o que falta": não relê o cronograma, só abre as aulas sem duração ou sem PDF
  const fases = opc.rever ? ['visitas'] : opc.visitar ? ['cronograma', 'visitas'] : ['cronograma'];
  const faltando = opc.rever ? await api('aulas/faltando?curso_url=' + encodeURIComponent(urlCurso)).catch(() => null) : null;
  if (faltando && !retomar) relatorio.push(`🔁 Revendo: ${faltando.faltam} aula(s) sem duração ou sem PDF (${faltando.sem_tempo} sem tempo, ${faltando.sem_pdf} sem PDF)`);
  let f0 = Math.max(0, fases.indexOf(retomar?.fase || 'cronograma'));
  let inicio = Math.min(retomar?.proximo || 0, mods.length);
  if (retomar && (inicio || f0)) relatorio.push(`▶ Continuando (${fases[f0] === 'visitas' ? 'abrindo as aulas' : 'lendo o cronograma'}) do módulo ${inicio + 1} (${mods[inicio]?.rotulo || ''})`);
  await salvarCaptura({ status: 'rodando', tabId, urlCurso, nomeCurso, opc, fase: fases[f0], proximo: inicio, total, relatorio, curso, totalModulos: mods.length });

  // abre o módulo i (pela página do curso) e devolve a lista de aulas lida
  const abrirModulo = async (i) => {
    const m = mods[i];
    if ((await chrome.tabs.get(tabId)).url !== urlCurso || i > 0) {
      await chrome.tabs.update(tabId, { url: urlCurso });
      await esperarPagina(tabId, 'listarModulos', [], (r) => r?.length >= 1, 25000);
    }
    if (m.href) await chrome.tabs.update(tabId, { url: m.href });
    else await noSite(tabId, 'clicarModulo', m.indice ?? i);
    await dormir(600);
    const agora = (await chrome.tabs.get(tabId)).url;
    if (!noCurso(agora)) return { fora: true };
    return (await esperarPagina(tabId, 'lerCronograma', [{ semana: m.semana, dia: m.semana ? '' : m.rotulo }], estavel(), 25000)) || {};
  };

  try {
    for (let f = f0; f < fases.length && !parar(); f++) {
      const fase = fases[f];
      let semAulasSeguidos = 0;
      if (fase === 'visitas' && f !== f0) relatorio.push('— Cronograma completo salvo. Agora abrindo as aulas (duração e PDFs)… —');
      for (let i = f === f0 ? inicio : 0; i < mods.length; i++) {
        if (parar()) { relatorio.push('⏹ Parado.'); break; }
        const m = mods[i];
        if (fase === 'visitas' && faltando?.curso_id && m.semana && !faltando.por_semana?.[String(+m.semana)]) {
          relatorio.push(`✔ ${m.rotulo}: nada faltando, pulei`);
          await salvarCaptura({ fase, proximo: i + 1, relatorio });
          continue;
        }
        eu.feitos = i; eu.modulo = (fase === 'visitas' ? '⏱ ' : '') + m.rotulo; eu.indice = i; progressoCaptura();
        await salvarCaptura({ fase, proximo: i, modulo: m.rotulo });
        const r = await abrirModulo(i);
        if (parar()) { relatorio.push('⏹ Parado.'); break; }
        if (r.fora) { if (fase === 'cronograma') relatorio.push(`${m.rotulo}: ignorado (abriu outra página)`); continue; }
        if (!r.aulas?.length) {
          if (fase === 'cronograma') relatorio.push(`${m.rotulo}: não consegui ler`);
          if (++semAulasSeguidos >= 3 && fase === 'cronograma' && i >= 2) { relatorio.push('Parei: 3 módulos seguidos sem aulas.'); break; }
          continue;
        }
        semAulasSeguidos = 0;
        curso = curso || r.curso;
        if (nomeCurso) curso.nome = nomeCurso;
        if (fase === 'cronograma') {
          const env = await api('cronograma', { json: { curso, aulas: r.aulas } }).catch(() => ({ aulas: 0 }));
          total += env.aulas || 0;
          relatorio.push(`${m.rotulo}: ${r.aulas.length} aulas`);
        } else {
          const v = await visitarAulasDoModulo(tabId, r.aulas, { ...opc, cursoUrl: curso.url, rotulo: m.rotulo, abrirModulo: async () => !!(await abrirModulo(i)).aulas?.length });
          relatorio.push(`⏱ ${m.rotulo}: ${v.visitadas} aulas abertas, ${v.pdfs} PDFs, ${Math.round(v.minutos / 60 * 10) / 10} h de vídeo${v.falhas ? `, ${v.falhas} não abriram` : ''}${v.puladas ? `, ${v.puladas} já feitas` : ''}`);
        }
        if (parar()) break;
        // módulo terminado: se parar agora, "Continuar" começa do próximo
        await salvarCaptura({ fase, proximo: i + 1, total, relatorio, curso, reinicios: 0 });
      }
      if (!parar() && f + 1 < fases.length) await salvarCaptura({ fase: fases[f + 1], proximo: 0 });
    }
  } finally {
    if (capturaAtual === eu) {
      eu.feitos = eu.total;
      await chrome.tabs.update(tabId, { url: urlCurso }).catch(() => {});
    }
  }
  curso = curso || { nome: nomeCurso || 'Curso', url: urlCurso };
  return { curso, aulas: [], total, relatorio, jaSalvo: true };
}

// Duração real do vídeo da aula aberta, em minutos (procura em todos os quadros: o player costuma ser um iframe)
async function lerDuracaoVideo(tabId, limite = 12000, insistir = false) {
  const fim = Date.now() + limite;
  let tentativas = 0, cutucou = false;
  while (Date.now() < fim) {
    const res = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true }, world: 'MAIN',
      func: async () => {
        const seg = [];
        const hms = (t) => { const p = t.split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
        for (const v of document.querySelectorAll('video,audio')) {
          if (!(v.duration > 0 && isFinite(v.duration))) {
            try { if (v.preload === 'none') v.preload = 'metadata'; } catch {}
            await new Promise((ok) => { const t = setTimeout(ok, 1500); v.addEventListener('loadedmetadata', () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('durationchange', () => { clearTimeout(t); ok(); }, { once: true }); });
          }
          if (v.duration > 0 && isFinite(v.duration)) seg.push(v.duration);
        }
        if (!seg.length) {
          // texto do player: "12:03 / 39:26", ou um elemento de duração (vjs-duration, plyr__time--duration...)
          for (const el of document.querySelectorAll('[class*=duration i],[class*=duracao i],[data-duration],time')) {
            const d = +el.getAttribute('data-duration');
            if (d > 0) { seg.push(d); continue; }
            const m = (el.textContent || '').trim().match(/^(?:[-\/]\s*)?((?:\d{1,2}:)?\d{1,2}:\d{2})$/);
            if (m && hms(m[1]) > 0) seg.push(hms(m[1]));
          }
          const m = (document.body?.innerText || '').match(/\d{1,2}:\d{2}(?::\d{2})?\s*\/\s*((?:\d{1,2}:)?\d{1,2}:\d{2})/);
          if (m && hms(m[1]) > 0) seg.push(hms(m[1]));
        }
        const player = document.querySelectorAll('video,audio,iframe,[class*=player i],[id*=player i]').length;
        return { seg: seg.length ? Math.max(...seg) : 0, player };
      },
    }).catch(() => []);
    const s = Math.max(0, ...res.map((x) => x?.result?.seg || 0));
    if (s > 0) { if (cutucou) await cutucarPlayer(tabId, false); return Math.max(1, Math.round(s / 60)); }
    // nenhum player na página (nem em iframes) depois de ~3 s: a aula não tem vídeo
    if (++tentativas >= 2 && !res.some((x) => x?.result?.player)) return 0;
    // tem player mas ele não informa a duração (vídeo só carrega no play)
    if (tentativas >= 2 && insistir && !cutucou) {
      // "Rever": dá play sem som por um instante (ou clica no botão de play do player) para o vídeo carregar
      cutucou = true;
      await cutucarPlayer(tabId, true);
      await dormir(2500);
      continue;
    }
    if (tentativas >= 2 && !insistir) return 0;
    if (cutucou && tentativas >= 6) break;
    await dormir(1500);
  }
  if (cutucou) await cutucarPlayer(tabId, false);
  return 0;
}

// dá play sem som (ou clica no play do player) para o vídeo informar a duração; depois pausa
async function cutucarPlayer(tabId, tocar) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, world: 'MAIN', args: [tocar],
    func: (tocar) => {
      const vids = [...document.querySelectorAll('video')];
      if (!tocar) { vids.forEach((v) => { try { v.pause(); } catch {} }); return; }
      if (vids.length) { vids.forEach((v) => { try { v.muted = true; v.preload = 'auto'; v.play().catch(() => {}); } catch {} }); return; }
      const b = document.querySelector('.vjs-big-play-button, .plyr__control--overlaid, .ytp-large-play-button, [class*=big-play i], [class*=play-button i], button[aria-label*=play i], button[title*=play i], [class*=playButton i]');
      if (b) b.click();
    },
  }).catch(() => {});
}

// Abre uma aula do cronograma, lê a duração do vídeo e baixa os PDFs ligando-os à aula.
async function visitarAula(tabId, a, opc) {
  const antes = (await chrome.tabs.get(tabId)).url;
  const novas = [];
  const ouvir = (t) => { if (t.openerTabId === tabId) novas.push(t.id); };
  chrome.tabs.onCreated.addListener(ouvir);
  let pag;
  try {
    if (a.url && /^https?:/.test(a.url)) await chrome.tabs.update(tabId, { url: a.url });
    else if (!(await noSite(tabId, 'clicarAula', (a.ordem || 1) - 1, a.titulo))) return { ok: false, motivo: 'não achei o card' };
    pag = await esperarPagina(tabId, 'lerMateriais', [], (x) => x && x.titulo && x.aula_url !== antes, novas.length ? 4000 : 20000);
  } finally { chrome.tabs.onCreated.removeListener(ouvir); }
  if (!pag && novas.length) {
    // o site abriu a aula numa aba nova: fecha a nova e abre a aula na aba do curso (não deixa abas soltas)
    const t = await chrome.tabs.get(novas[0]).catch(() => null);
    const u = t && (t.url || t.pendingUrl);
    for (const id of novas) chrome.tabs.remove(id).catch(() => {});
    if (u && /^https?:/.test(u)) {
      await chrome.tabs.update(tabId, { url: u, active: true });
      pag = await esperarPagina(tabId, 'lerMateriais', [], (x) => x && x.titulo, 20000);
    }
  }
  if (!pag) return { ok: false, motivo: 'a aula não abriu' };
  const minutos = await lerDuracaoVideo(tabId, opc.insistir ? 20000 : 12000, !!opc.insistir);
  // primeiro liga o endereço da página à aula do cronograma (o título do card é o que está salvo)
  const info = await api('aula/duracao', { json: { url: pag.aula_url, titulo: a.titulo, titulo_pagina: pag.titulo, materia: pag.materia || a.materia, curso_url: opc.cursoUrl, minutos } }).catch(() => ({}));
  let pdfs = 0, falhas = 0;
  if (opc.baixar) {
    const r = await lerAulaAtual(tabId).catch(() => null);
    if (r) {
      const itens = r.itens.filter((x) => x.url || x.bytes || x.disco);
      if (itens.length) {
        const res = await baixarTodos(tabId, itens, { materia: info.materia || r.materia || a.materia || '', aula_url: pag.aula_url, titulo: a.titulo, aula_id: info.id, silencioso: true });
        pdfs = res.filter((x) => x.ok).length; falhas = res.filter((x) => !x.ok).length;
      }
      // material conferido (a aula não tem nada no site, ou tudo foi baixado): o "Rever" não abre de novo por causa de PDF
      if (info.id) api('aula/sem-material', { json: { id: info.id, sem: !r.itens.length || (pdfs > 0 && !falhas) } }).catch(() => {});
    }
  }
  return { ok: true, minutos, pdfs, falhas, id: info.id };
}

// abre, uma por uma, as aulas da semana que está aberta (pula as que já foram visitadas antes)
async function visitarAulasDoModulo(tabId, aulas, opc) {
  const res = { visitadas: 0, pdfs: 0, minutos: 0, falhas: 0 };
  const feitas = await api('aulas/visitadas?curso_url=' + encodeURIComponent(opc.cursoUrl || '')).catch(() => []);
  // normal: pula as já abertas; "rever": só pula as que têm duração real E (PDF ou nenhum material no site)
  const completa = opc.rever ? (f) => f.real && (f.arquivos > 0 || f.sem_material || !opc.baixar) : (f) => f.real || !opc.baixar || f.arquivos > 0;
  const jaFeita = new Set(feitas.filter(completa).map((f) => (f.titulo || '').toLowerCase()));
  const temPdf = new Set(feitas.filter((f) => f.arquivos > 0).map((f) => (f.titulo || '').toLowerCase()));
  const pendentes = aulas.filter((a) => a.titulo && (opc.refazer || !jaFeita.has(a.titulo.toLowerCase())));
  res.puladas = aulas.length - pendentes.length;
  const paginaModulo = (await chrome.tabs.get(tabId)).url;
  let precisaVoltar = false;
  const eu = capturaAtual;
  for (let k = 0; k < pendentes.length; k++) {
    if (eu && (eu.cancelar || capturaAtual !== eu)) break;
    if (eu) eu.atualizado = Date.now();
    const a = pendentes[k];
    if (capturaAtual) { capturaAtual.modulo = `${opc.rotulo || ''} · aula ${k + 1}/${pendentes.length}: ${a.titulo}`.slice(0, 120); capturaAtual.aulasVisitadas = (capturaAtual.aulasVisitadas || 0); }
    if (precisaVoltar && !a.url) {
      const ok = await voltarAoModulo(tabId, opc.abrirModulo || (async () => { await chrome.tabs.update(tabId, { url: paginaModulo }); return !!(await esperarPagina(tabId, 'lerCronograma', [{}], estavel(), 20000)); }), aulas.length);
      if (!ok) { res.falhas++; break; }
    }
    // já tem PDF: no "rever" só falta a duração (não baixa de novo)
    const opcAula = opc.rever ? { ...opc, insistir: true, baixar: opc.baixar && !temPdf.has(a.titulo.toLowerCase()) } : opc;
    const r = await visitarAula(tabId, a, opcAula).catch((e) => ({ ok: false, motivo: e.message }));
    precisaVoltar = true;
    if (!r.ok) { res.falhas++; continue; }
    res.visitadas++; res.pdfs += r.pdfs || 0; res.minutos += r.minutos || 0;
    if (capturaAtual) capturaAtual.aulasVisitadas = (capturaAtual.aulasVisitadas || 0) + 1;
  }
  if (precisaVoltar) await voltarAoModulo(tabId, async () => true, aulas.length).catch(() => {});
  return res;
}

// volta para a página da semana: primeiro pelo "voltar" do navegador (rápido), senão abre o módulo de novo
async function voltarAoModulo(tabId, abrirModulo, quantas) {
  await chrome.tabs.goBack(tabId).catch(() => {});
  const r = await esperarPagina(tabId, 'lerCronograma', [{}], (x) => x?.aulas?.length === quantas, 6000);
  if (r) return true;
  return abrirModulo();
}

// nome do arquivo baixado só serve se for um nome de verdade (não "download", número ou código do blob:)
function nomeUtil(n) {
  const base = (n || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\s*\(\d+\)$/, '').trim();
  if (!base || /^(download|arquivo|file|material|documento)$/i.test(base) || /^[0-9a-f-]{12,}$/i.test(base) || !/[a-zà-ú]{3}/i.test(base.replace(/[0-9a-f]{8,}/gi, ''))) return '';
  return n;
}
async function lerAulaAtual(tabId) {
  await instalarEspiao(tabId);
  const previa = await noSite(tabId, 'lerMateriais').catch(() => ({}));
  // durante os cliques: downloads "de verdade" do site também vão para o pendrive
  const { interceptar: antes } = await chrome.storage.session.get('interceptar');
  await chrome.storage.session.set({ interceptar: { materia: previa.materia || '', aula_url: previa.aula_url, titulo: previa.titulo, tabId, expira: Date.now() + 180e3, silencioso: true, coletar: true } });
  await forcarDownloadPdf(true, tabId); // PDF aberto em aba nova vira download (como o botão do visualizador)
  const nDownloads = downloadsColetados.length;
  const abasNovas = [];
  const abasAntes = new Set((await chrome.tabs.query({})).map((t) => t.id));
  // aba aberta pela aula, ou pela aba que a aula abriu antes (o navegador costuma marcar como "dona" a aba ativa)
  const daAula = (t) => t.id !== tabId && !abasAntes.has(t.id) && (t.openerTabId === tabId || abasNovas.some((a) => a.id === t.openerTabId));
  // avisa a página que o clique abriu uma aba: o coletor não precisa esperar 10 s por um arquivo que não vai aparecer ali
  const sinalizar = () => chrome.scripting.executeScript({ target: { tabId }, func: () => { document.documentElement.dataset.estudosAbaNova = String(Date.now()); } }).catch(() => {});
  const novaAba = (t) => { if (daAula(t) && !abasNovas.some((a) => a.id === t.id)) { abasNovas.push({ id: t.id, t: Date.now() }); sinalizar(); chrome.tabs.update(tabId, { active: true }).catch(() => {}); } };
  const novoDownload = () => sinalizar();
  chrome.downloads.onCreated.addListener(novoDownload);
  chrome.tabs.onCreated.addListener(novaAba);
  const janelaDe = (t) => (r?.janelas || []).find((j) => t >= j.t0 && t <= j.t1) || (r?.janelas || []).find((j) => t >= j.t0 - 300 && t <= j.t1 + 300);
  async function lerAbasNovas() {
    // 2) abas que o site abriu (visualizador em outra aba)
    // lê o arquivo na PRÓPRIA aba que o site abriu (ela já tem a sessão e o endereço certo, inclusive blob:) e depois fecha
    if (abasNovas.length) diagnostico.push(`o site abriu ${abasNovas.length} aba(s)`);
    for (const a of abasNovas) {
      const t = await chrome.tabs.get(a.id).catch(() => null);
      if (!t) { diagnostico.push('uma aba fechou sozinha'); continue; }
      const url = t.url || t.pendingUrl || '';
      const arqs = await colherNaAba(a.id, 15000, tabId).catch(() => []);
      diagnostico.push(...(diagnosticoAbas[a.id] || [])); delete diagnosticoAbas[a.id];
      if (!arqs.length) diagnostico.push('nada na aba ' + url.slice(0, 100));
      if (!podeFechar(t, tabId)) diagnostico.push('não fechei a aba ' + url.slice(0, 80) + ' (parece página do curso)');
      else chrome.tabs.remove(a.id).catch(() => {});
      chrome.tabs.update(tabId, { active: true }).catch(() => {});
      const j = janelaDe(a.t);
      for (const x of arqs) {
        if (x.disco) { capturas.push({ disco: x.disco, downloadId: x.downloadId, tipoMime: x.tipo, url: x.viaUrl || url, tipo: j?.tipo || 'Outros', janela: j?.k ?? -1 }); continue; }
        const dataUrl = await dataUrlDe(x.blob);
        capturas.push({ dataUrl, tipoMime: x.tipo, url: x.viaUrl || x.final || url, tipo: j?.tipo || 'Outros', janela: j?.k ?? -1 });
      }
    }
  }
  let r;
  const capturas = [], diagnostico = [];
  try {
    try {
      r = await noSite(tabId, 'lerMateriais', { clicar: true });
      await dormir(800); // a aba do último material pode abrir um pouco depois do clique
      // garantia: abas abertas pela aula que o evento não pegou
      for (const t of await chrome.tabs.query({})) if (daAula(t) && !abasNovas.some((a) => a.id === t.id)) abasNovas.push({ id: t.id, t: Date.now() });
    } finally { chrome.tabs.onCreated.removeListener(novaAba); chrome.downloads.onCreated.removeListener(novoDownload); }
    await lerAbasNovas();
    // downloads de verdade que o site (ou o botão "baixar" da outra aba) fez durante a leitura
    await dormir(800);
    const meus = downloadsColetados.splice(nDownloads);
    for (const d of meus) {
      try {
        const x = await d.pronto;
        const j = janelaDe(d.t);
        if (x.disco) capturas.push({ disco: x.disco, downloadId: x.downloadId, tipoMime: x.tipo, url: d.url, nomeArq: nomeUtil(x.nomeOriginal), tipo: j?.tipo || tipoPorNome(x.nomeOriginal || d.url), janela: j?.k ?? -1 });
        else capturas.push({ dataUrl: await dataUrlDe(x.blob), tipoMime: x.tipo, url: d.url, tipo: j?.tipo || tipoPorNome(d.url), janela: j?.k ?? -1 });
      } catch (e) { diagnostico.push('download: ' + e.message); }
    }
  } finally {
    if (antes && antes.expira > Date.now()) await chrome.storage.session.set({ interceptar: antes });
    else { await chrome.storage.session.remove('interceptar'); await forcarDownloadPdf(false); }
  }
  // 1) bytes guardados pelo espião em cada clique
  const pegos = await colherArquivos(tabId, (r.janelas?.[0]?.t0 || Date.now()) - 300);
  for (const x of pegos) {
    const j = janelaDe(x.t);
    capturas.push({ dataUrl: x.dataUrl, tipoMime: x.tipo, url: x.url, nomeArq: x.nome, tipo: j?.tipo || tipoPorNome(x.nome || x.url), janela: j?.k ?? -1 });
  }
  // um arquivo capturado por bytes substitui o link/aviso de falha do mesmo clique
  const janelasComBytes = new Set(capturas.map((c) => c.janela));
  const itens = r.itens.filter((it) => it.janela == null || !janelasComBytes.has(it.janela));
  const porJanela = {};
  for (const c of capturas) {
    const n = (porJanela[c.janela] = (porJanela[c.janela] || 0) + 1);
    itens.push({ url: c.url || '', bytes: c.dataUrl, disco: c.disco, downloadId: c.downloadId, tipoMime: c.tipoMime, tipo: c.tipo, nome: c.nomeArq || `${c.tipo} - ${r.titulo}${n > 1 ? ` (${n})` : ''}` });
  }
  r.itens = itens;
  r.diagnostico = diagnostico;
  // liga a aula ao cronograma (pelo endereço ou pelo título) e corrige a matéria
  const aula = await vincularAula(r).catch(() => ({}));
  return { ...r, aula };
}

async function baixarAulas(tabId, quantas, meta = {}) {
  const resumo = [];
  for (let i = 0; i < quantas; i++) {
    const r = await lerAulaAtual(tabId);
    const itens = r.itens.filter((x) => x.url || x.bytes || x.disco);
    const res = await baixarTodos(tabId, itens, { materia: meta.materia || r.materia || r.aula?.materia || '', aula_url: r.aula_url, titulo: r.titulo, aula_id: r.aula?.id });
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

// resposta de erro do site no lugar do arquivo ({"message":"aula_paga","statusCode":403}, página de login…)
function erroRecusa(msg) { const e = new Error(`o site recusou entregar o arquivo (${msg})`); e.recusa = true; return e; }
const ehRecusa = (e) => !!e?.recusa;
// confere os primeiros bytes: JSON/HTML não é arquivo; JSON pode trazer o link de verdade (assinado)
async function conferirBlob(blob, tipo) {
  const t = (await blob.slice(0, 2048).text().catch(() => '')).replace(/^\ufeff/, '').trim();
  if (/^%PDF|^PK/.test(t)) return {};
  if (/^[[{]/.test(t) || /json/i.test(tipo || '')) {
    let j = null; try { j = JSON.parse(await blob.text()); } catch {}
    const urls = j ? JSON.stringify(j).replace(/\\\//g, '/').match(/https?:\/\/[^"\s\\]+/g) || [] : [];
    const link = urls.find((u) => /\.(pdf|pptx?|docx?)(\?|#|$)|X-Amz-|Signature=|[?&]token=|Expires=/i.test(u));
    if (link) return { link };
    throw erroRecusa((j && (j.message || j.error || j.mensagem || j.erro)) || 'resposta sem arquivo');
  }
  if (/^<(!doctype|html|head)/i.test(t) || /text\/html/i.test(tipo || '')) throw new Error('o link abre uma página, não um arquivo'); // visualizador: tenta pela aba
  return {};
}

// pede o arquivo DE DENTRO da página, com o mesmo login (token) que o site usa nas chamadas da API
async function baixarComoSite(tabId, url) {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN', args: [url],
    func: async (url) => {
      const origem = new URL(url, location.href).origin;
      const a = window.__estudosAuth || {};
      let tok = a[origem] || Object.values(a).pop() || '';
      if (!tok) {
        // sem chamada recente da API: procura o token salvo pelo site (localStorage/sessionStorage)
        for (const st of [localStorage, sessionStorage]) {
          for (let i = 0; i < st.length && !tok; i++) {
            const k = st.key(i);
            if (!/token|auth|jwt|sess/i.test(k)) continue;
            const v = st.getItem(k) || '';
            const m = v.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/);
            if (m) tok = 'Bearer ' + m[0];
          }
        }
      }
      const r = await fetch(url, { credentials: 'include', headers: tok ? { Authorization: tok } : {} });
      const b = await r.blob();
      const dataUrl = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(''); fr.readAsDataURL(b); });
      return { status: r.status, dataUrl, tipo: r.headers.get('content-type') || '', disp: r.headers.get('content-disposition') || '', final: r.url, comToken: !!tok };
    },
  });
  const d = res?.result;
  if (!d?.dataUrl) throw new Error('a página não conseguiu ler o arquivo');
  return { ...d, blob: await blobDeDataUrl(d.dataUrl) };
}

async function baixar(tabId, url, profundidade = 0) {
  const erros = [];
  const pronto = async (blob, tipo, disp, final) => {
    const c = await conferirBlob(blob, tipo);
    if (c.link && profundidade < 2) return baixar(tabId, c.link, profundidade + 1); // a API respondeu com o link do arquivo
    if (c.link) throw erroRecusa('link sem arquivo');
    return { blob, tipo, disp, final };
  };
  // 1º: pelo fundo da extensão (pega arquivos de CDN/S3 de outros domínios)
  try {
    const r = await fetch(url, { credentials: 'include' });
    const tipo = r.headers.get('content-type') || '';
    if (!r.ok && !/json/i.test(tipo)) throw new Error('HTTP ' + r.status);
    if (/text\/html/i.test(tipo)) throw new Error('html');
    return await pronto(await r.blob(), tipo, r.headers.get('content-disposition') || '', r.url);
  } catch (e) {
    erros.push(e);
    if (!tabId) throw e;
  }
  // 2º: pela própria página, com o login (token) que o site usa — é assim que o site pede o PDF
  try {
    const d = await baixarComoSite(tabId, url);
    if (d.status >= 400 && !/json/i.test(d.tipo)) throw new Error('HTTP ' + d.status);
    return await pronto(d.blob, d.tipo, d.disp, d.final);
  } catch (e) { erros.push(e); }
  // 3º: pela página, só com os cookies
  try {
    const d = await noSite(tabId, 'baixarAqui', url);
    if (!d || /text\/html/i.test(d.tipo)) throw new Error('o link abre uma página, não um arquivo');
    return await pronto(await (await fetch(d.dataUrl)).blob(), d.tipo, d.disp, d.final);
  } catch (e) { erros.push(e); }
  throw erros.find(ehRecusa) || erros[erros.length - 1];
}

async function enviarArquivo({ blob, tipo, disp, final, disco, downloadId }, item, meta) {
  if (!meta.aula_id && !meta.aula_url) { const ult = await aulaRecente(); if (ult) meta = { ...meta, aula_id: ult.aula_id, titulo: meta.titulo || ult.titulo, materia: meta.materia || ult.materia }; }
  const nome = nomeDoArquivo(disp, final || item.url, item.nome, tipo);
  if (disco) {
    // o navegador já baixou: o programa pega da pasta temporária
    const r = await api('arquivos/disco', { json: { caminho: disco, nome, tipo: item.tipo || tipoPorNome(nome), materia: meta.materia || '', aula_url: meta.aula_url || '', aula_titulo: meta.titulo || '', aula_id: meta.aula_id ? String(meta.aula_id) : '', origem_url: item.url || '' } });
    if (downloadId) { await chrome.downloads.removeFile(downloadId).catch(() => {}); chrome.downloads.erase({ id: downloadId }).catch(() => {}); }
    return r;
  }
  const fd = new FormData();
  fd.append('arquivo', blob, nome);
  fd.append('nome', nome);
  fd.append('tipo', item.tipo || tipoPorNome(nome));
  fd.append('materia', meta.materia || '');
  fd.append('aula_url', meta.aula_url || '');
  fd.append('aula_titulo', meta.titulo || '');
  if (meta.aula_id) fd.append('aula_id', String(meta.aula_id));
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
      let arq;
      if (item.disco) arq = { disco: item.disco, downloadId: item.downloadId, tipo: item.tipoMime || '', disp: '', final: item.url };
      else if (item.bytes) arq = { blob: await blobDeDataUrl(item.bytes), tipo: item.tipoMime || '', disp: '', final: item.url };
      else {
        try { arq = await baixar(tabId, item.url); }
        catch (e) {
          if (ehRecusa(e)) throw new Error(e.message + ' — abra o material no site; com a opção "Mandar para o pendrive" ligada ele vai direto, ou use "💾 Salvar o que está aberto" na aba do PDF');
          // o link abre uma página (visualizador): abre escondido e pega o arquivo de lá
          const [x] = await colherDeAba(item.url, 9000, tabId).catch(() => []);
          if (!x) throw e;
          arq = x;
        }
      }
      const r = await enviarArquivo(arq, item, meta);
      resultado.push({ nome: item.nome, ok: true, duplicado: r.duplicado, caminho: r.caminho });
    } catch (e) {
      resultado.push({ nome: item.nome, ok: false, erro: e.message });
    }
  }
  return resultado;
}

// ---------- modo "interceptar downloads": clique normal no botão de download do site vai para o pendrive ----------
// O navegador baixa normalmente (com a sua sessão), mas para Downloads/EstudosPendrive-temp; quando termina,
// o programa do pendrive pega o arquivo de lá. Funciona até com o botão do visualizador de PDF e com links blob:.
const downloadsColetados = []; // durante "ler a aula": { pronto: Promise<arquivo>, t }
chrome.downloads.onDeterminingFilename.addListener((item, sugerir) => {
  if (downloadNosso(item)) { sugerir(); return; }
  chrome.storage.session.get('interceptar').then(({ interceptar }) => {
    if (interceptar && Date.now() < interceptar.expira) sugerir({ filename: `${PASTA_TEMP}/${Date.now()}-${nomeTemp((item.filename || 'material.pdf').split(/[\\/]/).pop())}`, conflictAction: 'uniquify' });
    else sugerir();
  }).catch(() => sugerir());
  return true;
});
chrome.downloads.onCreated.addListener(async (item) => {
  const { interceptar } = await chrome.storage.session.get('interceptar');
  if (!interceptar || Date.now() > interceptar.expira) return;
  if (downloadNosso(item)) return;
  const url = item.finalUrl || item.url;
  const pronto = esperarDownload(item.id).catch(async (e) => {
    // não deu pelo navegador: tenta ler o link direto
    if (!/^https?:/.test(url)) throw e;
    return baixar(interceptar.tabId, url);
  });
  if (interceptar.coletar) { downloadsColetados.push({ pronto, t: Date.now(), url }); return; } // "ler a aula" junta tudo e mostra na lista
  try {
    const arq = await pronto;
    const nome = nomeDoArquivo(arq.disp, url, arq.nomeOriginal || item.filename?.split(/[\\/]/).pop(), arq.tipo);
    const r = await enviarArquivo(arq, { url, nome, tipo: tipoPorNome(nome) }, interceptar);
    if (!interceptar.silencioso) avisar('Salvo no pendrive', `${nome} → ${interceptar.materia || 'matéria da aula'}${r.duplicado ? ' (já existia)' : ''}`);
  } catch (e) {
    avisar('Não consegui salvar', `${url.slice(0, 80)}: ${e.message}`);
  }
});

function avisar(titulo, msg) {
  chrome.notifications.create({ type: 'basic', iconUrl: 'icones/128.png', title: titulo, message: msg });
}


// ---------- flashcards da plataforma → flashcards do sistema (com repetição espaçada) ----------
let importacao = null; // { tabId, feitos, novos, total, cancelar }

function cartaDoCard(c) {
  const frente = [c.topico ? `[${c.topico}]` : '', c.pergunta, c.opcoes?.length > 1 ? c.opcoes.map((o) => `( ) ${o}`).join('\n') : ''].filter(Boolean).join('\n\n').trim();
  const verso = [c.certas?.length ? '✔ ' + c.certas.join(' / ') : '', c.resposta].filter(Boolean).join('\n\n').trim();
  return { materia: c.materia || 'Flashcards Prodez', frente, verso };
}

// procura listas de cartões em respostas JSON da plataforma (bem mais rápido que passar um por um)
function cartasDoJSON(raiz) {
  const K_F = /^(pergunta|question|frente|front|enunciado|questao|quest[aã]o|texto_pergunta|prompt|title|titulo)$/i;
  const K_V = /^(resposta|answer|verso|back|resposta_correta|correct_answer|explicacao|explanation|comentario|justificativa)$/i;
  const K_M = /^(assunto|topico|t[oó]pico|materia|mat[eé]ria|disciplina|tema|categoria|subject|topic|deck|baralho)$/i;
  const K_ALT = /^(alternativas|opcoes|op[cç][oõ]es|options|answers|choices|respostas|itens)$/i;
  const K_OK = /^(correta|correct|is_correct|isCorrect|certa|gabarito|verdadeira|right)$/i;
  const textoDe = (v) => typeof v === 'string' ? v.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    : v && typeof v === 'object' ? textoDe(v.nome ?? v.name ?? v.titulo ?? v.title ?? v.texto ?? v.text ?? '') : '';
  const out = [];
  const visitar = (o, materiaPai) => {
    if (Array.isArray(o)) { o.forEach((x) => visitar(x, materiaPai)); return; }
    if (!o || typeof o !== 'object') return;
    const ks = Object.keys(o);
    const km = ks.find((k) => K_M.test(k));
    const materia = km ? textoDe(o[km]) || materiaPai : materiaPai;
    const kf = ks.find((k) => K_F.test(k) && typeof o[k] === 'string');
    if (kf) {
      let verso = textoDe(o[ks.find((k) => K_V.test(k) && typeof o[k] === 'string')] || '');
      const ka = ks.find((k) => K_ALT.test(k) && Array.isArray(o[k]));
      const alts = ka ? o[ka].map((a) => typeof a === 'string' ? { t: a, ok: false } : { t: textoDe(a.texto ?? a.text ?? a.descricao ?? a.alternativa ?? a.conteudo ?? a.label ?? ''), ok: !!a[Object.keys(a).find((k) => K_OK.test(k))] }) : [];
      const certas = alts.filter((a) => a.ok).map((a) => a.t);
      if (certas.length) verso = '✔ ' + certas.join(' / ') + (verso ? '\n\n' + verso : '');
      const frente = textoDe(o[kf]) + (alts.length > 1 ? '\n\n' + alts.map((a) => `( ) ${a.t}`).join('\n') : '');
      if (frente.length > 3 && verso) out.push({ materia: materia || 'Flashcards Prodez', frente, verso });
    }
    for (const k of ks) if (o[k] && typeof o[k] === 'object') visitar(o[k], materia);
  };
  visitar(raiz, '');
  return out;
}

async function cartasDasRespostas(tabId) {
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: () => (window.__estudosJSON || []).map((x) => x.texto) }).catch(() => []);
  const cartas = [];
  for (const t of res.flatMap((r) => r.result || [])) { try { cartas.push(...cartasDoJSON(JSON.parse(t))); } catch {} }
  const vistos = new Set();
  return cartas.filter((c) => !vistos.has(c.frente) && vistos.add(c.frente));
}

function progressoImportacao() {
  if (!importacao) return;
  chrome.action.setBadgeText({ tabId: importacao.tabId, text: String(importacao.feitos) }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId: importacao.tabId, color: '#7048e8' }).catch(() => {});
}

async function importarFlashcards(tabId, maximo = 300) {
  if (importacao) return { emAndamento: true, ...importacao };
  importacao = { tabId, feitos: 0, novos: 0, repetidos: 0, total: 0, cancelar: false, viaJSON: 0 };
  await ligarAnalise(tabId, false).catch(() => {}); // a importação clica sozinha: não conta como estudo
  await instalarEspiao(tabId);
  const lote = [];
  const enviarLote = async () => {
    if (!lote.length) return;
    const r = await api('flashcards/importar', { json: { origem: 'prodez', cartas: lote.splice(0) } }).catch(() => ({}));
    importacao.novos += r.novos || 0; importacao.repetidos += r.repetidos || 0;
  };
  try {
    // 1) o que a plataforma já mandou em JSON (lista inteira, quando existe)
    const doJSON = await cartasDasRespostas(tabId);
    if (doJSON.length >= 5) { lote.push(...doJSON); importacao.viaJSON = doJSON.length; await enviarLote(); }
    // 2) passa card por card na janela aberta: lê, vira, guarda, próximo
    let primeiro = null, semMudar = 0;
    for (let i = 0; i < maximo; i++) {
      if (importacao.cancelar) break;
      const c = await noSite(tabId, 'lerFlashcard');
      if (!c) { if (i === 0 && !importacao.viaJSON) throw new Error('Abra a janela de Flashcards do site (botão "Flashcards") e tente de novo.'); break; }
      importacao.total = c.total || importacao.total;
      const chave = c.pergunta + '|' + c.pos;
      if (primeiro === null) primeiro = chave; else if (chave === primeiro) break; // deu a volta
      const carta = cartaDoCard(c);
      if (carta.frente && carta.verso) lote.push(carta);
      importacao.feitos++;
      progressoImportacao();
      if (lote.length >= 20) await enviarLote();
      if (c.total && c.pos >= c.total) break;
      const andou = await noSite(tabId, 'proximoFlashcard');
      if (!andou && ++semMudar >= 2) break;
    }
    await enviarLote();
    // cards que vieram em JSON durante a passagem
    const depois = await cartasDasRespostas(tabId);
    if (depois.length > importacao.feitos + 5 && depois.length > importacao.viaJSON) { lote.push(...depois); importacao.viaJSON = depois.length; await enviarLote(); }
    const r = { ...importacao };
    avisar('Flashcards importados', `${r.novos} novos (${r.repetidos} já existiam). Estão na aba Flashcards do sistema.`);
    return r;
  } finally {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
    importacao = null;
    chrome.storage.local.get('fcAnalise').then((o) => { if (o.fcAnalise) ligarAnalise(tabId, true).catch(() => {}); });
  }
}

// ---------- gravação da videoaula ----------
// 1º jeito (preferido): grava direto do <video> do player (gravador.js) → só o quadro da aula, sem site/mouse/janelas por cima.
// 2º jeito (vídeo protegido/de outro site): grava a aba (offscreen + tabCapture) recortando só o retângulo do player.
// Nos dois: começa no play, pausa junto, termina quando o vídeo acaba e marca a aula como concluída.
async function garantirOffscreen() {
  const existe = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existe.length) return;
  await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'], justification: 'Gravar a videoaula para assistir offline' });
}
async function estadoGravacao(parcial) {
  const { gravando } = await chrome.storage.session.get('gravando');
  if (parcial === undefined) return gravando || null;
  if (parcial === null) { await chrome.storage.session.remove('gravando'); return null; }
  const novo = { ...(gravando || {}), ...parcial };
  await chrome.storage.session.set({ gravando: novo });
  return novo;
}
function seloGravacao(texto, cor = '#d6455d') {
  chrome.action.setBadgeText({ text: texto }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: cor }).catch(() => {});
}

// qual quadro (frame) tem o vídeo da aula e se ele pode ser gravado direto
async function sondarVideo(tabId) {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['gravador.js'] }).catch(() => {});
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => window.__estGravador?.sondar() }).catch(() => []);
  const l = res.filter((x) => x.result?.tem).sort((a, b) => b.result.area - a.result.area);
  return l[0] ? { frameId: l[0].frameId, ...l[0].result } : null;
}
// retângulo do player na página (para recortar a gravação da aba)
async function retanguloPlayer(tabId) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: () => {
    const vis = (e) => { const b = e.getBoundingClientRect(); return b.width * b.height; };
    const el = [...document.querySelectorAll('video,iframe')].filter((e) => vis(e) > 40000).sort((a, b) => vis(b) - vis(a))[0];
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height, vw: innerWidth, vh: innerHeight };
  } }).catch(() => []);
  return r?.result || null;
}
// dados da aula aberta (e a aula do cronograma ligada a ela)
// títulos da página + o do card clicado no cronograma (nas últimas 3 h, no mesmo site)
async function comAulaClicada(titulos, url) {
  const l = [...(titulos || [])];
  const { aulaClicada: c } = await chrome.storage.local.get('aulaClicada');
  let host = '';
  try { host = new URL(url).host; } catch {}
  if (c?.titulo && Date.now() - c.t < 3 * 3600e3 && (!host || c.host === host)) {
    l.push(c.titulo);
    if (c.materia) l.push(c.materia + ' | ' + c.titulo);
  }
  return l;
}

// liga a página aberta à aula do cronograma e lembra dela (a aba do PDF não tem o título da aula)
async function vincularAula(r) {
  const a = await api('aula/vincular', { json: { url: r.aula_url, titulo: r.titulo, titulos: await comAulaClicada(r.titulos, r.aula_url), materia: r.materia, curso_url: r.curso_url } });
  if (a?.id) chrome.storage.session.set({ ultimaAula: { aula_id: a.id, titulo: a.titulo || r.titulo || '', materia: a.materia || r.materia || '', aula_url: r.aula_url || '', t: Date.now() } }).catch(() => {});
  return a;
}
async function aulaRecente() {
  const { ultimaAula } = await chrome.storage.session.get('ultimaAula').catch(() => ({}));
  return ultimaAula && Date.now() - ultimaAula.t < 4 * 3600e3 ? ultimaAula : null;
}

async function metaDaAula(tabId, base = {}, usarBase = true) {
  try {
    const r = await noSite(tabId, 'lerMateriais');
    const a = await vincularAula(r).catch(() => ({}));
    // o título salvo é o do cronograma (quando achou a aula), não o da aba do navegador
    return { materia: (usarBase && base.materia) || a.materia || r.materia || base.materia || '', titulo: a.titulo || r.titulo || base.titulo || '', aula_url: r.aula_url, aula_id: a.id || '', curso_url: r.curso_url || '' };
  } catch { return base; }
}

async function armarQuadro(tabId, sonda, qualidade) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [sonda.frameId] }, func: (q) => window.__estGravador.armar({ qualidade: q }), args: [qualidade] });
  if (!r?.result?.ok) throw new Error(r?.result?.erro || 'não consegui preparar a gravação');
  return r.result;
}

async function iniciarGravacao({ streamId, tabId, meta, qualidade, seguir = true, concluir = true }) {
  const { forcarAba = {} } = await chrome.storage.session.get('forcarAba');
  const s = await sondarVideo(tabId);
  if (s && s.origemOk && !s.drm && s.podeGravar && !forcarAba[tabId]) {
    await estadoGravacao({ tabId, modo: 'quadro', meta, qualidade, seguir, concluir, status: s.tocando ? 'gravando' : 'esperando', inicio: Date.now(), usouMeta: false });
    const r = await armarQuadro(tabId, s, qualidade);
    seloGravacao(r.gravando ? 'REC' : '▶?', r.gravando ? '#d6455d' : '#3b5bdb');
    return { ok: true, modo: 'quadro', esperando: !r.gravando };
  }
  // jeito 2: grava a aba, recortada no player
  const recorte = s ? await retanguloPlayer(tabId) : null;
  await garantirOffscreen();
  const armado = !!(s && !s.tocando);
  const metaReal = armado ? meta : await metaDaAula(tabId, meta);
  const r = await chrome.runtime.sendMessage({ alvo: 'offscreen', tipo: 'iniciar', streamId, servidor: await servidor(), meta: metaReal, qualidade, armado, recorte });
  if (!r?.ok) throw new Error(r?.erro || 'falha ao iniciar a gravação');
  await estadoGravacao({ tabId, modo: 'aba', meta, qualidade, seguir: false, concluir, status: armado ? 'esperando' : 'gravando', inicio: Date.now(), usouMeta: !armado, frameId: s?.frameId ?? 0 });
  if (s) await vigiarVideoAba(tabId, s.frameId);
  seloGravacao(armado ? '▶?' : 'REC', armado ? '#3b5bdb' : '#d6455d');
  return { ok: true, modo: 'aba', recortado: !!recorte, esperando: armado };
}

// modo aba: a página avisa play/pausa/fim
async function vigiarVideoAba(tabId, frameId) {
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: () => {
    if (window.__estVigia) return;
    const v = window.__estGravador?.videoPrincipal();
    if (!v) return;
    window.__estVigia = true;
    const m = (acao) => chrome.runtime.sendMessage({ tipo: 'videoEvento', acao, assistido: v.duration > 0 ? v.currentTime / v.duration : 0 }).catch(() => {});
    v.addEventListener('playing', () => m('play'));
    v.addEventListener('pause', () => { if (!v.ended) m('pausa'); });
    v.addEventListener('ended', () => m('fim'));
    const t = setInterval(() => { if (!document.contains(v)) { clearInterval(t); m('fim'); } else m('pulso'); }, 15000);
  } }).catch(() => {});
}

async function pararGravacao() {
  const g = await estadoGravacao();
  if (!g) return { ok: true };
  await estadoGravacao({ seguir: false, parando: true });
  if (g.modo === 'quadro') {
    await chrome.scripting.executeScript({ target: { tabId: g.tabId, allFrames: true }, func: () => window.__estGravador?.parar() }).catch(() => {});
    await dormir(2500); // espera o último pedaço chegar
    await estadoGravacao(null);
    seloGravacao('');
    return { ok: true };
  }
  const r = await chrome.runtime.sendMessage({ alvo: 'offscreen', tipo: 'parar' }).catch(() => null);
  await estadoGravacao(null);
  seloGravacao('');
  return r || { ok: true };
}

async function aulaConcluida(aulaId, minutos) {
  if (!aulaId) return false;
  const r = await api(`aulas/${aulaId}/estudada`, { json: { estudada: true } }).catch(() => ({}));
  if (r?.dia_completo) {
    chrome.notifications.create('diafim-' + Date.now(), {
      type: 'basic', iconUrl: 'icones/128.png', requireInteraction: true,
      title: '🎉 Aulas de hoje concluídas!',
      message: 'Quer a revisão do dia? A IA junta o que o professor falou nos vídeos, os PDFs e as suas anotações.',
      buttons: [{ title: '✨ Gerar o resumo do dia' }],
    });
  }
  return true;
}
async function abrirResumoDia(id) {
  if (!id.startsWith('diafim-')) return;
  chrome.notifications.clear(id);
  chrome.tabs.create({ url: (await servidor()) + '/#/resumos/dia/' + new Date().toLocaleDateString('sv') });
}
chrome.notifications.onClicked.addListener(abrirResumoDia);
chrome.notifications.onButtonClicked.addListener(abrirResumoDia);

// mensagens do gravador do quadro (gravador.js): uma fila por quadro, na ordem em que chegam
const arqGrav = {};
chrome.runtime.onConnect.addListener((porta) => {
  if (porta.name !== 'gravador') return;
  const tabId = porta.sender?.tab?.id, chave = `${tabId}:${porta.sender?.frameId ?? 0}`;
  let fila = Promise.resolve();
  porta.onMessage.addListener((m) => { fila = fila.then(() => tratarGravador(chave, tabId, m)).catch((e) => avisar('Gravação', e.message)); });
});
async function tratarGravador(chave, tabId, m) {
  const g = await estadoGravacao();
  const k = 'arq:' + chave;
  let a = arqGrav[chave] || (await chrome.storage.session.get(k))[k];
  const guardar = () => { arqGrav[chave] = a; return chrome.storage.session.set({ [k]: a }); };
  if (m.t === 'inicio') {
    const meta = await metaDaAula(tabId, g?.meta || {}, !g?.usouMeta);
    const r = await api('videos/iniciar', { json: { ...meta, ext: '.webm' } });
    a = { id: r.id, primeiro: true, offset: -1, bytes: 0, aula_id: r.aula_id || meta.aula_id || '', titulo: r.titulo || meta.titulo };
    await guardar();
    await estadoGravacao({ status: 'gravando', usouMeta: true, titulo: a.titulo, aula_id: a.aula_id || '' });
    seloGravacao('REC');
  } else if (m.t === 'parte' && a) {
    let bytes = Uint8Array.from(atob(m.dados), (c) => c.charCodeAt(0));
    if (a.primeiro) { a.primeiro = false; const p = inserirDuracao(bytes); if (p) { bytes = p.bytes; a.offset = p.offset; } }
    for (let t = 0; t < 3; t++) {
      try { const r = await fetch(`${await servidor()}/api/videos/${a.id}/parte`, { method: 'POST', body: bytes }); if (r.ok) break; } catch {}
      await dormir(1000);
    }
    a.bytes += bytes.length;
    await guardar();
  } else if (m.t === 'pausa') {
    await estadoGravacao({ status: 'pausado' }); seloGravacao('❚❚', '#e8a33d');
  } else if (m.t === 'retoma') {
    await estadoGravacao({ status: 'gravando' }); seloGravacao('REC');
  } else if (m.t === 'falhou') {
    // o vídeo não deixou gravar direto: na próxima vez grava a aba recortada
    const { forcarAba = {} } = await chrome.storage.session.get('forcarAba');
    forcarAba[tabId] = true;
    await chrome.storage.session.set({ forcarAba });
    await estadoGravacao(null); seloGravacao('');
    avisar('Não deu para gravar direto do vídeo', 'Clique em Gravar de novo: vou gravar a aba recortando só o player.');
  } else if (m.t === 'fim') {
    delete arqGrav[chave]; await chrome.storage.session.remove(k);
    if (a) {
      await api(`videos/${a.id}/fim`, { json: { duracao_ms: m.ms, offset: a.offset } }).catch(() => {});
      const min = Math.round(m.ms / 60000);
      const concluiu = m.acabou && g?.concluir !== false && (await aulaConcluida(a.aula_id, min));
      avisar('Aula gravada no pendrive', `${a.titulo || 'Aula'} · ${min} min · ${(a.bytes / 1e6).toFixed(0)} MB${concluiu ? ' · ✔ marcada como concluída' : ''}`);
    }
    const agora = await estadoGravacao();
    if (agora?.seguir && !agora.parando) {
      // continua de olho: a próxima aula começa a gravar sozinha quando você der play
      await estadoGravacao({ status: 'esperando', usouMeta: true });
      seloGravacao('▶?', '#3b5bdb');
      setTimeout(() => rearmar(tabId).catch(() => {}), 2500);
    } else if (agora && !agora.parando) { await estadoGravacao(null); seloGravacao(''); }
  }
}
async function rearmar(tabId) {
  const g = await estadoGravacao();
  if (!g || g.tabId !== tabId || g.modo !== 'quadro' || g.status !== 'esperando') return;
  const s = await sondarVideo(tabId);
  if (s && s.origemOk && !s.drm) await armarQuadro(tabId, s, g.qualidade).catch(() => {});
}
// trocou de aula na mesma aba: prepara a gravação da próxima
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url && info.status !== 'complete') return;
  const g = await estadoGravacao();
  if (!g || g.tabId !== tabId || !g.seguir) return;
  setTimeout(() => rearmar(tabId).catch(() => {}), 3000);
});

// fechou a aba que estava sendo gravada: finaliza
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const g = await estadoGravacao();
  if (g?.tabId === tabId) pararGravacao();
});

// ---------- captura automática do painel nos sites ativados ----------
// modo análise dos flashcards: liga sozinho em toda página do Prodez enquanto estiver ativado
async function ligarAnalise(tabId, ligar) {
  return noSite(tabId, 'observarFlashcards', ligar);
}
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || !tab.url?.startsWith('http') || capturaAtual) return;
  const { fcAnalise } = await chrome.storage.local.get('fcAnalise');
  if (!fcAnalise) return;
  const { hostAnalise = '' } = await chrome.storage.local.get('hostAnalise');
  const host = new URL(tab.url).hostname;
  if (!/(^|\.)prodezconcursos\.com\.br$/.test(host) && host !== hostAnalise) return;
  setTimeout(() => ligarAnalise(tabId, true).catch(() => {}), 1500);
});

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
  if (msg.tipo === 'gravacaoTerminou') { // modo aba: a captura da aba acabou (parou ou fechou a aba)
    estadoGravacao(null); seloGravacao('');
    return false;
  }
  if (msg.tipo === 'arquivoGravado') { // modo aba: um vídeo terminou de ser salvo
    (async () => {
      const g = await estadoGravacao();
      const concluiu = msg.acabou && g?.concluir !== false && (await aulaConcluida(msg.aula_id, msg.minutos));
      avisar('Aula gravada no pendrive', `${msg.info || ''}${concluiu ? ' · ✔ marcada como concluída' : ''}`);
      if (g && !g.parando) { await estadoGravacao({ status: 'esperando' }); seloGravacao('▶?', '#3b5bdb'); }
    })();
    return false;
  }
  if (msg.tipo === 'videoEvento') { // modo aba: play/pausa/fim vindos da página
    (async () => {
      const g = await estadoGravacao();
      if (!g || g.modo !== 'aba' || remetente.tab?.id !== g.tabId || msg.acao === 'pulso') return;
      const meta = msg.acao === 'play' && g.status === 'esperando' ? await metaDaAula(g.tabId, g.meta, !g.usouMeta) : undefined;
      if (msg.acao === 'play') { const rec = await retanguloPlayer(g.tabId); if (rec) await chrome.runtime.sendMessage({ alvo: 'offscreen', tipo: 'recorte', recorte: rec }).catch(() => {}); }
      await chrome.runtime.sendMessage({ alvo: 'offscreen', tipo: 'controle', acao: msg.acao, meta }).catch(() => {});
      const status = { play: 'gravando', pausa: 'pausado', fim: 'esperando' }[msg.acao];
      await estadoGravacao({ status, usouMeta: g.usouMeta || msg.acao === 'play' });
      seloGravacao(...({ gravando: ['REC'], pausado: ['❚❚', '#e8a33d'], esperando: ['▶?', '#3b5bdb'] }[status]));
    })();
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
        if (msg.todas || msg.visitar || msg.rever) {
          // demorado: roda solto, a janelinha só acompanha
          rodarCaptura(msg.tabId, { todas: !!msg.todas || !!msg.rever, nomeCurso: msg.nomeCurso, visitar: !!msg.visitar, baixar: msg.baixar !== false, refazer: !!msg.refazer, rever: !!msg.rever });
          await dormir(300);
          return { emAndamento: true, feitos: 0, total: 0, modulo: '' };
        }
        const r = await noSite(msg.tabId, 'lerCronograma');
        if (msg.nomeCurso) r.curso.nome = msg.nomeCurso;
        if (!r.aulas.length) return { ...r, enviado: null };
        const enviado = await api('cronograma', { json: r });
        return { ...r, enviado };
      }
      case 'continuarCaptura': return continuarCaptura(msg.tabId);
      case 'faltando': {
        const t = await chrome.tabs.get(msg.tabId).catch(() => null);
        return api('aulas/faltando?curso_url=' + encodeURIComponent(t?.url || ''));
      }
      case 'descartarCaptura': await chrome.storage.local.remove('captura'); return { ok: true };
      case 'resultadoVisto': await salvarCaptura({ visto: true }); return { ok: true };
      case 'statusCaptura': {
        const { captura = null } = await chrome.storage.local.get('captura');
        return capturaAtual ? { emAndamento: true, feitos: capturaAtual.feitos, total: capturaAtual.total, modulo: capturaAtual.modulo, aulasVisitadas: capturaAtual.aulasVisitadas || 0, captura } : { emAndamento: false, captura };
      }
      case 'pararCaptura': return pararCaptura();
      case 'materiais': {
        const r = msg.clicar ? await lerAulaAtual(msg.tabId) : await noSite(msg.tabId, 'lerMateriais');
        if (!msg.clicar) r.aula = await vincularAula(r).catch(() => ({}));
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
        if (msg.ligar) {
          const expira = Date.now() + 30 * 60e3;
          await chrome.storage.session.set({ interceptar: { ...msg.meta, tabId: msg.tabId, expira } });
          await forcarDownloadPdf(true, msg.tabId); // o PDF que abrir em outra aba já vai para o pendrive
          chrome.alarms.create('fim-interceptar', { when: expira + 1000 });
        } else { await chrome.storage.session.remove('interceptar'); await forcarDownloadPdf(false); }
        return { ok: true };
      }
      case 'ensinar': return noSite(msg.tabId, 'ensinar', msg.campo, msg.card);
      case 'esquecer': {
        const { aprendido = {} } = await chrome.storage.local.get('aprendido');
        delete aprendido[msg.host];
        await chrome.storage.local.set({ aprendido });
        return { ok: true };
      }
      case 'flashcards': return importarFlashcards(msg.tabId, Math.max(1, Math.min(5000, msg.maximo || 300)));
      case 'fcObservado': {
        const r = await api('flashcards/observado', { json: msg.dados });
        if (remetente.tab?.id) chrome.action.setBadgeText({ tabId: remetente.tab.id, text: msg.dados.acertou === false ? '✘' : '✔' }).catch(() => {});
        return r;
      }
      case 'analiseFlashcards': {
        await chrome.storage.local.set({ fcAnalise: !!msg.ligar });
        const t = msg.tabId && (await chrome.tabs.get(msg.tabId).catch(() => null));
        if (t?.url?.startsWith('http')) await chrome.storage.local.set({ hostAnalise: new URL(t.url).hostname });
        if (msg.tabId) await ligarAnalise(msg.tabId, !!msg.ligar).catch(() => {});
        return { ok: true };
      }
      case 'statusAnalise': return api('flashcards/estudo?dias=30').catch(() => null);
      case 'statusFlashcards': return importacao ? { emAndamento: true, ...importacao } : { emAndamento: false };
      case 'pararFlashcards': if (importacao) importacao.cancelar = true; return { ok: true };
      case 'capturarAberto': {
        // o que estiver aberto agora (visualizador de PDF) vai para o pendrive
        await instalarEspiao(msg.tabId);
        const pegos = await colherArquivos(msg.tabId, 0);
        const urls = await noSite(msg.tabId, 'lerMateriais').then((r) => r.itens.filter((x) => x.url)).catch(() => []);
        const itens = [...pegos.map((x, n) => ({ url: x.url, bytes: x.dataUrl, tipoMime: x.tipo, tipo: msg.tipoMaterial || tipoPorNome(x.nome || x.url), nome: x.nome || `${msg.tipoMaterial || 'Material'} - ${msg.meta?.titulo || 'aula'}${n ? ` (${n + 1})` : ''}` })), ...urls];
        if (!itens.length) {
          // a aba ativa é o próprio PDF (o site abriu em outra aba): baixa como o botão de download do visualizador
          const t = await chrome.tabs.get(msg.tabId).catch(() => null);
          const tipoDoc = await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, func: () => document.contentType }).then((x) => x?.[0]?.result || '').catch(() => '');
          if (t && /^(https?|blob):/.test(t.url || '') && (/pdf|octet-stream/i.test(tipoDoc) || /\.pdf(\?|#|$)/i.test(t.url))) {
            const ult = await aulaRecente();
            const meta = { ...msg.meta };
            if (!meta.aula_id && ult) Object.assign(meta, { aula_id: ult.aula_id, titulo: ult.titulo, aula_url: ult.aula_url, materia: meta.materia || ult.materia });
            const nome = `${msg.tipoMaterial || 'Material'} - ${meta.titulo || 'aula'}`;
            try {
              let arq;
              try { arq = await baixar(msg.tabId, t.url); } catch (e) { if (/^blob:/.test(t.url) && !ehRecusa(e)) throw e; arq = await baixarPeloNavegador(t.url, nome); }
              const r = await enviarArquivo(arq, { url: t.url, nome, tipo: msg.tipoMaterial || 'Outros' }, meta);
              return [{ nome: nome + (ult && meta.aula_id === ult.aula_id ? ` → aula "${ult.titulo}"` : ''), ok: true, duplicado: r.duplicado }];
            } catch (e) { return [{ nome, ok: false, erro: ehRecusa(e) ? 'o site não entrega este PDF de novo (o link só vale uma vez). Feche esta aba, ligue "Mandar para o pendrive tudo que eu baixar ou abrir em PDF nesta aula" na aba Aula e clique no material no site outra vez: ele vai direto para o pendrive.' : e.message }]; }
          }
        }
        if (!itens.length) throw new Error('Nada aberto para capturar. Abra o material (Apresentação/Exercícios/Mapa) e clique de novo. Se o site já tinha carregado antes, feche e abra o material outra vez.');
        return baixarTodos(msg.tabId, itens, msg.meta);
      }
      case 'hoje': return api('hoje');
      case 'api': return api(msg.caminho, msg.json !== undefined ? { json: msg.json } : {});
      case 'abrirIA': return abrirJanelaIA(msg.pergunta);
      case 'focoIniciar': return focoIniciar(msg);
      case 'focoStatus': return focoStatus();
      case 'focoPausar': return focoPausar();
      case 'focoPular': return focoFimFase(true);
      case 'focoProxima': return focoProxima();
      case 'focoParar': return focoParar();
      case 'atualizarBadge': return atualizarBadge();
      case 'nota': return api('notas', { json: msg.nota });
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
  verificarLembreteEstudo().catch(() => {});
  atualizarBadge().catch(() => {});
  const { ajustes = {} } = await chrome.storage.local.get('ajustes');
  if (ajustes.avisoRevisao === false) return;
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


// ======================================================================
// v1.6 — Modo foco (Pomodoro), bloqueio de distrações, menu do botão direito, atalhos e avisos
// ======================================================================
const hojeLocal = () => new Date().toLocaleDateString('sv');
const dataHoraLocal = (ms) => { const d = new Date(ms); return d.toLocaleDateString('sv') + ' ' + d.toTimeString().slice(0, 8); };
async function focoCfg() { return (await chrome.storage.local.get('foco-cfg'))['foco-cfg'] || {}; }
async function focoLer() { return (await chrome.storage.local.get('foco')).foco || null; }
async function focoGravar(f) { if (f) await chrome.storage.local.set({ foco: f }); else await chrome.storage.local.remove('foco'); await badgeFoco(); }

async function focoStatus() {
  const f = await focoLer();
  const { focoDia = {} } = await chrome.storage.local.get('focoDia');
  const d = focoDia.data === hojeLocal() ? focoDia : { ciclos: 0, minutos: 0 };
  return { ...(f || {}), ciclosHoje: d.ciclos, minutosHoje: d.minutos };
}

async function focoIniciar({ focoMin = 25, pausaMin = 5, materia = '' }) {
  const f = { fase: 'foco', focoMin, pausaMin, materia, duracaoMin: focoMin, inicio: Date.now(), fim: Date.now() + focoMin * 60e3, pausadoRest: null, aguardando: false };
  await focoGravar(f);
  chrome.alarms.create('foco-fim', { when: f.fim });
  chrome.alarms.create('foco-tique', { periodInMinutes: 1 });
  return focoStatus();
}

async function focoPausar() {
  const f = await focoLer();
  if (!f || f.aguardando) return focoStatus();
  if (f.pausadoRest == null) { f.pausadoRest = Math.max(0, f.fim - Date.now()); chrome.alarms.clear('foco-fim'); }
  else { f.fim = Date.now() + f.pausadoRest; f.pausadoRest = null; chrome.alarms.create('foco-fim', { when: f.fim }); }
  await focoGravar(f);
  return focoStatus();
}

// registra no sistema o tempo de foco (entra no estudo do dia)
async function registrarFoco(f, minutos) {
  if (minutos < 1) return;
  const { focoDia = {} } = await chrome.storage.local.get('focoDia');
  const d = focoDia.data === hojeLocal() ? focoDia : { data: hojeLocal(), ciclos: 0, minutos: 0 };
  d.minutos += minutos;
  if (minutos >= f.focoMin - 1) d.ciclos++;
  await chrome.storage.local.set({ focoDia: d });
  await api('sessoes', { json: { materia: f.materia || 'Geral', minutos, inicio: dataHoraLocal(f.inicio), tipo: 'foco' } }).catch(() => {});
}

async function focoFimFase(pulou = false) {
  const f = await focoLer();
  if (!f) return focoStatus();
  const cfg = await focoCfg();
  chrome.alarms.clear('foco-fim');
  if (f.fase === 'foco') {
    const feitos = pulou ? Math.round((Date.now() - f.inicio - (f.pausadoRest != null ? 0 : 0)) / 60e3) : f.focoMin;
    await registrarFoco(f, Math.min(f.focoMin, feitos));
  }
  const proxima = f.fase === 'foco' ? 'pausa' : 'foco';
  if (!pulou) {
    chrome.notifications.create('foco-' + Date.now(), {
      type: 'basic', iconUrl: 'icones/128.png', silent: cfg.som === false, requireInteraction: !cfg.auto,
      title: f.fase === 'foco' ? '🍅 Foco concluído!' : '☕ Pausa terminou',
      message: f.fase === 'foco' ? `Mandou bem! ${f.focoMin} min${f.materia ? ' de ' + f.materia : ''} registrados. Hora de uma pausa de ${f.pausaMin} min.` : `Bora para mais ${f.focoMin} min de foco?`,
    });
  }
  const n = { ...f, fase: proxima, duracaoMin: proxima === 'foco' ? f.focoMin : f.pausaMin, pausadoRest: null };
  if (cfg.auto || pulou) {
    n.inicio = Date.now(); n.fim = Date.now() + n.duracaoMin * 60e3; n.aguardando = false;
    chrome.alarms.create('foco-fim', { when: n.fim });
  } else {
    n.aguardando = true; n.fim = Date.now() + n.duracaoMin * 60e3; n.pausadoRest = n.duracaoMin * 60e3;
  }
  await focoGravar(n);
  return focoStatus();
}

async function focoProxima() {
  const f = await focoLer();
  if (!f) return focoStatus();
  f.aguardando = false; f.pausadoRest = null; f.inicio = Date.now(); f.fim = Date.now() + f.duracaoMin * 60e3;
  chrome.alarms.create('foco-fim', { when: f.fim });
  await focoGravar(f);
  return focoStatus();
}

async function focoParar() {
  const f = await focoLer();
  if (f && f.fase === 'foco' && !f.aguardando) {
    const decorrido = f.pausadoRest != null ? f.duracaoMin * 60e3 - f.pausadoRest : Date.now() - f.inicio;
    await registrarFoco(f, Math.min(f.focoMin, Math.round(decorrido / 60e3)));
  }
  chrome.alarms.clear('foco-fim'); chrome.alarms.clear('foco-tique');
  await focoGravar(null);
  return focoStatus();
}

async function badgeFoco() {
  const f = await focoLer();
  if (capturaAtual) return;
  if (!f) return atualizarBadge();
  const rest = f.pausadoRest ?? Math.max(0, f.fim - Date.now());
  chrome.action.setBadgeText({ text: f.aguardando ? '!' : f.pausadoRest != null ? '⏸' : String(Math.ceil(rest / 60e3)) }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: f.fase === 'foco' ? '#e8590c' : '#2b9a66' }).catch(() => {});
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'foco-fim') focoFimFase(false);
  if (a.name === 'foco-tique') badgeFoco();
});

// bloqueio de distrações durante o foco
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url || !/^https?:/.test(info.url)) return;
  const f = await focoLer();
  if (!f || f.fase !== 'foco' || f.aguardando || f.pausadoRest != null) return;
  const cfg = await focoCfg();
  if (cfg.bloquear === false) return;
  const sites = cfg.sites || ['instagram.com', 'tiktok.com', 'facebook.com', 'x.com', 'twitter.com', 'netflix.com'];
  const host = new URL(info.url).hostname.replace(/^www\./, '');
  if (!sites.some((s) => host === s || host.endsWith('.' + s))) return;
  chrome.tabs.update(tabId, { url: chrome.runtime.getURL('foco-bloqueado.html') + '?site=' + encodeURIComponent(host) + '&volta=' + encodeURIComponent(info.url) });
});

// contagem no ícone: cards + revisões do dia
async function atualizarBadge() {
  if (capturaAtual || (await focoLer())) return;
  const { ajustes = {} } = await chrome.storage.local.get('ajustes');
  if (ajustes.avisoBadge === false) return chrome.action.setBadgeText({ text: '' });
  try {
    const h = await api('hoje');
    const n = (h.flashcards || 0) + (h.revisoes || 0);
    chrome.action.setBadgeText({ text: n ? String(Math.min(n, 999)) : '' });
    chrome.action.setBadgeBackgroundColor({ color: '#7048e8' });
  } catch { chrome.action.setBadgeText({ text: '' }); }
}

// "ainda não estudou hoje?" no horário escolhido
async function verificarLembreteEstudo() {
  const { ajustes = {}, lembreteEstudoDia } = await chrome.storage.local.get(['ajustes', 'lembreteEstudoDia']);
  if (!ajustes.avisoEstudar || lembreteEstudoDia === hojeLocal()) return;
  const agora = new Date().toTimeString().slice(0, 5);
  if (agora < (ajustes.horaLembrete || '20:00')) return;
  const h = await api('hoje');
  await chrome.storage.local.set({ lembreteEstudoDia: hojeLocal() });
  if ((h.minutos || 0) > 0) return;
  const nome = (ajustes.nome ?? 'Vinícius').trim();
  chrome.notifications.create('estudar-' + Date.now(), {
    type: 'basic', iconUrl: 'icones/128.png', requireInteraction: true,
    title: `${nome ? nome + ', ' : ''}ainda dá tempo! 📚`,
    message: `Hoje ainda não teve estudo. Que tal 25 minutos de foco agora?${h.flashcards ? ` Você tem ${h.flashcards} flashcards esperando.` : ''}`,
    buttons: [{ title: '▶ Começar 25 min de foco' }],
  });
}
chrome.notifications.onButtonClicked.addListener(async (id) => {
  if (!id.startsWith('estudar-')) return;
  chrome.notifications.clear(id);
  const cfg = await focoCfg();
  const [fm, pm] = cfg.preset || [25, 5];
  focoIniciar({ focoMin: fm, pausaMin: pm });
});

// ---------- janela de resposta da IA ----------
async function abrirJanelaIA(pergunta, contexto = '') {
  const id = 'p' + Date.now();
  await chrome.storage.session.set({ ['ia-' + id]: { pergunta, contexto } });
  await chrome.windows.create({ url: chrome.runtime.getURL('ia.html') + '?id=' + id, type: 'popup', width: 520, height: 640 });
  return { ok: true };
}

// ---------- menu do botão direito ----------
function criarMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'ep', title: 'Estudos Pendrive', contexts: ['selection', 'page'] });
    chrome.contextMenus.create({ id: 'ep-nota', parentId: 'ep', title: '📝 Salvar seleção como anotação', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'ep-cards', parentId: 'ep', title: '🃏 Criar flashcards com a IA', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'ep-explicar', parentId: 'ep', title: '🤖 Explicar com a IA', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'ep-buscar', parentId: 'ep', title: '🔎 Pesquisar "%s" nos meus materiais', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'ep-foco', parentId: 'ep', title: '⏱️ Começar/pausar foco', contexts: ['page', 'selection'] });
    chrome.contextMenus.create({ id: 'ep-sistema', parentId: 'ep', title: '🏠 Abrir o sistema', contexts: ['page', 'selection'] });
  });
}
chrome.runtime.onInstalled.addListener(criarMenus);
chrome.runtime.onStartup.addListener(criarMenus);

async function anotarSelecao(texto, tab) {
  const t = (texto || '').trim();
  if (!t) return avisar('Nada selecionado', 'Selecione um texto na página antes.');
  try {
    await api('notas', { json: { titulo: (tab?.title || 'Trecho').slice(0, 80), texto: t + (tab?.url ? `\n\n[Fonte](${tab.url})` : '') } });
    avisar('📝 Anotação salva', t.slice(0, 120));
  } catch (e) { avisar('Não consegui salvar', e.message); }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const sel = (info.selectionText || '').trim();
  switch (info.menuItemId) {
    case 'ep-nota': return anotarSelecao(sel, tab);
    case 'ep-cards':
      try {
        avisar('🃏 Criando flashcards…', 'A IA está lendo o trecho.');
        const r = await api('flashcards/gerar', { json: { texto: sel, materia: '', quantidade: Math.min(10, Math.max(3, Math.round(sel.length / 300))) } });
        avisar('🃏 Flashcards criados', `${r.criados ?? r.novos ?? ''} cartões novos. Estão em Flashcards.`);
      } catch (e) { avisar('Não consegui criar', e.message); }
      return;
    case 'ep-explicar': return abrirJanelaIA('Explique de forma simples e objetiva, com foco em concurso público, o trecho abaixo. Destaque o que costuma cair em prova e pegadinhas.', sel);
    case 'ep-buscar': return chrome.tabs.create({ url: (await servidor()) + '/#/busca/' + encodeURIComponent(sel.slice(0, 200)) });
    case 'ep-foco': { const f = await focoLer(); return f ? focoPausar() : focoIniciar({ focoMin: ((await focoCfg()).preset || [25])[0], pausaMin: ((await focoCfg()).preset || [25, 5])[1] }); }
    case 'ep-sistema': return chrome.tabs.create({ url: await servidor() });
  }
});

// ---------- atalhos de teclado ----------
chrome.commands.onCommand.addListener(async (cmd, tab) => {
  if (cmd === 'abrir-sistema') return chrome.tabs.create({ url: await servidor() });
  if (cmd === 'foco') {
    const f = await focoLer();
    if (!f) { const cfg = await focoCfg(); const [fm, pm] = cfg.preset || [25, 5]; await focoIniciar({ focoMin: fm, pausaMin: pm }); return avisar('⏱️ Foco começou', `${fm} minutos. Bom estudo!`); }
    if (f.aguardando) return focoProxima();
    return focoPausar();
  }
  if (cmd === 'anotar-selecao' && tab?.id) {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection()) }).catch(() => [{}]);
    return anotarSelecao(r?.result, tab);
  }
});

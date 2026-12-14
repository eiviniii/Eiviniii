// Coletor: roda dentro da página da plataforma e lê o que está na tela.
// Não depende do layout exato do site: procura rótulos ("Tempo de estudo", "Semana 1", "Segunda"...)
// e, quando não acha, usa o que você "ensinou" clicando nos elementos (modo Ensinar).
(() => {
  if (window.__estudos) return;

  const DIAS = [
    ['Segunda', /^(segunda|seg)(\s*-?\s*feira)?\b/i],
    ['Terça', /^(ter[cç]a|ter)(\s*-?\s*feira)?\b/i],
    ['Quarta', /^(quarta|qua)(\s*-?\s*feira)?\b/i],
    ['Quinta', /^(quinta|qui)(\s*-?\s*feira)?\b/i],
    ['Sexta', /^(sexta|sex)(\s*-?\s*feira)?\b/i],
    ['Sábado', /^(s[aá]bado|s[aá]b)\b/i],
    ['Domingo', /^(domingo|dom)\b/i],
  ];
  const RE_SEMANA = /^\s*(semana|sem\.?|week)\s*0*(\d{1,3})\b/i;

  const visivel = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  // texto "por pedaços": cada nó de texto visível vira uma linha (não depende de CSS block/inline)
  function pedacos(el) {
    if (!el) return [];
    const out = [];
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const pai = n.parentElement;
      if (!pai || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(pai.tagName) || !pai.getClientRects().length) continue;
      const t = n.textContent.replace(/[\u00a0\s]+/g, ' ').trim();
      if (t) out.push(t);
    }
    // "Prof." sozinho + nome no próximo pedaço
    return out.reduce((a, t) => { if (a.length && /^(prof\.?|professora?:?|por:?)$/i.test(a[a.length - 1])) a[a.length - 1] += ' ' + t; else a.push(t); return a; }, []);
  }
  const txt = (el) => pedacos(el).join('\n');
  const proprioTexto = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
  const linhas = (el) => pedacos(el);

  // "1h 35min", "01:35:20", "95 min", "2 horas e 10 minutos", "3h" -> minutos
  function minutos(s) {
    if (!s) return null;
    s = s.toLowerCase();
    let m = s.match(/(\d{1,5}):(\d{2})(?::(\d{2}))?/);
    if (m) return +m[1] * 60 + +m[2] + (m[3] ? Math.round(+m[3] / 60) : 0);
    const h = s.match(/(\d+(?:[.,]\d+)?)\s*(h\b|hr|hora)/);
    const mi = s.match(/(\d+)\s*(m\b|min)/);
    if (h || mi) return Math.round((h ? parseFloat(h[1].replace(',', '.')) * 60 : 0) + (mi ? +mi[1] : 0));
    const n = s.match(/\d+/);
    return n ? +n[0] : null;
  }
  const inteiro = (s) => { const m = (s || '').match(/\d{1,3}(?:[.\s]\d{3})+|\d+/); return m ? +m[0].replace(/[.\s]/g, '') : null; };
  const porcento = (s) => { const m = (s || '').match(/(\d{1,3}(?:[.,]\d+)?)\s*%/); return m ? parseFloat(m[1].replace(',', '.')) : null; };

  // ---------- seletores aprendidos (modo Ensinar) ----------
  async function aprendidos() {
    const { aprendido = {} } = await chrome.storage.local.get('aprendido');
    return aprendido[location.hostname] || {};
  }
  function caminhoCSS(el) {
    const partes = [];
    while (el && el.nodeType === 1 && el !== document.body) {
      if (el.id && !/\d{3,}/.test(el.id)) { partes.unshift('#' + CSS.escape(el.id)); break; }
      let p = el.tagName.toLowerCase();
      const irmaos = el.parentElement ? [...el.parentElement.children].filter((c) => c.tagName === el.tagName) : [];
      if (irmaos.length > 1) p += `:nth-of-type(${irmaos.indexOf(el) + 1})`;
      partes.unshift(p);
      el = el.parentElement;
    }
    return partes.join(' > ');
  }
  // para "cards" repetidos (aulas do cronograma): mesma tag + classes estáveis
  function seletorClasse(el) {
    const cls = [...el.classList].filter((c) => !/\d{3,}|active|ativo|selected|hover|open|done|conclu/i.test(c)).slice(0, 3);
    return el.tagName.toLowerCase() + cls.map((c) => '.' + CSS.escape(c)).join('');
  }

  // ---------- PAINEL ----------
  const CAMPOS = {
    tempo_hoje_min: { re: /(tempo|estud\w*|horas?)\s*(de\s*estudo\s*)?(de\s*)?(hoje|di[aá]ri[oa]|do\s*dia)|^hoje$/i, tipo: 'tempo' },
    tempo_total_min: { re: /(tempo|horas?)\s*(de\s*estudo\s*)?total|total\s*(de\s*)?(estudo|horas|tempo)|tempo\s*acumulado/i, tipo: 'tempo' },
    sequencia: { re: /sequ[eê]ncia|dias\s*seguidos|streak|ofensiva|dias\s*consecutivos/i, tipo: 'int' },
    questoes: { re: /quest[oõ]es(\s*(resolvidas|respondidas|feitas|realizadas))?$|^resolvidas$|total\s*de\s*quest/i, tipo: 'int' },
    acertos: { re: /^(total\s*de\s*)?(acertos?|corretas|certas)$/i, tipo: 'int' },
    erros: { re: /^(total\s*de\s*)?(erros?|erradas|incorretas)$/i, tipo: 'int' },
  };

  function valorPerto(rotulo, tipo) {
    // procura o número no próprio rótulo ou subindo até 3 níveis (cards costumam ser rótulo + valor)
    let el = rotulo;
    for (let i = 0; i < 4 && el; i++, el = el.parentElement) {
      const t = txt(el);
      if (t.length > 140) break;
      const semRotulo = t.replace(txt(rotulo), ' ');
      const alvo = /\d/.test(semRotulo) ? semRotulo : t;
      if (!/\d/.test(alvo)) continue;
      if (tipo === 'tempo') return minutos(alvo);
      const semPct = alvo.replace(/\d+(?:[.,]\d+)?\s*%/g, ' ');
      if (!/\d/.test(semPct)) continue; // só tinha porcentagem: não é contagem
      return inteiro(semPct);
    }
    return null;
  }

  function elementosComTexto(maxLen = 60) {
    const out = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'PATH'].includes(el.tagName.toUpperCase())) continue;
      const p = proprioTexto(el);
      if (p && p.length <= maxLen && visivel(el)) out.push([el, p]);
    }
    return out;
  }

  async function lerPainel() {
    const ap = await aprendidos();
    const dados = {};
    const achados = {};
    const textos = elementosComTexto(60);
    for (const [campo, def] of Object.entries(CAMPOS)) {
      if (ap[campo]) {
        const el = document.querySelector(ap[campo]);
        if (el) { dados[campo] = def.tipo === 'tempo' ? minutos(txt(el)) : inteiro(txt(el)); achados[campo] = 'ensinado'; continue; }
      }
      for (const [el, p] of textos) {
        if (!def.re.test(p.replace(/[:\s]+$/, ''))) continue;
        const v = valorPerto(el, def.tipo);
        if (v != null) { dados[campo] = v; achados[campo] = p; break; }
      }
    }
    dados.materias = lerDesempenhoMaterias(ap);
    dados.topicos = lerTopicos(ap);
    return { dados, achados };
  }

  const NAO_MATERIA = /^(acertos?|erros?|aproveitamento|desempenho|geral|total|m[eé]dia|quest[oõ]es|resolvidas|hoje|meta|progresso|conclu[ií]do|semana|curso|aulas?|\d)/i;

  function nomeDaLinha(t) {
    return t.split(/\n+/).map((l) => l.replace(/\d+(?:[.,]\d+)?\s*%|\(\s*\d+\s*\)|\b\d+\s*(acertos?|erros?|quest\w*)\b/gi, '').trim())
      .find((l) => l.length >= 3 && l.length <= 70 && !NAO_MATERIA.test(l) && /[a-zà-ú]/i.test(l));
  }

  function linhaParaItem(t) {
    const acertos = (t.match(/(\d+)\s*acertos?/i) || [])[1];
    const erros = (t.match(/(\d+)\s*erros?/i) || [])[1];
    return { percentual: porcento(t), acertos: acertos != null ? +acertos : null, erros: erros != null ? +erros : null };
  }

  function lerDesempenhoMaterias(ap) {
    const vistos = new Map();
    // 1) seção ensinada: cada filho é uma matéria
    if (ap.secao_materias) {
      const sec = document.querySelector(ap.secao_materias);
      if (sec) for (const linha of linhasDaSecao(sec)) {
        const t = txt(linha); const nome = nomeDaLinha(t);
        if (nome) vistos.set(nome, { nome, ...linhaParaItem(t) });
      }
      if (vistos.size) return [...vistos.values()];
    }
    // 2) heurística: um texto "NN%" ou uma barra de progresso perto de um nome
    const alvos = [];
    for (const [el, p] of elementosComTexto(12)) if (/^\d{1,3}(?:[.,]\d+)?\s*%$/.test(p)) alvos.push(el);
    document.querySelectorAll('[role=progressbar][aria-valuenow], progress').forEach((el) => alvos.push(el));
    for (const alvo of alvos) {
      let el = alvo;
      for (let i = 0; i < 4 && el; i++, el = el.parentElement) {
        const t = txt(el);
        if (t.length > 180 || (t.match(/\d+(?:[.,]\d+)?\s*%/g) || []).length > 1) break;
        if (t.split('\n').some((l) => Object.values(CAMPOS).some((c) => c.re.test(l)))) break;
        const nome = nomeDaLinha(t);
        if (!nome) continue;
        if (secaoTopicos(el)) break; // não confundir com a lista de tópicos
        const item = { nome, ...linhaParaItem(t) };
        if (item.percentual == null) item.percentual = +(alvo.getAttribute('aria-valuenow') ?? alvo.value ?? NaN) || null;
        if (item.percentual != null && !vistos.has(nome)) vistos.set(nome, item);
        break;
      }
    }
    return [...vistos.values()].slice(0, 40);
  }

  function secaoTopicos(el) {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const h = p.querySelector?.('h1,h2,h3,h4,h5,h6,header,[class*=title],[class*=titulo]');
      if (h && /t[oó]picos?|assuntos?|pontos\s*fracos|mais\s*erra/i.test(txt(h).slice(0, 80))) return p;
    }
    return null;
  }

  function linhasDaSecao(sec) {
    const trs = sec.querySelectorAll('tr');
    if (trs.length > 1) return [...trs].slice(1);
    const lis = sec.querySelectorAll('li');
    if (lis.length) return [...lis];
    // filhos diretos repetidos (cards)
    let alvo = sec;
    while (alvo.children.length === 1) alvo = alvo.children[0];
    return [...alvo.children].filter((c) => /\d/.test(txt(c)));
  }

  function lerTopicos(ap) {
    let secs = [];
    if (ap.secao_topicos) { const s = document.querySelector(ap.secao_topicos); if (s) secs = [s]; }
    if (!secs.length) {
      for (const [el, p] of elementosComTexto(80)) {
        if (/t[oó]picos?.*(err|fraco|aten|revis|melhorar)|(mais|maior).*err|assuntos?.*(err|fraco|aten|revis)|pontos\s*fracos/i.test(p)) {
          let c = el;
          for (let i = 0; i < 5 && c.parentElement; i++) { c = c.parentElement; if (linhasDaSecao(c).length >= 2) break; }
          secs.push(c);
        }
      }
    }
    const out = [];
    for (const sec of secs) for (const linha of linhasDaSecao(sec)) {
      const ls = linhas(linha).map((l) => l.replace(/\s+/g, ' '));
      if (!ls.length || ls.join(' ').length > 300) continue;
      const nomes = ls.filter((l) => /[a-zà-ú]{3}/i.test(l) && !/^\d/.test(l) && !/^(erros?|acertos?|quest)/i.test(l))
        .map((l) => l.replace(/\d+(?:[.,]\d+)?\s*%|\b\d+\s*(erros?|acertos?|quest\w*)\b/gi, '').trim()).filter((l) => l.length >= 3);
      if (!nomes.length) continue;
      const t = ls.join(' ');
      const erros = (t.match(/(\d+)\s*erros?/i) || t.match(/erros?\D{0,3}(\d+)/i) || [])[1];
      out.push({ topico: nomes[0], materia: nomes[1] || '', erros: erros != null ? +erros : inteiro(t.replace(/\d+(?:[.,]\d+)?\s*%/g, '')), percentual: porcento(t) });
    }
    const unicos = new Map(out.map((o) => [o.topico + '|' + o.materia, o]));
    return [...unicos.values()].slice(0, 60);
  }

  // ---------- CRONOGRAMA ----------
  const ehDia = (s) => { const t = (s || '').trim(); if (t.length > 40) return null; for (const [nome, re] of DIAS) if (re.test(t)) return nome; return null; };
  const ehSemana = (s) => { const t = (s || '').trim(); if (t.length > 40) return null; const m = t.match(RE_SEMANA); return m ? +m[2] : null; };
  const RE_AULA = /\b(aula|videoaula|v[ií]deo\s*aula)\b\s*(n[ºo°]?\s*)?\d*/i;
  const RE_PROF = /\bprof(\.|[ºª]|essor|essora|a\.)?\s*[:\-]?\s*([A-ZÀ-Ú][\wÀ-ú.'\- ]{2,60})/;
  const RE_IGNORAR = /^(\d+\s*(min|minutos|h)|\d{1,2}:\d{2}(:\d{2})?|assistid[ao]|conclu[ií]d[ao]|pendente|n[aã]o\s*iniciad[ao]|em\s*andamento|novo|ver\s*aula|assistir|iniciar|continuar|\d+%|\d+\s*\/\s*\d+)$/i;

  function partesDaAula(card) {
    const ls = linhas(card).filter((l) => !RE_IGNORAR.test(l) && !ehDia(l) && !ehSemana(l));
    let professor = '';
    const iProf = ls.findIndex((l) => RE_PROF.test(l) || /^prof/i.test(l));
    if (iProf >= 0) professor = (ls[iProf].match(RE_PROF)?.[0] || ls[iProf]).trim();
    const resto = ls.filter((_, i) => i !== iProf);
    let iTit = resto.findIndex((l) => RE_AULA.test(l));
    if (iTit < 0) iTit = resto.length > 1 ? 1 : 0;
    const titulo = (resto[iTit] || '').trim();
    // matéria: primeira linha que não é o título; se o título vier como "Português - Aula 3", separa
    let materia = resto.find((l, i) => i !== iTit && l.length <= 80 && /[a-zà-ú]{3}/i.test(l)) || '';
    if (!materia) { const m = titulo.match(/^(.{3,60}?)\s*[-–|:]\s*(aula|videoaula)/i); if (m) materia = m[1]; }
    const link = card.tagName === 'A' ? card : card.querySelector('a[href]') || card.closest('a[href]');
    const href = link?.href && !/^javascript:|#$/.test(link.getAttribute('href') || '') ? link.href : '';
    return { titulo, materia: materia.replace(/\s*[-–|:]\s*$/, ''), professor, url: href };
  }

  function cardsDeAula(ap) {
    if (ap.card_aula) {
      const l = [...document.querySelectorAll(ap.card_aula)].filter(visivel);
      if (l.length) return l;
    }
    // menor elemento que contém "Aula N", subindo até o "card" que não contém outra aula
    const cards = new Set();
    for (const [el, p] of elementosComTexto(200)) {
      if (!RE_AULA.test(p)) continue;
      let c = el;
      while (c.parentElement && c.parentElement !== document.body) {
        const pai = c.parentElement;
        const t = txt(pai);
        if (t.length > 500) break;
        if ((t.match(new RegExp(RE_AULA.source, 'gi')) || []).length > 1) break;
        if ([...pai.querySelectorAll('*')].some((x) => x !== c && !c.contains(x) && (ehDia(proprioTexto(x)) || ehSemana(proprioTexto(x))))) break;
        c = pai;
      }
      cards.add(c);
    }
    // remove cards que estão dentro de outros
    return [...cards].filter((c) => ![...cards].some((o) => o !== c && o.contains(c)));
  }

  function ativoNoGrupo(el) {
    const grupo = el.parentElement ? [...el.parentElement.parentElement?.querySelectorAll('*') || []].filter((x) => ehSemana(proprioTexto(x)) != null) : [];
    const sel = grupo.find((x) => x.closest('[aria-selected=true],[aria-current],.active,.ativo,.selected,.is-active,.current'));
    return sel ? ehSemana(proprioTexto(sel)) : null;
  }

  async function lerCronograma(semanaForcada = null) {
    const ap = await aprendidos();
    const todos = [...document.body.querySelectorAll('*')];
    const pos = new Map(todos.map((e, i) => [e, i]));
    const marcSem = [], marcDia = [];
    for (const el of todos) {
      const p = proprioTexto(el);
      if (!p || !visivel(el)) continue;
      const s = ehSemana(p); if (s != null) marcSem.push([pos.get(el), s, el]);
      const d = ehDia(p); if (d) marcDia.push([pos.get(el), d, el]);
    }
    const anterior = (lista, i) => { let r = null; for (const m of lista) { if (m[0] < i) r = m; else break; } return r; };
    const aulas = [];
    cardsDeAula(ap).forEach((card) => {
      const i = pos.get(card);
      const a = partesDaAula(card);
      if (!a.titulo) return;
      const dentroDia = marcDia.find((m) => card.contains(m[2]));
      const dia = dentroDia?.[1] || anterior(marcDia, i)?.[1] || '';
      let semana = semanaForcada;
      if (semana == null) {
        const dentroSem = marcSem.find((m) => card.contains(m[2]));
        const ms = dentroSem || anterior(marcSem, i);
        semana = ms ? (ativoNoGrupo(ms[2]) ?? ms[1]) : 1;
      }
      aulas.push({ semana, dia, ...a });
    });
    const titulo = txt(document.querySelector('h1')) || document.title;
    return { curso: { nome: titulo.slice(0, 120), url: location.origin + location.pathname }, aulas, semanas: [...new Set(marcSem.map((m) => m[1]))] };
  }

  // clica em cada aba/acordeão "Semana N" e lê tudo
  async function lerTodasSemanas() {
    const vistos = new Set();
    const alvos = [];
    for (const el of document.body.querySelectorAll('*')) {
      const n = ehSemana(proprioTexto(el));
      if (n != null && !vistos.has(n) && visivel(el)) { vistos.add(n); alvos.push([n, el]); }
    }
    if (alvos.length <= 1) return lerCronograma();
    const todas = new Map();
    let curso;
    for (const [n, el] of alvos) {
      (el.closest('button,a,[role=tab],summary,[onclick],li') || el).click();
      await new Promise((r) => setTimeout(r, 1500));
      const r = await lerCronograma(n);
      curso = r.curso;
      r.aulas.forEach((a) => todas.set(`${a.semana}|${a.dia}|${a.titulo}`, a));
    }
    return { curso, aulas: [...todas.values()], semanas: alvos.map((a) => a[0]) };
  }

  // ---------- MATERIAIS DA VIDEOAULA ----------
  function tipoMaterial(s) {
    s = (s || '').toLowerCase();
    if (/mapa|mental/.test(s)) return 'Mapa mental';
    if (/exerc|lista|quest|caderno|simulado|atividade/.test(s)) return 'Exercícios';
    if (/apresenta|slide|aula\s*em\s*pdf|material\s*(da|de)\s*aula|resumo|pdf\s*da\s*aula|teoria/.test(s)) return 'Apresentação';
    return null;
  }
  const RE_ARQUIVO = /\.(pdf|pptx?|docx?|xlsx?|png|jpe?g|zip)(\?|#|$)/i;

  function lerMateriais() {
    let area = null;
    for (const [el, p] of elementosComTexto(80)) {
      if (/materia(l|is)\s*(complementar|de\s*apoio|da\s*aula)|anexos?|downloads?|arquivos?\s*(da\s*aula)?$/i.test(p)) {
        let c = el;
        for (let i = 0; i < 5 && c.parentElement; i++) { c = c.parentElement; if (c.querySelector('a[href]')) break; }
        area = c; break;
      }
    }
    const links = [...(area || document).querySelectorAll('a[href], [data-href], [data-url], [download]')];
    const vistos = new Set();
    const itens = [];
    for (const a of links) {
      const href = a.href || a.dataset.href || a.dataset.url;
      if (!href || /^javascript:|^mailto:/i.test(href) || href.split('#')[0] === location.href.split('#')[0]) continue;
      let rotulo = [txt(a), a.title, a.getAttribute('aria-label'), a.getAttribute('download')].filter(Boolean).join(' ');
      if (!tipoMaterial(rotulo)) {
        // link genérico ("Baixar", ícone): usa o texto do bloco que contém só este link
        let c = a.parentElement;
        while (c && c !== document.body && c.querySelectorAll('a[href]').length === 1 && txt(c).length < 200) { rotulo += ' ' + txt(c); c = c.parentElement; }
      }
      const pareceArquivo = RE_ARQUIVO.test(href) || a.hasAttribute('download') || /download|arquivo|material|storage|s3\.|cloudfront|drive\.google|\/files?\//i.test(href);
      const tipo = tipoMaterial(rotulo) || tipoMaterial(href);
      if (!pareceArquivo && !(area && tipo)) continue;
      if (vistos.has(href)) continue;
      vistos.add(href);
      itens.push({ url: href, nome: (txt(a).replace(/\n/g, ' ') || a.getAttribute('download') || decodeURIComponent(href.split('/').pop().split('?')[0])).slice(0, 120), tipo: tipo || 'Outros' });
    }
    const titulo = txt(document.querySelector('h1')) || document.title;
    return { itens, titulo: titulo.slice(0, 150), aula_url: location.href, achouArea: !!area };
  }

  // ---------- MODO ENSINAR ----------
  function ensinar(campo, comoCard) {
    return new Promise((resolve) => {
      const caixa = document.createElement('div');
      caixa.style.cssText = 'position:fixed;pointer-events:none;border:3px solid #3b5bdb;background:rgba(59,91,219,.12);z-index:2147483647;border-radius:4px;transition:all .05s';
      const aviso = document.createElement('div');
      aviso.textContent = '🎯 Clique no elemento para ensinar "' + campo + '"  (Esc cancela)';
      aviso.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);background:#3b5bdb;color:#fff;padding:10px 18px;border-radius:8px;z-index:2147483647;font:600 14px system-ui;box-shadow:0 4px 20px rgba(0,0,0,.3)';
      document.body.append(caixa, aviso);
      let atual = null;
      const mover = (e) => { atual = e.target; const r = atual.getBoundingClientRect(); Object.assign(caixa.style, { top: r.top + 'px', left: r.left + 'px', width: r.width + 'px', height: r.height + 'px' }); };
      const fim = (valor) => { document.removeEventListener('mousemove', mover, true); document.removeEventListener('click', clique, true); document.removeEventListener('keydown', tecla, true); caixa.remove(); aviso.remove(); resolve(valor); };
      const clique = async (e) => {
        e.preventDefault(); e.stopPropagation();
        const sel = comoCard ? seletorClasse(atual) : caminhoCSS(atual);
        const { aprendido = {} } = await chrome.storage.local.get('aprendido');
        (aprendido[location.hostname] ??= {})[campo] = sel;
        await chrome.storage.local.set({ aprendido });
        fim({ ok: true, seletor: sel, texto: txt(atual).slice(0, 80), quantos: document.querySelectorAll(sel).length });
      };
      const tecla = (e) => { if (e.key === 'Escape') fim({ ok: false }); };
      document.addEventListener('mousemove', mover, true);
      document.addEventListener('click', clique, true);
      document.addEventListener('keydown', tecla, true);
    });
  }

  // baixa pelo contexto da página (mesmos cookies/sessão) quando o fundo não consegue
  async function baixarAqui(url) {
    const r = await fetch(url, { credentials: 'include' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const b = await r.blob();
    const dataUrl = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); });
    return { dataUrl, tipo: r.headers.get('content-type') || '', disp: r.headers.get('content-disposition') || '', final: r.url };
  }

  window.__estudos = { lerPainel, lerCronograma, lerTodasSemanas, lerMateriais, ensinar, baixarAqui };
})();

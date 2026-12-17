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
    const h = s.match(/(\d+(?:[.,]\d+)?)\s*(h(?![a-zà-ú])|hr|hora)/);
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
    tempo_hoje_min: { re: /(tempo|estud\w*|horas?)\s*(de\s*estudo\s*)?(de\s*)?(hoje|di[aá]ri[oa]|do\s*dia)|^hoje\s*:/i, tipo: 'tempo' },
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

  async function lerPainel(opc = {}) {
    const ap = await aprendidos();
    // filtro de período (Prodez: Desde o início | Hoje | 07 dias...): os números salvos são sempre do total
    let periodoErrado = false;
    const desde = elementosComTexto(30).find(([, p]) => /^desde\s*o\s*in[ií]cio$/i.test(p));
    const ativo = (el) => !!el.closest('.active,.ativo,.selected,.is-active,[aria-selected=true],[aria-pressed=true]') || /active|selected|ativo/i.test((el.parentElement?.className ?? '') + '');
    if (desde && !ativo(desde[0])) {
      if (opc.auto) periodoErrado = true; // na captura automática não mexe na tela
      else { (desde[0].closest('button,a,[role=tab],li') || desde[0]).click(); await new Promise((r) => setTimeout(r, 1500)); }
    }
    const dados = {};
    const achados = {};
    const textos = elementosComTexto(60);
    for (const [campo, def] of Object.entries(CAMPOS)) {
      if (ap[campo]) {
        const el = document.querySelector(ap[campo]);
        if (el) { dados[campo] = def.tipo === 'tempo' ? minutos(txt(el)) : inteiro(txt(el)); achados[campo] = 'ensinado'; continue; }
      }
      for (const [el, p] of textos) {
        if (!def.re.test(campo === 'tempo_hoje_min' ? p : p.replace(/[:\s]+$/, ''))) continue;
        const v = valorPerto(el, def.tipo);
        if (v != null) { dados[campo] = v; achados[campo] = p; break; }
      }
    }
    if (periodoErrado) { delete dados.questoes; delete dados.acertos; delete dados.erros; dados.materias = []; dados.topicos = []; return { dados, achados }; }
    const secsTopicos = secoesTopicos(ap);
    dados.materias = lerDesempenhoMaterias(ap, secsTopicos);
    dados.topicos = lerTopicos(secsTopicos);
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

  function lerDesempenhoMaterias(ap, secsTopicos = []) {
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
    const ehPct = (el) => el.childElementCount <= 3 && /^\d{1,3}(?:[.,]\d+)?%$/.test(txt(el).replace(/\s+/g, ''));
    for (const el of document.body.querySelectorAll('*')) {
      if (ehPct(el) && ![...el.children].some(ehPct) && visivel(el)) alvos.push(el);
    }
    document.querySelectorAll('[role=progressbar][aria-valuenow], progress').forEach((el) => alvos.push(el));
    for (const alvo of alvos) {
      let el = alvo;
      for (let i = 0; i < 4 && el; i++, el = el.parentElement) {
        const t = txt(el);
        if (t.length > 180 || (t.match(/\d+(?:[.,]\d+)?\s*%/g) || []).length > 1) break;
        if (t.split('\n').some((l) => Object.values(CAMPOS).some((c) => c.re.test(l)))) break;
        const nome = nomeDaLinha(t);
        if (!nome) continue;
        if (secsTopicos.some((s) => s.contains(el))) break; // não confundir com a lista de tópicos
        const item = { nome, ...linhaParaItem(t) };
        if (item.percentual == null) item.percentual = +(alvo.getAttribute('aria-valuenow') ?? alvo.value ?? NaN) || null;
        if (item.percentual != null && !vistos.has(nome)) vistos.set(nome, item);
        break;
      }
    }
    return [...vistos.values()].slice(0, 40);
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

  const RE_TIT_TOPICOS = /t[oó]picos?.*(err|fraco|aten|revis|melhorar)|(mais|maior).*err|assuntos?.*(err|fraco|aten|revis)|pontos\s*fracos/i;
  const RE_CONTAGEM = /^(\d+)\s*\|\s*(\d+)$|^(\d+)\s*erros?$/i;
  const ehContagem = (el) => el.childElementCount <= 4 && RE_CONTAGEM.test(txt(el).replace(/\s+/g, ' ').replace(/\s*\|\s*/g, ' | ').trim());

  function secoesTopicos(ap) {
    if (ap.secao_topicos) { const s = document.querySelector(ap.secao_topicos); if (s) return [s]; }
    const secs = [];
    for (const [el, p] of elementosComTexto(80)) {
      if (!RE_TIT_TOPICOS.test(p)) continue;
      let c = el;
      for (let i = 0; i < 6 && c.parentElement; i++) {
        c = c.parentElement;
        if ([...c.querySelectorAll('*')].filter(ehContagem).length >= 2 || linhasDaSecao(c).length >= 3) break;
      }
      secs.push(c);
    }
    return secs;
  }

  function lerTopicos(secs) {
    const out = [];
    for (const sec of secs) {
      const ancoras = [...sec.querySelectorAll('*')].filter((e) => ehContagem(e) && ![...e.children].some(ehContagem));
      const linhasSec = ancoras.length >= 2
        ? ancoras.map((a) => { let r = a; while (r.parentElement && r.parentElement !== sec && [...r.parentElement.querySelectorAll('*')].filter((e) => ancoras.includes(e)).length === 1) r = r.parentElement; return [r, a]; })
        : linhasDaSecao(sec).map((r) => [r, null]);
      for (const [linha, ancora] of linhasSec) {
        const ls = linhas(linha).map((l) => l.replace(/\s+/g, ' '));
        if (!ls.length || ls.join(' ').length > 400) continue;
        const nome = ls.find((l) => /[a-zà-ú]{3}/i.test(l) && !RE_TIT_TOPICOS.test(l) && !/^(erros?|acertos?|quest|selecionar)/i.test(l));
        if (!nome) continue;
        const cont = ancora ? txt(ancora).replace(/\s+/g, ' ').replace(/\s*\|\s*/g, ' | ').trim().match(RE_CONTAGEM) : null;
        let acertos = null, erros = null;
        if (cont?.[1] != null) { acertos = +cont[1]; erros = +cont[2]; }
        else if (cont?.[3] != null) erros = +cont[3];
        else { const t = ls.join(' '); const m = t.match(/(\d+)\s*erros?/i) || t.match(/erros?\D{0,3}(\d+)/i); erros = m ? +m[1] : null; }
        const pct = acertos != null && acertos + erros > 0 ? Math.round((acertos / (acertos + erros)) * 100) : porcento(ls.join(' '));
        out.push({ topico: nome.replace(/\d+(?:[.,]\d+)?\s*%/g, '').trim(), materia: '', erros, acertos, percentual: pct });
      }
    }
    const unicos = new Map(out.map((o) => [o.topico, o]));
    return [...unicos.values()].slice(0, 60);
  }

  // ---------- CRONOGRAMA ----------
  const ehDia = (s) => { const t = (s || '').trim(); if (t.length > 40) return null; for (const [nome, re] of DIAS) if (re.test(t)) return nome; return null; };
  const ehSemana = (s) => { const t = (s || '').trim(); if (t.length > 40) return null; const m = t.match(RE_SEMANA); return m ? +m[2] : null; };
  const RE_AULA = /\b(aula|videoaula|v[ií]deo\s*aula)\b\s*(n[ºo°]?\s*)?\d*/i;
  const RE_PIPE = /^[^|]{2,90}\s\|\s\S.{2,}/; // "Língua Portuguesa | Apresentação da Disciplina" (Prodez)
  const RE_PROF = /\bprof(\.|[ºª]|essor|essora|a\.)?\s*[:\-]?\s*([A-ZÀ-Ú][\wÀ-ú.'\- ]{2,60})/;
  const RE_NOME_PESSOA = /^[A-ZÀ-Ú][a-zà-ú'’.]+(\s+(d[aeo]s?|e|[A-ZÀ-Ú][a-zà-ú'’.]+)){1,5}$/;
  const RE_IGNORAR = /^(\d+\s*(min|minutos|h)|\d{1,2}:\d{2}(:\d{2})?|assistid[ao]|conclu[ií]d[ao]|pendente|n[aã]o\s*iniciad[ao]|em\s*andamento|novo|ver\s*aula|assistir|iniciar|continuar|\d+%|\d+\s*\/\s*\d+|\d+\s*aulas?)$/i;
  const ehCandidato = (p) => p.length <= 250 && (RE_PIPE.test(p) || RE_AULA.test(p));

  function cursoBase() {
    // /cursos/<id>/semana/<id> e /cursos/<id>/aula/<id> pertencem ao mesmo curso
    const m = location.pathname.match(/^(.*?\/cursos?\/[^/]+)/i);
    return location.origin + (m ? m[1] : location.pathname);
  }
  // o endereço identifica o curso com segurança? (aí dá para saber quando um link sai do curso)
  const cursoInfo = () => ({ base: cursoBase(), seguro: /\/cursos?\/[^/]+/i.test(location.pathname), url: location.href });
  // link que leva para fora do curso (menu, outro curso, outro site)
  function foraDoCurso(href) {
    try {
      const u = new URL(href, location.href);
      if (u.origin !== location.origin) return true;
      const { base, seguro } = cursoInfo();
      return seguro && !(u.origin + u.pathname).startsWith(base);
    } catch { return true; }
  }
  const emMenu = (el) => !!el.closest('aside,[role=navigation]:not([role=tablist]),[class*=sidebar],[class*=Sidebar],[class*=side-bar]');

  function concluidaNaPlataforma(card) {
    if (card.querySelector('input[type=checkbox]:checked,[aria-checked=true]')) return true;
    return [...card.querySelectorAll('*')].slice(0, 40).some((e) => /(^|[\s_-])(checked|is-checked|conclu\w*|completed?|done|assistid\w*)($|[\s_-])/i.test(e.className?.baseVal ?? e.className ?? ''));
  }

  // duração mostrada no card da aula: "35:20" (min:seg), "1:05:20", "40 min", "1h 10min"
  function duracaoAula(card) {
    for (const l of linhas(card)) {
      const t = l.trim().toLowerCase();
      let m = t.match(/^(?:dura[cç][aã]o:?\s*)?(\d{1,2}):(\d{2}):(\d{2})$/);
      if (m) return +m[1] * 60 + +m[2] + Math.round(+m[3] / 60);
      m = t.match(/^(?:dura[cç][aã]o:?\s*)?(\d{1,3}):(\d{2})$/);
      if (m) return Math.max(1, +m[1] + Math.round(+m[2] / 60));
      if (/^(?:dura[cç][aã]o:?\s*)?\d+\s*(h|hr|horas?)?\s*\d*\s*(min|minutos)?$/.test(t) && /min|h/.test(t)) {
        const v = minutos(t);
        if (v > 0 && v <= 600) return v;
      }
    }
    return 0;
  }

  function partesDaAula(card) {
    const ls = linhas(card).filter((l) => !RE_IGNORAR.test(l) && !ehDia(l) && !ehSemana(l));
    let professor = '', materia = '', titulo = '';
    const iPipe = ls.findIndex((l) => RE_PIPE.test(l));
    if (iPipe >= 0) {
      const [m, ...t] = ls[iPipe].split(/\s+\|\s+/);
      materia = m; titulo = t.join(' | ');
      professor = ls.find((l, i) => i !== iPipe && (RE_PROF.test(l) || RE_NOME_PESSOA.test(l))) || '';
    } else {
      const iProf = ls.findIndex((l) => RE_PROF.test(l) || /^prof/i.test(l));
      if (iProf >= 0) professor = (ls[iProf].match(RE_PROF)?.[0] || ls[iProf]).trim();
      const resto = ls.filter((_, i) => i !== iProf);
      let iTit = resto.findIndex((l) => RE_AULA.test(l));
      if (iTit < 0) iTit = resto.length > 1 ? 1 : 0;
      titulo = (resto[iTit] || '').trim();
      materia = resto.find((l, i) => i !== iTit && l.length <= 80 && /[a-zà-ú]{3}/i.test(l) && !RE_NOME_PESSOA.test(l)) || '';
      if (!materia) { const m = titulo.match(/^(.{3,60}?)\s*[-–|:]\s*(aula|videoaula)/i); if (m) materia = m[1]; }
      if (!professor) professor = resto.find((l, i) => i !== iTit && l !== materia && RE_NOME_PESSOA.test(l)) || '';
    }
    const link = card.tagName === 'A' ? card : card.querySelector('a[href]') || card.closest('a[href]');
    const href = link?.href && !/^javascript:|#$/.test(link.getAttribute('href') || '') ? link.href : '';
    return { titulo: titulo.trim(), materia: materia.replace(/\s*[-–|:]\s*$/, '').trim(), professor: professor.trim(), url: href, concluida: concluidaNaPlataforma(card), duracao_min: duracaoAula(card) };
  }

  function cardsDeAula(ap) {
    if (ap.card_aula) {
      const l = [...document.querySelectorAll(ap.card_aula)].filter(visivel);
      if (l.length) return l;
    }
    const cands = elementosComTexto(250).filter(([, p]) => ehCandidato(p)).map(([el]) => el);
    // se há linhas "Matéria | Título", elas mandam (evita pegar "Apresentação da aula" solto)
    const comPipe = cands.filter((el) => RE_PIPE.test(proprioTexto(el)));
    const base = comPipe.length >= 2 ? comPipe : cands;
    const cards = new Set();
    for (const el of base) {
      let c = el;
      while (c.parentElement && c.parentElement !== document.body) {
        const pai = c.parentElement;
        if (txt(pai).length > 600) break;
        if (base.some((o) => o !== el && pai.contains(o))) break;
        if ([...pai.querySelectorAll('*')].some((x) => !c.contains(x) && (ehDia(proprioTexto(x)) || ehSemana(proprioTexto(x))))) break;
        c = pai;
      }
      cards.add(c);
    }
    return [...cards].filter((c) => ![...cards].some((o) => o !== c && o.contains(c)));
  }

  function ativoNoGrupo(el) {
    const grupo = el.parentElement ? [...el.parentElement.parentElement?.querySelectorAll('*') || []].filter((x) => ehSemana(proprioTexto(x)) != null) : [];
    const sel = grupo.find((x) => x.closest('[aria-selected=true],[aria-current],.active,.ativo,.selected,.is-active,.current'));
    return sel ? ehSemana(proprioTexto(sel)) : null;
  }

  async function lerCronograma(opc = {}) {
    if (typeof opc === 'number') opc = { semana: opc };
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
    cardsDeAula(ap).forEach((card, ordem) => {
      const i = pos.get(card);
      const a = partesDaAula(card);
      if (!a.titulo) return;
      const dentroDia = marcDia.find((m) => card.contains(m[2]));
      const dia = dentroDia?.[1] || anterior(marcDia, i)?.[1] || opc.dia || '';
      let semana = opc.semana;
      if (semana == null) {
        const dentroSem = marcSem.find((m) => card.contains(m[2]));
        const ms = dentroSem || anterior(marcSem, i) || marcSem[0];
        semana = ms ? (ativoNoGrupo(ms[2]) ?? ms[1]) : 0;
      }
      aulas.push({ semana, dia, ordem: ordem + 1, ...a });
    });
    const h1 = txt(document.querySelector('h1')).split('\n')[0];
    return { curso: { nome: (h1 || document.title).slice(0, 120), url: cursoBase() }, aulas, semanas: [...new Set(marcSem.map((m) => m[1]))] };
  }

  // Página do curso com cards "Semana 01 — 20 aulas", "Informática (BÔNUS) — 20 aulas"...
  function listarModulos() {
    const contadores = elementosComTexto(30).filter(([, p]) => /^\d+\s*aulas?$/i.test(p)).map(([el]) => el);
    const mods = [];
    const vistos = new Set();
    for (const cont of contadores) {
      if (emMenu(cont)) continue; // "120 aulas" no menu/barra lateral não é módulo deste curso
      let c = cont;
      while (c.parentElement && c.parentElement !== document.body && !contadores.some((o) => o !== cont && c.parentElement.contains(o))) c = c.parentElement;
      const clicavel = cont.closest('a[href],button,[role=button],[role=link]') || c;
      const rotulo = linhas(c).find((l) => /[a-zà-ú]{3}/i.test(l) && !/^\d+\s*aulas?$/i.test(l)) || '';
      if (!rotulo) continue;
      const href = clicavel.tagName === 'A' ? clicavel.href : '';
      if (href && foraDoCurso(href)) continue;
      const chave = href || rotulo;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      mods.push({ indice: contadores.indexOf(cont), rotulo: rotulo.replace(/\s+/g, ' '), semana: ehSemana(rotulo) ?? 0, aulas: inteiro(txt(cont)), href: clicavel.tagName === 'A' ? clicavel.href : '' });
    }
    return mods;
  }
  function clicarModulo(i) {
    const contadores = elementosComTexto(30).filter(([, p]) => /^\d+\s*aulas?$/i.test(p)).map(([el]) => el);
    const el = contadores[i];
    if (!el) return false;
    const alvo = el.closest('a[href],button,[role=button],[role=link]') || el.parentElement || el;
    alvo.scrollIntoView({ block: 'center' });
    if (alvo.tagName === 'A') alvo.click(); else cliqueReal(alvo); // cartões novos do site só reagem a clique "de verdade"
    return true;
  }

  // abre a aula de número i da semana (confere o título: a lista pode ter mudado de ordem)
  async function clicarAula(i, titulo) {
    const ap = await aprendidos();
    const cards = cardsDeAula(ap);
    const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    let card = cards[i];
    if (titulo && (!card || norm(partesDaAula(card).titulo) !== norm(titulo))) card = cards.find((c) => norm(partesDaAula(c).titulo) === norm(titulo)) || card;
    if (!card) return false;
    card.scrollIntoView({ block: 'center' });
    // nunca clica em botões dentro do card (podem ser "marcar como concluída")
    const alvo = card.closest('a[href]') || card.querySelector('a[href]') || card;
    if (alvo.tagName === 'A') alvo.click(); else cliqueReal(alvo);
    return true;
  }

  // abas/sanfonas "Semana N" na mesma página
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
      const alvo = el.closest('button,a,[role=tab],summary,[onclick],li') || el;
      // nunca clica num link que troca de página (isso abria páginas aleatórias)
      if (alvo.tagName === 'A' && alvo.getAttribute('href') && !/^#|^javascript:/i.test(alvo.getAttribute('href'))
        && new URL(alvo.href).pathname !== location.pathname) continue;
      alvo.click();
      await new Promise((r) => setTimeout(r, 1500));
      const r = await lerCronograma({ semana: n });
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
  const RE_ARQUIVO = /\.(pdf|pptx?|docx?|xlsx?|png|jpe?g|webp|zip)(\?|#|$)/i;
  const RE_URL_ARQUIVO = /\.(pdf|pptx?|docx?|png|jpe?g|webp)(\?|#|$)|\/(files?|arquivos?|materia(l|is)|uploads?|storage|download)\b|amazonaws|cloudfront|googleapis|blob\.core|digitaloceanspaces|r2\.dev/i;
  const RE_URL_LIXO = /\.(js|css|woff2?|ttf|svg|ico|map)(\?|$)|google-analytics|googletagmanager|facebook|hotjar|clarity|sentry|\/avatar|logo|icon|sprite|favicon|thumb/i;

  function dadosDaAula() {
    // Prodez: h1 = matéria ("Direito Penal"), logo abaixo = título da aula ("Lei Penal no Tempo e Espaço")
    const h1 = document.querySelector('h1');
    let materia = '', titulo = '';
    if (h1) {
      materia = txt(h1).split('\n')[0];
      let prox = h1.nextElementSibling;
      while (prox && !txt(prox)) prox = prox.nextElementSibling;
      if (!prox) { const pai = h1.parentElement; const ls = linhas(pai); titulo = ls[ls.indexOf(materia) + 1] || ''; }
      else titulo = linhas(prox)[0] || '';
    }
    if (!titulo || titulo.length > 150) { titulo = materia; materia = ''; }
    // o título que o site mostra logo ACIMA do vídeo é o mais confiável (o da aba é genérico)
    const acima = tituloAcimaDoPlayer();
    const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const candidatos = [...new Set([acima, titulo, document.title].map((x) => (x || '').trim()).filter((x) => x && x.length <= 150))];
    if (acima && norm(acima) !== norm(materia)) titulo = acima;
    return { materia: materia.slice(0, 80), titulo: (titulo || document.title).slice(0, 150), titulos: candidatos.slice(0, 5) };
  }

  // Texto logo acima do player (vídeo ou iframe do vídeo): pega o mais perto, preferindo letra maior.
  function tituloAcimaDoPlayer() {
    const players = [...document.querySelectorAll('video, iframe, [class*=player i], [id*=player i]')]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter((p) => p.r.width * p.r.height > 40000 && getComputedStyle(p.el).visibility !== 'hidden');
    if (!players.length) return '';
    const p = players.sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
    // o contêiner do player (às vezes o player é só uma parte da caixa preta)
    let topo = p.r.top;
    for (const q of players) if (q.el.contains(p.el) && q.r.top < topo && p.r.top - q.r.top < 120) topo = q.r.top;
    const RUIDO = /^(voltar|anterior|pr[oó]xim[ao]|marcar|conclu|assistir|play|pause|compartilhar|menu|in[ií]cio|home|\d+[:/]\d+|\d+%|semana\s*\d+)$/i;
    let melhor = null;
    for (const el of document.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,span,div,strong,b,a,label')) {
      // só elementos com texto próprio (não a soma dos filhos)
      const proprio = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
      if (proprio.length < 4 || proprio.length > 150 || RUIDO.test(proprio)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const gap = topo - r.bottom;
      if (gap < -4 || gap > 260) continue;
      if (r.right < p.r.left - 20 || r.left > p.r.right + 20) continue; // tem que estar em cima do vídeo
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none') continue;
      const fonte = parseFloat(st.fontSize) || 14;
      const nota = gap - fonte * 4 - (/^H[1-6]$/.test(el.tagName) ? 30 : 0) - (+st.fontWeight >= 600 ? 15 : 0);
      if (!melhor || nota < melhor.nota) melhor = { nota, texto: proprio };
    }
    return melhor ? melhor.texto : '';
  }

  function lerLinks(area) {
    const links = [...(area || document).querySelectorAll('a[href], [data-href], [data-url], [download]')];
    const vistos = new Set();
    const itens = [];
    for (const a of links) {
      const href = a.href || a.dataset.href || a.dataset.url;
      if (!href || /^javascript:|^mailto:/i.test(href) || href.split('#')[0] === location.href.split('#')[0]) continue;
      let rotulo = [txt(a), a.title, a.getAttribute('aria-label'), a.getAttribute('download')].filter(Boolean).join(' ');
      if (!tipoMaterial(rotulo)) {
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
    return itens;
  }

  function areaMateriais() {
    for (const [el, p] of elementosComTexto(80)) {
      if (/materia(l|is)\s*(complementar(es)?|de\s*apoio|da\s*aula)|anexos?$|downloads?$|arquivos?\s*(da\s*aula)?$/i.test(p)) {
        // sobe até o quadro dos materiais, sem chegar ao resto da aula (título, abas do vídeo, player)
        let c = el;
        for (let i = 0; i < 5 && c.parentElement; i++) {
          const pai = c.parentElement;
          if (pai === document.body || pai.querySelector('h1,video,iframe') || /aula\s*em\s*v[ií]deo|anota[cç][oõ]es/i.test(txt(pai))) break;
          c = pai;
          if (linhas(c).length >= 2) break;
        }
        return c;
      }
    }
    return null;
  }

  // título "Materiais complementares" e os elementos em volta que podem abrir/fechar a sanfona (do mais provável ao menos)
  function cabecalhosMateriais() {
    const tit = elementosComTexto(60).filter(([, p]) => /^materia(l|is)\s*(complementar(es)?|de\s*apoio|da\s*aula)$/i.test(p)).map(([el]) => el);
    const out = [];
    for (const t of tit) {
      const clic = t.closest('button,[role=button],summary,[aria-expanded],[aria-controls],[data-state]');
      if (clic) out.push(clic);
      // ícone de seta (svg) ao lado do título
      const linha = t.parentElement;
      linha?.querySelectorAll('svg,button,[role=button]').forEach((x) => out.push(x.closest('button,[role=button]') || x));
      for (let e = t, i = 0; e && i < 3; e = e.parentElement, i++) out.push(e);
    }
    return [...new Set(out)].filter((e) => e && e !== document.body);
  }

  // clique "de verdade" (alguns sites só reagem a pointerdown/mousedown, não ao .click())
  function cliqueReal(el) {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    try { el.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerType: 'mouse', isPrimary: true })); } catch {}
    el.dispatchEvent(new MouseEvent('mousedown', o));
    try { el.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true })); } catch {}
    el.dispatchEvent(new MouseEvent('mouseup', o));
    if (typeof el.click === 'function') el.click(); else el.dispatchEvent(new MouseEvent('click', o)); // <svg> não tem .click()
  }

  // abas em cima do vídeo: não são arquivos (QUESTÕES leva ao banco de questões do site)
  const ABAS_DA_AULA = /^(aula\s*em\s*v[ií]deo|quest[õo]es|v[ií]deo)$/i;

  // botões que abrem o arquivo num visualizador (Prodez: "Apresentação", "Exercícios" e a aba "MAPA MENTAL")
  function gatilhosMateriais(area) {
    const out = [];
    const vistos = new Set();
    const add = (el, tipo, nome) => {
      const alvo = el.closest('a,button,[role=button],[role=tab],li') || el;
      if (vistos.has(alvo)) return; vistos.add(alvo); out.push({ el: alvo, tipo, nome });
    };
    if (area) for (const [el, p] of elementosComTexto(80)) {
      if (area.contains(el) && !/materia(l|is)\s*complementar/i.test(p) && !ABAS_DA_AULA.test(p) && tipoMaterial(p)) add(el, tipoMaterial(p), p);
    }
    for (const [el, p] of elementosComTexto(30)) if (/^mapas?\s*menta(l|is)$/i.test(p) && !(area && area.contains(el))) add(el, 'Mapa mental', 'Mapa mental');
    return out;
  }

  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const recursos = () => performance.getEntriesByType('resource').map((e) => e.name);
  // pega só o que entrou depois de "antes" (pelo contador, não pelo nome: o mesmo arquivo pode ser aberto de novo)
  const totalMain = () => +(document.documentElement.dataset.estudosTotal || 0);
  const novosMain = (antes) => { const l = capturadosMain(); const n = totalMain() - antes; return n > 0 ? l.slice(-Math.min(n, l.length)) : []; };
  const capturadosMain = () => { try { return JSON.parse(document.documentElement.dataset.estudosUrls || '[]'); } catch { return []; } };

  function urlsNoVisualizador() {
    const urls = [];
    document.querySelectorAll('iframe[src],embed[src],object[data],a[download][href],a[href]').forEach((e) => {
      const u = e.src || e.data || e.href;
      if (u && (e.tagName !== 'A' || e.hasAttribute('download') || RE_ARQUIVO.test(u)) && !/^javascript:/i.test(u) && visivel(e)) urls.push(u);
    });
    return urls;
  }

  function fecharVisualizador() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    const fechar = [...document.querySelectorAll('button,[role=button],[aria-label],[title]')].filter(visivel)
      .find((b) => /fechar|close/i.test([b.getAttribute('aria-label'), b.title, b.className?.baseVal ?? b.className, txt(b)].join(' ')) || /^[×✕x]$/i.test(txt(b)));
    fechar?.click();
  }

  const bytesMain = () => +(document.documentElement.dataset.estudosBytes || 0);

  async function lerMateriais(opc = {}) {
    let area = areaMateriais();
    const itens = lerLinks(area);
    const aula = dadosDaAula();
    const janelas = [];
    if (opc.clicar) {
      let gats = gatilhosMateriais(area);
      // "Materiais complementares" fechado (sanfona): abre para aparecerem Apresentação / Exercícios
      if (!gats.some((g) => g.tipo !== 'Mapa mental')) {
        // tenta o próprio título e depois quem está em volta dele (cabeçalho, botão da sanfona), até aparecerem os itens
        for (const alvo of cabecalhosMateriais()) {
          if (alvo.getAttribute('aria-expanded') === 'true') continue;
          cliqueReal(alvo);
          for (let t = 0; t < 5; t++) {
            await espera(400);
            area = areaMateriais(); gats = gatilhosMateriais(area);
            if (gats.some((g) => g.tipo !== 'Mapa mental')) break;
          }
          if (gats.some((g) => g.tipo !== 'Mapa mental')) break;
        }
        lerLinks(area).forEach((x) => { if (!itens.some((y) => y.url === x.url)) itens.push(x); });
      }
      for (const [k, g] of gats.entries()) {
        performance.setResourceTimingBufferSize?.(5000);
        const antesRec = recursos().length;
        const antesMain = totalMain();
        const antesBytes = bytesMain();
        const antesViz = new Set(urlsNoVisualizador());
        const t0 = Date.now();
        document.documentElement.dataset.estudosCaptura = '1';
        cliqueReal(g.el);
        let achadas = [];
        let bytes = false;
        let abriuAba = false;
        for (let t = 0; t < 20 && !achadas.length && !bytes && !abriuAba; t++) {
          await espera(t < 6 ? 250 : 500);
          abriuAba = +(document.documentElement.dataset.estudosAbaNova || 0) >= t0; // abriu outra aba ou começou um download: o fundo cuida
          // o site tentou abrir um visualizador (window.open bloqueado durante a leitura): já temos o endereço
          if (t >= 3 && novosMain(antesMain).some((u) => /^https?:/.test(u) && !RE_URL_LIXO.test(u) && u !== location.href)) abriuAba = true;
          bytes = bytesMain() > antesBytes;
          const novas = [...novosMain(antesMain),
            ...urlsNoVisualizador().filter((u) => !antesViz.has(u)),
            ...recursos().slice(antesRec)];
          achadas = [...new Set(novas)].filter((u) => (RE_URL_ARQUIVO.test(u) || /^blob:/.test(u)) && !RE_URL_LIXO.test(u) && u !== location.href);
        }
        // espera mais: o PDF termina de baixar depois do visualizador abrir / mapa pode ter várias imagens
        await espera(abriuAba ? 300 : achadas.length || bytes ? 1500 : 800);
        achadas = [...new Set([...achadas, ...recursos().slice(antesRec).filter((u) => RE_URL_ARQUIVO.test(u) && !RE_URL_LIXO.test(u))])].filter((u) => !/^blob:/.test(u));
        delete document.documentElement.dataset.estudosCaptura;
        janelas.push({ k, tipo: g.tipo, nome: g.nome, t0, t1: Date.now() });
        const pdfs = achadas.filter((u) => /pdf/i.test(u));
        const escolhidas = pdfs.length ? pdfs.slice(0, 3) : achadas.slice(0, 30);
        escolhidas.forEach((u, n) => {
          if (itens.some((x) => x.url === u)) return;
          itens.push({ url: u, tipo: g.tipo, janela: k, nome: `${g.tipo} - ${aula.titulo}${escolhidas.length > 1 ? ` (${n + 1})` : ''}` });
        });
        // o site tentou abrir outra aba/página (visualizador): guardamos o endereço para abrir escondido depois
        const paginas = escolhidas.length || bytes ? [] : [...new Set(novosMain(antesMain))].filter((u) => /^https?:/.test(u) && !RE_URL_LIXO.test(u) && u !== location.href);
        paginas.slice(0, 2).forEach((u) => itens.push({ url: u, tipo: g.tipo, janela: k, pagina: true, nome: `${g.tipo} - ${aula.titulo}` }));
        if (!escolhidas.length && !paginas.length) itens.push({ url: '', tipo: g.tipo, nome: g.nome, falhou: true, janela: k });
        if (g.tipo === 'Mapa mental' || document.querySelector('[role=dialog],.modal.show,.modal-open,[aria-modal=true]')) { fecharVisualizador(); await espera(700); }
      }
    }
    return { itens, janelas, titulo: aula.titulo, titulos: aula.titulos, materia: aula.materia, aula_url: location.href, curso_url: cursoBase(), achouArea: !!area };
  }

  function clicarProximaAula() {
    const b = elementosComTexto(30).find(([el, p]) => /^pr[oó]xim[ao]$/i.test(p) && visivel(el));
    if (!b) return false;
    (b[0].closest('a,button,[role=button]') || b[0]).click();
    return true;
  }

  // relatório da estrutura da página para ajustar a leitura (não inclui senhas nem cookies)
  function diagnostico() {
    const nos = [];
    const andar = (el, prof) => {
      if (nos.length > 5000 || prof > 30) return;
      for (const c of el.children) {
        if (/^(SCRIPT|STYLE|NOSCRIPT|svg|path)$/i.test(c.tagName) || !visivel(c)) continue;
        const cls = (c.className?.baseVal ?? c.className ?? '').toString().split(/\s+/).filter(Boolean).slice(0, 4).join('.');
        const p = proprioTexto(c).slice(0, 100);
        const extra = ['href', 'src', 'role', 'aria-label', 'title', 'type', 'download'].map((a) => c.getAttribute(a) ? `${a}=${c.getAttribute(a).slice(0, 150)}` : '').filter(Boolean);
        if (c.type === 'checkbox') extra.push('checked=' + c.checked);
        if (c.tagName === 'INPUT' && c.type === 'password') continue;
        nos.push('  '.repeat(prof) + c.tagName.toLowerCase() + (c.id ? '#' + c.id : '') + (cls ? '.' + cls : '') + (extra.length ? ' [' + extra.join(' ') + ']' : '') + (p ? ' "' + p + '"' : ''));
        andar(c, prof + 1);
      }
    };
    andar(document.body, 0);
    return { url: location.href, titulo: document.title, quando: new Date().toISOString(), recursos: recursos().filter((u) => !RE_URL_LIXO.test(u)).slice(-200), capturados: capturadosMain(), arvore: nos.join('\n') };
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


  // ---------- flashcards da própria plataforma (janela "Flashcards" do Prodez) ----------
  const RE_VER = /^(ver|mostrar|exibir)\s+(a\s+)?resposta|^virar(\s+card)?$|^revelar/i;
  const RE_CONT = /^\s*\d+\s*\/\s*\d+\s*$/;
  function modalFlashcard() {
    const botoes = [...document.querySelectorAll('button,[role=button],a')].filter(visivel);
    const ver = botoes.find((x) => RE_VER.test(txt(x).trim()));
    let m = ver || [...document.querySelectorAll('[role=dialog],[aria-modal=true],.modal')].filter(visivel).find((d) => linhas(d).some((l) => RE_CONT.test(l)));
    if (!m) return null;
    while (m.parentElement && m.parentElement !== document.body) {
      if (m.matches('[role=dialog],[aria-modal=true],.modal-content') || (linhas(m).some((l) => RE_CONT.test(l)) && linhas(m).length >= 3)) break;
      m = m.parentElement;
    }
    return { m, ver };
  }
  function opcoesFlashcard(m) {
    const vistos = new Set();
    const out = [];
    for (const i of m.querySelectorAll('input[type=radio],input[type=checkbox],[role=radio],[role=option]')) {
      const c = i.closest('label,li,[role=radio],[role=option]') || i.parentElement;
      if (!c || vistos.has(c)) continue;
      vistos.add(c);
      const t = txt(c).replace(/\s+/g, ' ').trim();
      if (t) out.push({ el: c, input: i, texto: t });
    }
    return out;
  }
  function pareceCorreta(el) {
    for (let e = el, n = 0; e && n < 3; e = e.parentElement, n++) {
      const cls = [e.className?.baseVal ?? e.className, e.getAttribute('data-state'), e.getAttribute('aria-label')].join(' ');
      if (/correct|corret|certa|acert|success|right|green|verde/i.test(cls) && !/incorrect|incorret|errad|wrong|danger|error/i.test(cls)) return true;
      const st = getComputedStyle(e);
      for (const cor of [st.backgroundColor, st.borderColor, st.color]) {
        const m = cor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        if (m && +m[2] > +m[1] + 50 && +m[2] > +m[3] + 20 && +m[2] > 100) return true;
      }
    }
    return /[✓✔]/.test(txt(el));
  }
  function textoBotoes(m) { return new Set([...m.querySelectorAll('button,[role=button]')].map((b) => txt(b).trim()).filter(Boolean)); }
  async function lerFlashcard() {
    const mf = modalFlashcard();
    if (!mf) return null;
    const { m } = mf;
    const ls = linhas(m).map((l) => l.trim()).filter(Boolean);
    const cont = ls.find((l) => RE_CONT.test(l)) || '';
    const [pos, total] = cont ? cont.split('/').map((n) => +n) : [0, 0];
    const ops = opcoesFlashcard(m);
    const btn = textoBotoes(m);
    const assunto = ls.find((l) => l.length > 4 && l.length < 160 && l === l.toUpperCase() && /[A-ZÁ-Ú]{3}/.test(l) && !btn.has(l)) || '';
    const opTxt = new Set(ops.flatMap((o) => linhas(o.el).map((l) => l.trim())));
    const pergunta = ls.filter((l) => l !== assunto && l !== cont && !btn.has(l) && !opTxt.has(l) && !/^[×✕x]$/i.test(l)).join('\n');
    const antes = new Set(ls);
    // vira o card
    if (mf.ver) { mf.ver.click(); await espera(800); }
    const m2 = modalFlashcard()?.m || m;
    const novas = linhas(m2).map((l) => l.trim()).filter((l) => l && !antes.has(l) && !RE_VER.test(l) && !RE_CONT.test(l));
    const ops2 = opcoesFlashcard(m2);
    const certas = ops2.filter((o) => pareceCorreta(o.el)).map((o) => o.texto);
    // separa o assunto (MAIÚSCULAS) da matéria: "DIREITO CONSTITUCIONAL - PODER JUDICIÁRIO" → matéria "Direito Constitucional"
    const cap = (t) => t.toLowerCase().replace(/(^|\s)(\p{L})/gu, (a, b, c) => b + c.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E|Em|A|O)\b/g, (x) => x.toLowerCase());
    const materia = assunto ? cap(assunto.split(/\s+[-–—|:]\s+/)[0]).slice(0, 80) : '';
    const topico = assunto.includes(' - ') ? assunto.split(/\s+[-–—]\s+/).slice(1).join(' - ') : '';
    return { pos, total, assunto, materia, topico, pergunta, opcoes: ops.map((o) => o.texto), certas, resposta: novas.join('\n') };
  }
  async function proximoFlashcard() {
    const mf = modalFlashcard();
    if (!mf) return false;
    const { m } = mf;
    const antes = txt(m);
    const bs = [...m.querySelectorAll('button,[role=button],a')].filter(visivel);
    const rot = (b) => [txt(b), b.getAttribute('aria-label'), b.title].join(' ');
    let prox = bs.find((b) => /pr[oó]xim|next|avan[cç]|seguinte/i.test(rot(b)) && !/anterior|prev/i.test(rot(b)))
      || bs.find((b) => /^[→›>»⟶➜➔]$/.test(txt(b).trim()));
    if (!prox) {
      // botão só com ícone (seta), que não é o "Ver resposta" nem o fechar: o mais à direita
      const icones = bs.filter((b) => !txt(b).trim() && !/fechar|close/i.test(rot(b) + (b.className?.baseVal ?? b.className)) && !RE_VER.test(txt(b)));
      icones.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
      prox = icones.find((b) => b.getBoundingClientRect().top > m.getBoundingClientRect().top + 30) || icones[0];
    }
    if (!prox) return false;
    prox.click();
    for (let i = 0; i < 25; i++) { await espera(250); const mm = modalFlashcard()?.m; if (mm && txt(mm) !== antes) { await espera(300); return true; } }
    return false;
  }

  // ---------- MODO ANÁLISE: você estuda os flashcards no site e a extensão vai anotando ----------
  // Não clica em nada: só observa o card aberto, a alternativa que você escolheu, a resposta e se acertou.
  const RE_ACERTEI = /^(acertei|lembrei|sabia|f[aá]cil|bom|certo|eu sabia|consegui)\b/i;
  const RE_ERREI = /^(errei|n[aã]o (lembrei|sabia)|esqueci|dif[ií]cil|de novo|novamente|errado|revisar)\b/i;
  const obs = { ligado: false, atual: null, enviados: 0, selo: null, timer: null, mo: null };
  function fotoCard() {
    const mf = modalFlashcard();
    if (!mf) return null;
    const { m } = mf;
    const ls = linhas(m).map((l) => l.trim()).filter(Boolean);
    const cont = ls.find((l) => RE_CONT.test(l)) || '';
    const ops = opcoesFlashcard(m);
    const btn = textoBotoes(m);
    const assunto = ls.find((l) => l.length > 4 && l.length < 160 && l === l.toUpperCase() && /[A-ZÁ-Ú]{3}/.test(l) && !btn.has(l)) || '';
    const opTxt = new Set(ops.flatMap((o) => linhas(o.el).map((l) => l.trim())));
    const pergunta = ls.filter((l) => l !== assunto && l !== cont && !btn.has(l) && !opTxt.has(l) && !/^[×✕x]$/i.test(l) && !RE_VER.test(l)).join('\n');
    return { m, ver: mf.ver, ls, cont, assunto, pergunta, ops };
  }
  function cardNovo(f) {
    const cap = (t) => t.toLowerCase().replace(/(^|\s)(\p{L})/gu, (a, b, c) => b + c.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E|Em|A|O)\b/g, (x) => x.toLowerCase());
    return {
      chave: f.cont + '|' + f.pergunta.slice(0, 200), pergunta: f.pergunta, assunto: f.assunto,
      materia: f.assunto ? cap(f.assunto.split(/\s+[-–—|:]\s+/)[0]).slice(0, 80) : '',
      topico: f.assunto.includes(' - ') ? f.assunto.split(/\s+[-–—]\s+/).slice(1).join(' - ') : '',
      opcoes: f.ops.map((o) => o.texto), antes: new Set(f.ls), t0: Date.now(),
      escolhida: '', certas: [], resposta: '', revelado: false, acertou: null, enviado: false,
    };
  }
  function seloAnalise(txtSelo) {
    if (!obs.selo) {
      obs.selo = document.createElement('div');
      obs.selo.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;background:linear-gradient(135deg,#4c6ef5,#7048e8);color:#fff;font:600 12px system-ui;padding:8px 12px;border-radius:999px;box-shadow:0 6px 20px rgba(0,0,0,.25);pointer-events:none;transition:transform .2s';
      document.documentElement.appendChild(obs.selo);
    }
    obs.selo.textContent = txtSelo;
    obs.selo.style.transform = 'scale(1.08)';
    setTimeout(() => { if (obs.selo) obs.selo.style.transform = ''; }, 250);
  }
  function lerResposta() {
    const a = obs.atual;
    const f = fotoCard();
    if (!a || !f) return;
    const certas = f.ops.filter((o) => pareceCorreta(o.el)).map((o) => o.texto);
    if (certas.length) a.certas = certas;
    const novas = f.ls.filter((l) => !a.antes.has(l) && !RE_VER.test(l) && !RE_CONT.test(l) && !RE_ACERTEI.test(l) && !RE_ERREI.test(l));
    if (novas.length) { a.resposta = novas.join('\n'); a.revelado = true; }
    if (a.escolhida && a.certas.length) a.acertou = a.certas.some((c) => c === a.escolhida || c.includes(a.escolhida) || a.escolhida.includes(c));
  }
  function enviarAtual(motivo) {
    const a = obs.atual;
    if (!a || a.enviado || !a.pergunta) return;
    if (!a.revelado && !a.escolhida && a.acertou == null) return; // só passou pelo card sem responder
    a.enviado = true;
    const dados = { materia: a.materia, assunto: a.assunto, topico: a.topico, pergunta: a.pergunta, opcoes: a.opcoes, escolhida: a.escolhida, certas: a.certas, resposta: a.resposta, acertou: a.acertou, segundos: Math.round((Date.now() - a.t0) / 1000), motivo };
    chrome.runtime.sendMessage({ tipo: 'fcObservado', dados }, () => void chrome.runtime.lastError);
    obs.enviados++;
    seloAnalise(`🔬 Análise ligada · ${obs.enviados} card${obs.enviados > 1 ? 's' : ''} ${a.acertou === true ? '✔' : a.acertou === false ? '✘' : '👁'}`);
  }
  function verificarCard() {
    const f = fotoCard();
    if (!f) { enviarAtual('fechou'); return; } // fechou a janela de flashcards: guarda o último
    if (!f.pergunta) return;
    const chave = f.cont + '|' + f.pergunta.slice(0, 200);
    if (obs.atual && obs.atual.chave === chave) return;
    // depois de "ver resposta" o texto muda mas o card é o mesmo: a pergunta antiga continua no começo
    if (obs.atual && f.pergunta.startsWith(obs.atual.pergunta) && f.cont === obs.atual.chave.split('|')[0]) {
      if (!obs.atual.enviado) lerResposta();
      return;
    }
    // mudou de card: guarda o anterior (se você respondeu) e começa o novo
    enviarAtual('troca');
    obs.atual = cardNovo(f);
  }
  function aoClicar(e) {
    if (!obs.ligado || !e.isTrusted) return; // cliques da importação automática não contam
    const f = fotoCard();
    if (!f || !f.m.contains(e.target)) return;
    if (!obs.atual) obs.atual = cardNovo(f);
    const a = obs.atual;
    const op = f.ops.find((o) => o.el.contains(e.target) || o.input === e.target);
    const b = e.target.closest('button,[role=button],a');
    const rot = b ? txt(b).trim() : '';
    if (op) { a.escolhida = op.texto; setTimeout(lerResposta, 700); setTimeout(lerResposta, 1500); }
    else if (rot && RE_VER.test(rot)) { setTimeout(lerResposta, 700); setTimeout(lerResposta, 1500); }
    else if (rot && (RE_ACERTEI.test(rot) || RE_ERREI.test(rot))) {
      lerResposta();
      if (a.acertou == null || !a.escolhida) a.acertou = RE_ACERTEI.test(rot);
      a.revelado = true;
      enviarAtual('autoavaliacao');
    } else if (b && /pr[oó]xim|next|avan[cç]|seguinte|^[→›>»]$/i.test(rot + ' ' + (b.getAttribute('aria-label') || ''))) {
      lerResposta(); enviarAtual('proximo');
    }
  }
  function observarFlashcards(ligar = true) {
    if (ligar && !obs.ligado) {
      obs.ligado = true;
      document.addEventListener('click', aoClicar, true);
      let agendado = false;
      obs.mo = new MutationObserver(() => { if (agendado) return; agendado = true; setTimeout(() => { agendado = false; try { verificarCard(); } catch {} }, 400); });
      obs.mo.observe(document.body, { childList: true, subtree: true, characterData: true });
      verificarCard();
      seloAnalise('🔬 Análise ligada · estude normalmente');
    } else if (!ligar && obs.ligado) {
      lerResposta(); enviarAtual('desligou');
      obs.ligado = false;
      document.removeEventListener('click', aoClicar, true);
      obs.mo?.disconnect();
      obs.selo?.remove(); obs.selo = null;
    }
    return { ligado: obs.ligado, enviados: obs.enviados };
  }

  // lembra o card da aula que você clicou no cronograma: se o título da página da aula for diferente,
  // o gravador e o "Baixar materiais" ainda sabem qual aula é
  let apCache = null;
  aprendidos().then((x) => { apCache = x; }).catch(() => {});
  if (!window.__estudosClique) document.addEventListener('click', (ev) => {
    try {
      if (!apCache || !/^https?:/.test(location.href)) return;
      const card = cardsDeAula(apCache).find((c) => c.contains(ev.target));
      if (!card) return;
      const p = partesDaAula(card);
      if (p.titulo) chrome.storage.local.set({ aulaClicada: { titulo: p.titulo, materia: p.materia || '', t: Date.now(), host: location.host } });
    } catch {}
  }, true);
  window.__estudosClique = true;

  window.__estudos = { cursoInfo, lerPainel, lerCronograma, lerTodasSemanas, listarModulos, clicarModulo, clicarAula, lerMateriais, clicarProximaAula, diagnostico, ensinar, baixarAqui, lerFlashcard, proximoFlashcard, observarFlashcards };
})();

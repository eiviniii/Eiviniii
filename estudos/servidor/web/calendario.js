// ======================= CALENDÁRIO (v1.7) =======================
// O Diário vira calendário: cada dia mostra as matérias planejadas do cronograma, as datas do edital
// (inscrição, prova, TAF…) e as revisões, além do que foi estudado. E os botões do Google Agenda / celular ficam à vista.

const ICS_TUDO = '/api/agenda.ics?edital=todos&plano=1&revisoes=1&lembrete=2';
const iconeEv = (g) => ({ edital: '📋', plano: '📚', revisao: '🔁' }[g] || '•');

function barraGoogle() {
  return `<div class="card cal-google"><div class="linha" style="justify-content:space-between;gap:10px">
    <div><b>📲 Levar para o Google Agenda / Samsung / celular</b><div class="dica">Aulas do cronograma, datas do edital (inscrição, prova, TAF) e revisões.</div></div>
    <span class="linha" style="flex:none">
      <a class="btn pri" href="${ICS_TUDO}" title="Arquivo .ics com tudo: importe no Google Agenda ou abra no celular">📥 Exportar tudo (.ics)</a>
      <a class="btn" href="#/config/google" title="Liga a sincronização automática com a sua conta Google">🔗 Ligar Google Agenda automático</a>
      <a class="btn" href="#/agenda">⚙️ Mais opções</a></span></div>
    <details class="dica" style="margin-top:6px"><summary>Como colocar no celular</summary>
      <ol><li><b>Google Agenda (recomendado):</b> clique em <b>🔗 Ligar Google Agenda automático</b>. Tudo vai sozinho para a agenda “Estudos (pendrive)” e se atualiza quando o cronograma muda.</li>
      <li><b>Samsung Calendar:</b> se o seu Google já está no celular, a agenda aparece lá também (Calendário Samsung → ☰ → ⚙️ → Gerenciar agendas → marque “Estudos (pendrive)”).</li>
      <li><b>Sem conectar a conta:</b> clique em <b>📥 Exportar tudo</b>, mande o arquivo para o celular (WhatsApp/e-mail) e toque nele para importar; ou no computador: <a href="${IMPORTAR_GOOGLE}" target="_blank">Google Agenda → Configurações → Importar</a>.</li></ol></details></div>`;
}

const _diarioOrig = rotas.diario;
rotas.diario = async (data) => {
  await _diarioOrig(data);
  const hojeStr = new Date().toLocaleDateString('sv');
  data = data || hojeStr;
  let evs = [];
  try { evs = await api('agenda/eventos?edital=todos&plano=1&revisoes=1'); } catch {}
  const porDia = {};
  evs.forEach((e) => (porDia[e.data] ??= []).push(e));

  const h1 = app.querySelector('h1');
  if (h1) { h1.textContent = '📅 Calendário de estudos'; h1.insertAdjacentHTML('afterend', barraGoogle()); }

  // marcas em cada dia do mês: matérias planejadas, datas do edital e revisões
  app.querySelectorAll('.cal .d').forEach((c) => {
    const ds = (c.getAttribute('onclick') || '').match(/\d{4}-\d{2}-\d{2}/)?.[0];
    const l = porDia[ds];
    c.innerHTML = `<span class="cal-n">${c.textContent}</span>`;
    if (!l) return;
    const mats = l.filter((e) => e.grupo === 'plano').flatMap((e) => (e.descricao || '').split('\n').map((x) => x.replace(/^•\s*/, '').split(' — ')[0])).filter(Boolean);
    const unicas = [...new Set(mats)];
    const ed = l.filter((e) => e.grupo === 'edital');
    c.classList.add('tem-ev');
    if (ed.length) c.classList.add('ev-edital');
    c.title = l.map((e) => e.titulo + (e.descricao ? '\n' + e.descricao : '')).join('\n\n');
    c.insertAdjacentHTML('beforeend', `<span class="cal-ev">${ed.length ? '📋' : ''}${l.some((e) => e.grupo === 'revisao') ? '🔁' : ''}${unicas.slice(0, 2).map((m) => `<i>${esc(m.split(/\s+/)[0].slice(0, 9))}</i>`).join('')}${unicas.length > 2 ? `<i>+${unicas.length - 2}</i>` : ''}</span>`);
  });

  // painel do dia: o que estava planejado
  const l = porDia[data] || [];
  const card = app.querySelectorAll('.duas .card')[1];
  const h2 = card?.querySelector('h2');
  if (h2) {
    const plano = l.filter((e) => e.grupo === 'plano'), ed = l.filter((e) => e.grupo === 'edital'), rev = l.filter((e) => e.grupo === 'revisao');
    const linhasDe = (e) => (e.descricao || '').split('\n').filter((x) => x.startsWith('•')).map((x) => x.replace(/^•\s*/, ''));
    const bloco = (ed.length ? `<div class="cal-dia edital">${ed.map((e) => `<div>📋 <b>${esc(e.titulo.replace(/^📋\s*/, ''))}</b> <a class="btn peq" target="_blank" href="${esc(e.google)}">＋ Google</a></div>`).join('')}</div>` : '')
      + (plano.length ? `<div class="cal-dia plano"><h3>📚 Planejado para este dia</h3>${plano.map((e) => `<div class="dica">${esc(e.titulo.replace(/^📚\s*/, ''))}</div><ul>${linhasDe(e).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}</div>` : '')
      + (rev.length ? `<div class="cal-dia revisao"><h3>🔁 Revisões do dia</h3><ul>${rev.flatMap(linhasDe).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '')
      + (!l.length && data >= hojeStr ? '<p class="dica">Nada planejado para este dia. Capture o cronograma do curso pela extensão para as matérias aparecerem aqui.</p>' : '');
    h2.insertAdjacentHTML('afterend', bloco);
  }
  // legenda
  app.querySelector('.cal')?.insertAdjacentHTML('afterend', '<p class="dica" style="margin-top:8px">📋 data do edital · 🔁 revisão · abreviação = matérias planejadas · verde = dias em que você estudou. Passe o mouse num dia para ver tudo.</p>');
};

// botão no painel e no edital para achar fácil
const _painelCal = rotas.painel;
rotas.painel = async () => {
  await _painelCal();
  if (!app.querySelector('#atalhoAgenda')) app.querySelector('h1')?.insertAdjacentHTML('afterend', `<p class="linha" id="atalhoAgenda"><a class="btn peq" href="#/diario">📅 Calendário</a><a class="btn peq" href="${ICS_TUDO}">📥 Exportar para Google/celular</a><a class="btn peq" href="#/config/google">🔗 Google Agenda automático</a></p>`);
};

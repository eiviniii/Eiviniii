// Extrai o texto de um PDF com o pdf.js (o mesmo leitor do Firefox), remontando as linhas pela posição.
export async function textoDoPDF(pdfjs, dados) {
  const doc = await pdfjs.getDocument({ data: dados, isEvalSupported: false }).promise;
  const paginas = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const { items } = await pg.getTextContent();
    let linhas = [], atual = '', y = null, fimX = null;
    for (const it of items) {
      if (!('str' in it)) continue;
      const iy = it.transform[5], ix = it.transform[4], alt = Math.abs(it.transform[3]) || 10;
      if (y !== null && Math.abs(iy - y) > alt * 0.5) { linhas.push(atual); atual = ''; fimX = null; }
      else if (fimX !== null && ix - fimX > alt * 0.25 && !atual.endsWith(' ') && !it.str.startsWith(' ')) atual += ' ';
      atual += it.str;
      y = iy; fimX = ix + it.width;
      if (it.hasEOL) { linhas.push(atual); atual = ''; y = null; fimX = null; }
    }
    if (atual) linhas.push(atual);
    paginas.push(linhas.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'));
    pg.cleanup();
  }
  await doc.destroy();
  return paginas.join('\n\n');
}

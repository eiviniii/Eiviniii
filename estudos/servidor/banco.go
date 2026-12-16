package main

import (
	"database/sql"

	_ "modernc.org/sqlite"
)

const esquema = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT);

-- uma linha por dia: a última leitura do painel da plataforma naquele dia
CREATE TABLE IF NOT EXISTS painel (
  data TEXT PRIMARY KEY,
  tempo_hoje_min INTEGER, tempo_total_min INTEGER, sequencia INTEGER,
  questoes INTEGER, acertos INTEGER, erros INTEGER,
  capturado_em TEXT
);
CREATE TABLE IF NOT EXISTS desempenho_materia (
  data TEXT, materia TEXT, percentual REAL, acertos INTEGER, erros INTEGER,
  PRIMARY KEY (data, materia)
);
CREATE TABLE IF NOT EXISTS topicos_erro (
  data TEXT, materia TEXT, topico TEXT, erros INTEGER, percentual REAL,
  PRIMARY KEY (data, materia, topico)
);

CREATE TABLE IF NOT EXISTS cursos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL, url TEXT UNIQUE, criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS aulas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  curso_id INTEGER REFERENCES cursos(id) ON DELETE CASCADE,
  semana INTEGER, dia TEXT, ordem INTEGER,
  materia TEXT, professor TEXT, titulo TEXT, url TEXT,
  estudada_em TEXT,
  UNIQUE (curso_id, semana, dia, titulo)
);
CREATE INDEX IF NOT EXISTS aulas_url ON aulas(url);

CREATE TABLE IF NOT EXISTS arquivos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aula_id INTEGER REFERENCES aulas(id) ON DELETE SET NULL,
  materia TEXT, tipo TEXT, nome TEXT, caminho TEXT, origem_url TEXT,
  sha256 TEXT UNIQUE, tamanho INTEGER,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE VIRTUAL TABLE IF NOT EXISTS arquivos_fts USING fts5(
  nome, materia, texto, tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aula_id INTEGER REFERENCES aulas(id) ON DELETE SET NULL,
  materia TEXT, titulo TEXT, caminho TEXT, tamanho INTEGER DEFAULT 0,
  finalizado INTEGER DEFAULT 0,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS questoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  arquivo_id INTEGER REFERENCES arquivos(id) ON DELETE CASCADE,
  materia TEXT, numero INTEGER, tipo TEXT, -- ME (múltipla escolha) ou CE (certo/errado)
  enunciado TEXT, alternativas TEXT, gabarito TEXT, comentario TEXT, origem TEXT,
  criado_em TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE (arquivo_id, numero)
);
CREATE TABLE IF NOT EXISTS respostas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  questao_id INTEGER REFERENCES questoes(id) ON DELETE CASCADE,
  resposta TEXT, correta INTEGER, em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS respostas_q ON respostas(questao_id);

CREATE TABLE IF NOT EXISTS editais (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT, caminho TEXT, texto TEXT, analise TEXT,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS anotacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aula_id INTEGER REFERENCES aulas(id) ON DELETE CASCADE,
  texto TEXT, criado_em TEXT DEFAULT (datetime('now','localtime'))
);
`

func abrirBanco(caminho string) (*sql.DB, error) {
	d, err := sql.Open("sqlite", caminho+"?_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	d.SetMaxOpenConns(1) // pendrive: uma conexão evita travas e é rápido o suficiente
	if _, err := d.Exec(esquema); err != nil {
		return nil, err
	}
	// migrações de versões antigas do banco
	var tem int
	d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('aulas') WHERE name='concluida'`).Scan(&tem)
	if tem == 0 {
		if _, err := d.Exec(`ALTER TABLE aulas ADD COLUMN concluida INTEGER DEFAULT 0`); err != nil {
			return nil, err
		}
	}
	for _, t := range []string{"arquivos", "editais"} {
		d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('` + t + `') WHERE name='texto_fonte'`).Scan(&tem)
		if tem == 0 {
			d.Exec(`ALTER TABLE ` + t + ` ADD COLUMN texto_fonte TEXT`)
		}
	}
	d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('topicos_erro') WHERE name='acertos'`).Scan(&tem)
	if tem == 0 {
		d.Exec(`ALTER TABLE topicos_erro ADD COLUMN acertos INTEGER`)
	}
	colunas := []struct{ tabela, coluna, tipo string }{
		{"arquivos", "origem", "TEXT"}, // 'meu' = material enviado por você (fora do Prodez)
		{"arquivos", "tags", "TEXT"},
		{"anotacoes", "titulo", "TEXT"},
		{"anotacoes", "materia", "TEXT"},
		{"anotacoes", "atualizado_em", "TEXT"},
		{"anotacoes", "fixada", "INTEGER DEFAULT 0"},
		{"aulas", "duracao_min", "INTEGER"},
		{"editais", "analise_local", "TEXT"},           // leitura automática do edital (sem IA)
		{"cursos", "cor", "TEXT"},                      // cor do curso (tema personalizado)
		{"aulas", "duracao_real", "INTEGER DEFAULT 0"}, // 1 = duração lida do vídeo da aula
		{"aulas", "visitada_em", "TEXT"},               // quando a extensão abriu a aula (duração + PDFs)
		{"cursos", "data_inicio", "TEXT"},              // segunda-feira da Semana 1 (para saber o que é de hoje)
		{"cursos", "min_por_aula", "INTEGER"},          // estimativa quando a aula não tem duração
		{"respostas", "tempo_seg", "INTEGER"},          // tempo para resolver a questão
	}
	for _, c := range colunas {
		d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('`+c.tabela+`') WHERE name=?`, c.coluna).Scan(&tem)
		if tem == 0 {
			if _, err := d.Exec(`ALTER TABLE ` + c.tabela + ` ADD COLUMN ` + c.coluna + ` ` + c.tipo); err != nil {
				return nil, err
			}
		}
	}
	if _, err := d.Exec(esquemaNovidades); err != nil {
		return nil, err
	}

	if _, err := d.Exec(esquemaExtras); err != nil {
		return nil, err
	}
	// v1.5 (depende das tabelas de esquemaExtras)
	d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('flashcards') WHERE name='assunto'`).Scan(&tem)
	if tem == 0 {
		if _, err := d.Exec(`ALTER TABLE flashcards ADD COLUMN assunto TEXT`); err != nil {
			return nil, err
		}
	}
	if _, err := d.Exec(esquemaV15 + esquemaGoogle + esquemaResumos); err != nil {
		return nil, err
	}
	// v1.7.4: resumo do dia (com a transcrição dos vídeos)
	if _, err := d.Exec(esquemaDia); err != nil {
		return nil, err
	}
	for _, c := range [][3]string{{"resumos", "dia", "TEXT"}, {"resumos", "usar_videos", "INTEGER DEFAULT 0"}, {"resumos", "etapa", "TEXT"}, {"aulas", "sem_material", "INTEGER DEFAULT 0"}} {
		d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('`+c[0]+`') WHERE name=?`, c[1]).Scan(&tem)
		if tem == 0 {
			if _, err := d.Exec(`ALTER TABLE ` + c[0] + ` ADD COLUMN ` + c[1] + ` ` + c[2]); err != nil {
				return nil, err
			}
		}
	}
	// v1.7.3: modelo de estilo que é um PDF de "Meus materiais" (aponta para o arquivo, sem copiar)
	d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('modelos_estilo') WHERE name='arquivo_id'`).Scan(&tem)
	if tem == 0 {
		if _, err := d.Exec(`ALTER TABLE modelos_estilo ADD COLUMN arquivo_id INTEGER`); err != nil {
			return nil, err
		}
	}
	return d, nil
}

// tabelas das funções de revisão (flashcards, revisões de aula, sessões do cronômetro)
const esquemaExtras = `
CREATE TABLE IF NOT EXISTS flashcards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  materia TEXT, frente TEXT NOT NULL, verso TEXT NOT NULL, origem TEXT,
  intervalo INTEGER DEFAULT 0, facilidade REAL DEFAULT 2.5, repeticoes INTEGER DEFAULT 0,
  proxima TEXT DEFAULT (date('now','localtime')), acertos INTEGER DEFAULT 0, erros INTEGER DEFAULT 0,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS flashcards_proxima ON flashcards(proxima);
CREATE TABLE IF NOT EXISTS revisoes (
  aula_id INTEGER REFERENCES aulas(id) ON DELETE CASCADE,
  etapa INTEGER, feita_em TEXT DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (aula_id, etapa)
);
CREATE TABLE IF NOT EXISTS sessoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  materia TEXT, minutos INTEGER, inicio TEXT, tipo TEXT,
  criado_em TEXT DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS sessoes_data ON sessoes(date(inicio));
-- estado das revisões sugeridas (assuntos antigos ou com dificuldade): feita ou adiada
CREATE TABLE IF NOT EXISTS sugestoes_estado (
  chave TEXT PRIMARY KEY, feita_em TEXT, adiada_ate TEXT, vezes INTEGER DEFAULT 0
);
`

func getConfig(chave string) string {
	var v string
	_ = db.QueryRow(`SELECT valor FROM config WHERE chave=?`, chave).Scan(&v)
	return v
}

func setConfig(chave, valor string) error {
	_, err := db.Exec(`INSERT INTO config(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor`, chave, valor)
	return err
}

// linhas converte um *sql.Rows em []map para responder JSON sem structs para cada consulta.
func linhas(rows *sql.Rows, err error) ([]map[string]any, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, _ := rows.Columns()
	out := []map[string]any{}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		m := make(map[string]any, len(cols))
		for i, c := range cols {
			if b, ok := vals[i].([]byte); ok {
				m[c] = string(b)
			} else {
				m[c] = vals[i]
			}
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

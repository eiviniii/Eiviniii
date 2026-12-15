package main

// Sincronização direta com o Google Agenda.
// Você cria (uma vez) um "ID do cliente OAuth" do tipo App para computador no Google Cloud e cola aqui;
// o sistema entra na sua conta, cria a agenda "Estudos (pendrive)" e mantém nela:
//   - as datas do edital (inscrições, prova, TAF, resultado...), com lembrete;
//   - as aulas de cada dia do cronograma (no horário de estudo que você escolher, com a duração real das aulas);
//   - as revisões de 1, 7 e 30 dias.
// Nada sai do pendrive além disso, e só para a SUA conta Google.

import (
	"bytes"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	googleAuthURL  = "https://accounts.google.com/o/oauth2/v2/auth"
	googleTokenURL = "https://oauth2.googleapis.com/token"
	googleAPI      = "https://www.googleapis.com/calendar/v3"
)

const googleEscopo = "https://www.googleapis.com/auth/calendar"
const fusoBR = "America/Sao_Paulo"

const esquemaGoogle = `
CREATE TABLE IF NOT EXISTS google_eventos (
  chave TEXT PRIMARY KEY, gid TEXT, hash TEXT, data TEXT
);`

func registrarGoogle(m *http.ServeMux) {
	m.HandleFunc("GET /api/google", getGoogle)
	m.HandleFunc("POST /api/google", postGoogle)
	m.HandleFunc("POST /api/google/conectar", postGoogleConectar)
	m.HandleFunc("POST /api/google/desconectar", postGoogleDesconectar)
	m.HandleFunc("POST /api/google/sincronizar", postGoogleSincronizar)
	m.HandleFunc("GET /oauth/google", getOAuthGoogle)
	go func() {
		time.Sleep(20 * time.Second)
		for {
			if googleOpcoes().Auto && getConfig("google_refresh") != "" {
				sincronizarGoogle()
			}
			time.Sleep(30 * time.Minute)
		}
	}()
}

type opcoesGoogle struct {
	Edital   bool   `json:"edital"`
	Plano    bool   `json:"plano"`
	Revisoes bool   `json:"revisoes"`
	Horario  string `json:"horario"`  // "19:00": as aulas do dia entram nesse horário; vazio = dia inteiro
	Lembrete int    `json:"lembrete"` // dias de antecedência do aviso das datas do edital
	Auto     bool   `json:"auto"`     // sincroniza sozinho a cada 30 min e depois de mudanças
}

func googleOpcoes() opcoesGoogle {
	o := opcoesGoogle{Edital: true, Plano: true, Revisoes: true, Lembrete: 1, Auto: true}
	if s := getConfig("google_opcoes"); s != "" {
		json.Unmarshal([]byte(s), &o)
	}
	return o
}

func getGoogle(w http.ResponseWriter, r *http.Request) {
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM google_eventos`).Scan(&n)
	responder(w, map[string]any{
		"client_id":   getConfig("google_client_id"),
		"tem_segredo": getConfig("google_client_secret") != "",
		"conectado":   getConfig("google_refresh") != "",
		"conta":       getConfig("google_conta"),
		"agenda":      getConfig("google_agenda_id"),
		"opcoes":      googleOpcoes(),
		"ultima":      getConfig("google_ultima"),
		"eventos":     n,
	})
}

func postGoogle(w http.ResponseWriter, r *http.Request) {
	var b struct {
		ClientID     *string       `json:"client_id"`
		ClientSecret *string       `json:"client_secret"`
		Opcoes       *opcoesGoogle `json:"opcoes"`
	}
	if err := lerJSON(r, &b); err != nil {
		falha(w, err, 400)
		return
	}
	if b.ClientID != nil {
		setConfig("google_client_id", strings.TrimSpace(*b.ClientID))
	}
	if b.ClientSecret != nil && strings.TrimSpace(*b.ClientSecret) != "" {
		setConfig("google_client_secret", strings.TrimSpace(*b.ClientSecret))
	}
	if b.Opcoes != nil {
		if b.Opcoes.Horario != "" {
			if _, err := time.Parse("15:04", b.Opcoes.Horario); err != nil {
				falha(w, fmt.Errorf("horário inválido (use 19:00)"), 400)
				return
			}
		}
		j, _ := json.Marshal(b.Opcoes)
		setConfig("google_opcoes", string(j))
		avisarMudancaAgenda()
	}
	responder(w, map[string]any{"ok": true})
}

// ---------- entrar na conta (OAuth para apps instalados, com PKCE e redirecionamento para 127.0.0.1) ----------

var oauthPendentes = struct {
	sync.Mutex
	m map[string][2]string // state -> {verificador, redirect}
}{m: map[string][2]string{}}

func aleatorio(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func postGoogleConectar(w http.ResponseWriter, r *http.Request) {
	id := getConfig("google_client_id")
	if id == "" {
		falha(w, fmt.Errorf("cole antes o ID do cliente (passo 3 das instruções)"), 400)
		return
	}
	porta := r.Host[strings.LastIndex(r.Host, ":")+1:]
	if _, err := strconv.Atoi(porta); err != nil {
		porta = "8765"
	}
	redirect := "http://127.0.0.1:" + porta + "/oauth/google"
	verif := aleatorio(48)
	soma := sha256.Sum256([]byte(verif))
	state := aleatorio(18)
	oauthPendentes.Lock()
	oauthPendentes.m[state] = [2]string{verif, redirect}
	oauthPendentes.Unlock()
	v := url.Values{}
	v.Set("client_id", id)
	v.Set("redirect_uri", redirect)
	v.Set("response_type", "code")
	v.Set("scope", googleEscopo+" openid email")
	v.Set("access_type", "offline")
	v.Set("prompt", "consent")
	v.Set("code_challenge", base64.RawURLEncoding.EncodeToString(soma[:]))
	v.Set("code_challenge_method", "S256")
	v.Set("state", state)
	responder(w, map[string]any{"url": googleAuthURL + "?" + v.Encode()})
}

func paginaOAuth(w http.ResponseWriter, ok bool, msg string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	cor, titulo := "#2b9a66", "✔ Google Agenda conectado!"
	if !ok {
		cor, titulo = "#d6455d", "✘ Não deu certo"
	}
	fmt.Fprintf(w, `<!DOCTYPE html><meta charset="utf-8"><title>Estudos Pendrive</title>
<body style="font:16px system-ui;display:grid;place-items:center;height:90vh;background:#f4f6fb">
<div style="background:#fff;padding:30px 36px;border-radius:16px;box-shadow:0 10px 30px rgba(0,0,0,.08);max-width:520px">
<h2 style="color:%s;margin-top:0">%s</h2><p>%s</p><p>Pode fechar esta aba e voltar ao sistema.</p></div>
<script>setTimeout(()=>{try{window.opener&&window.opener.postMessage('google-ok','*')}catch(e){}},300)</script>`, cor, titulo, htmlEscapar(msg))
}

func htmlEscapar(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;").Replace(s)
}

func getOAuthGoogle(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if e := q.Get("error"); e != "" {
		paginaOAuth(w, false, "O Google respondeu: "+e+". Se apareceu \"acesso bloqueado\", confira o passo 4 (seu e-mail como usuário de teste ou app publicado).")
		return
	}
	oauthPendentes.Lock()
	p, ok := oauthPendentes.m[q.Get("state")]
	delete(oauthPendentes.m, q.Get("state"))
	oauthPendentes.Unlock()
	if !ok {
		paginaOAuth(w, false, "Pedido expirado. Volte ao sistema e clique em Conectar de novo.")
		return
	}
	v := url.Values{}
	v.Set("client_id", getConfig("google_client_id"))
	if s := getConfig("google_client_secret"); s != "" {
		v.Set("client_secret", s)
	}
	v.Set("code", q.Get("code"))
	v.Set("code_verifier", p[0])
	v.Set("redirect_uri", p[1])
	v.Set("grant_type", "authorization_code")
	tok, err := pedirToken(v)
	if err != nil {
		paginaOAuth(w, false, err.Error())
		return
	}
	if tok.Refresh == "" {
		paginaOAuth(w, false, "O Google não mandou a permissão permanente. Remova o acesso em myaccount.google.com/permissions e conecte de novo.")
		return
	}
	setConfig("google_refresh", tok.Refresh)
	guardarAcesso(tok)
	if e := emailDoToken(tok.IDToken); e != "" {
		setConfig("google_conta", e)
	}
	go sincronizarGoogle()
	paginaOAuth(w, true, "A agenda \"Estudos (pendrive)\" vai aparecer no seu Google Agenda em alguns segundos, com as datas do edital, as aulas do cronograma e as revisões.")
}

type tokenGoogle struct {
	Acesso  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
	Expira  int    `json:"expires_in"`
	IDToken string `json:"id_token"`
	Erro    string `json:"error"`
	ErroDsc string `json:"error_description"`
}

var acessoGoogle struct {
	sync.Mutex
	token  string
	expira time.Time
}

func guardarAcesso(t tokenGoogle) {
	acessoGoogle.Lock()
	acessoGoogle.token = t.Acesso
	acessoGoogle.expira = time.Now().Add(time.Duration(max(60, t.Expira)-60) * time.Second)
	acessoGoogle.Unlock()
}

func pedirToken(v url.Values) (tokenGoogle, error) {
	var t tokenGoogle
	resp, err := (&http.Client{Timeout: 30 * time.Second}).PostForm(googleTokenURL, v)
	if err != nil {
		return t, fmt.Errorf("sem conexão com o Google: %v", err)
	}
	defer resp.Body.Close()
	json.NewDecoder(resp.Body).Decode(&t)
	if t.Erro != "" || t.Acesso == "" {
		msg := t.Erro + " " + t.ErroDsc
		if t.Erro == "invalid_grant" {
			msg = "a permissão expirou ou foi removida — conecte de novo"
		}
		if t.Erro == "invalid_client" {
			msg = "ID do cliente ou chave secreta errados"
		}
		return t, fmt.Errorf("Google: %s", strings.TrimSpace(msg))
	}
	return t, nil
}

func emailDoToken(idt string) string {
	partes := strings.Split(idt, ".")
	if len(partes) < 2 {
		return ""
	}
	b, err := base64.RawURLEncoding.DecodeString(partes[1])
	if err != nil {
		return ""
	}
	var c struct {
		Email string `json:"email"`
	}
	json.Unmarshal(b, &c)
	return c.Email
}

func tokenAcesso() (string, error) {
	acessoGoogle.Lock()
	if acessoGoogle.token != "" && time.Now().Before(acessoGoogle.expira) {
		t := acessoGoogle.token
		acessoGoogle.Unlock()
		return t, nil
	}
	acessoGoogle.Unlock()
	ref := getConfig("google_refresh")
	if ref == "" {
		return "", fmt.Errorf("Google Agenda não conectado")
	}
	v := url.Values{}
	v.Set("client_id", getConfig("google_client_id"))
	if s := getConfig("google_client_secret"); s != "" {
		v.Set("client_secret", s)
	}
	v.Set("refresh_token", ref)
	v.Set("grant_type", "refresh_token")
	t, err := pedirToken(v)
	if err != nil {
		if strings.Contains(err.Error(), "conecte de novo") {
			setConfig("google_refresh", "")
		}
		return "", err
	}
	guardarAcesso(t)
	return t.Acesso, nil
}

func postGoogleDesconectar(w http.ResponseWriter, r *http.Request) {
	if ref := getConfig("google_refresh"); ref != "" {
		go http.PostForm("https://oauth2.googleapis.com/revoke", url.Values{"token": {ref}})
	}
	setConfig("google_refresh", "")
	setConfig("google_conta", "")
	setConfig("google_agenda_id", "")
	db.Exec(`DELETE FROM google_eventos`)
	acessoGoogle.Lock()
	acessoGoogle.token = ""
	acessoGoogle.Unlock()
	responder(w, map[string]any{"ok": true})
}

// ---------- chamadas à API do Google Agenda ----------

func chamarGoogle(metodo, caminho string, corpo any, saida any) (int, error) {
	tok, err := tokenAcesso()
	if err != nil {
		return 0, err
	}
	var rd io.Reader
	if corpo != nil {
		j, _ := json.Marshal(corpo)
		rd = bytes.NewReader(j)
	}
	req, _ := http.NewRequest(metodo, googleAPI+caminho, rd)
	req.Header.Set("Authorization", "Bearer "+tok)
	if corpo != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		return 0, fmt.Errorf("sem conexão com o Google: %v", err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode >= 300 {
		var e struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		json.Unmarshal(raw, &e)
		msg := e.Error.Message
		if strings.Contains(msg, "has not been used") || strings.Contains(msg, "is disabled") {
			msg = "ative a \"Google Calendar API\" no seu projeto do Google Cloud (passo 2)"
		}
		return resp.StatusCode, fmt.Errorf("Google Agenda (%d): %s", resp.StatusCode, msg)
	}
	if saida != nil {
		json.Unmarshal(raw, saida)
	}
	return resp.StatusCode, nil
}

func agendaGoogle() (string, error) {
	if id := getConfig("google_agenda_id"); id != "" {
		cod, err := chamarGoogle("GET", "/calendars/"+url.PathEscape(id), nil, nil)
		if err == nil {
			return id, nil
		}
		if cod != 404 && cod != 410 {
			return "", err
		}
		db.Exec(`DELETE FROM google_eventos`) // a agenda foi apagada lá: recria tudo
	}
	var c struct {
		ID string `json:"id"`
	}
	if _, err := chamarGoogle("POST", "/calendars", map[string]any{
		"summary": "Estudos (pendrive)", "timeZone": fusoBR,
		"description": "Edital, cronograma de aulas e revisões — criado pelo Estudos Pendrive.",
	}, &c); err != nil {
		return "", err
	}
	setConfig("google_agenda_id", c.ID)
	return c.ID, nil
}

// idEvento: o Google aceita ids com letras a-v e números; hexadecimal serve.
func idEvento(chave string) string {
	s := sha1.Sum([]byte("estudos-pendrive:" + chave))
	return "ep" + hex.EncodeToString(s[:])
}

// corpoEvento monta o evento do Google a partir do evento do sistema
func corpoEvento(e eventoAgenda, o opcoesGoogle) map[string]any {
	ev := map[string]any{
		"summary":      e.Titulo,
		"description":  strings.TrimSpace(e.Descricao + "\n\n— Estudos Pendrive"),
		"status":       "confirmed",
		"transparency": "transparent",
	}
	dia, _ := time.ParseInLocation("2006-01-02", e.Data, time.Local)
	inicioHora := ""
	if e.Grupo == "plano" && o.Horario != "" {
		inicioHora = o.Horario
	}
	if e.Grupo == "revisao" && o.Horario != "" {
		inicioHora = o.Horario
		if t, err := time.Parse("15:04", o.Horario); err == nil {
			inicioHora = t.Add(-30 * time.Minute).Format("15:04") // as revisões vêm antes das aulas novas
		}
	}
	if inicioHora != "" {
		t, _ := time.Parse("15:04", inicioHora)
		ini := time.Date(dia.Year(), dia.Month(), dia.Day(), t.Hour(), t.Minute(), 0, 0, time.Local)
		dur := max(e.Minutos, 30)
		ev["start"] = map[string]any{"dateTime": ini.Format("2006-01-02T15:04:05"), "timeZone": fusoBR}
		ev["end"] = map[string]any{"dateTime": ini.Add(time.Duration(dur) * time.Minute).Format("2006-01-02T15:04:05"), "timeZone": fusoBR}
		ev["transparency"] = "opaque"
		ev["reminders"] = map[string]any{"useDefault": false, "overrides": []map[string]any{{"method": "popup", "minutes": 10}}}
	} else {
		ev["start"] = map[string]any{"date": dia.Format("2006-01-02")}
		ev["end"] = map[string]any{"date": dia.AddDate(0, 0, 1).Format("2006-01-02")}
		if e.Grupo == "edital" && o.Lembrete > 0 {
			ev["reminders"] = map[string]any{"useDefault": false, "overrides": []map[string]any{
				{"method": "popup", "minutes": o.Lembrete*24*60 - 9*60}, // às 9h do dia anterior (com 1 dia)
				{"method": "email", "minutes": o.Lembrete * 24 * 60},
			}}
		} else {
			ev["reminders"] = map[string]any{"useDefault": false}
		}
	}
	switch e.Grupo {
	case "edital":
		ev["colorId"] = "11"
	case "plano":
		ev["colorId"] = "9"
	case "revisao":
		ev["colorId"] = "5"
	}
	return ev
}

var sincronizando sync.Mutex

type resultadoSync struct {
	Criados, Atualizados, Iguais, Apagados, Erros int
	Erro                                          string
}

func sincronizarGoogle() (resultadoSync, error) {
	var res resultadoSync
	if !sincronizando.TryLock() {
		return res, fmt.Errorf("já está sincronizando")
	}
	defer sincronizando.Unlock()
	defer func() {
		j, _ := json.Marshal(map[string]any{"quando": time.Now().Format("2006-01-02 15:04"), "criados": res.Criados, "atualizados": res.Atualizados, "iguais": res.Iguais, "apagados": res.Apagados, "erros": res.Erros, "erro": res.Erro})
		setConfig("google_ultima", string(j))
	}()
	agenda, err := agendaGoogle()
	if err != nil {
		res.Erro = err.Error()
		return res, err
	}
	o := googleOpcoes()
	q := url.Values{}
	if o.Edital {
		q.Set("edital", "todos")
	}
	if o.Plano {
		q.Set("plano", "1")
	}
	if o.Revisoes {
		q.Set("revisoes", "1")
	}
	evs := eventosAgenda(q)
	atuais := map[string]bool{}
	base := "/calendars/" + url.PathEscape(agenda) + "/events"
	for _, e := range evs {
		atuais[e.Chave] = true
		corpo := corpoEvento(e, o)
		j, _ := json.Marshal(corpo)
		h := sha1.Sum(j)
		hash := hex.EncodeToString(h[:])
		var antigo string
		db.QueryRow(`SELECT hash FROM google_eventos WHERE chave=?`, e.Chave).Scan(&antigo)
		if antigo == hash {
			res.Iguais++
			continue
		}
		gid := idEvento(e.Chave)
		cod, err := chamarGoogle("PUT", base+"/"+gid, corpo, nil)
		if cod == 404 {
			corpo["id"] = gid
			cod, err = chamarGoogle("POST", base, corpo, nil)
			if err == nil {
				res.Criados++
			}
		} else if err == nil {
			res.Atualizados++
		}
		if err != nil {
			res.Erros++
			res.Erro = err.Error()
			if cod == 401 || cod == 403 {
				return res, err
			}
			continue
		}
		db.Exec(`INSERT INTO google_eventos(chave,gid,hash,data) VALUES(?,?,?,?) ON CONFLICT(chave) DO UPDATE SET hash=excluded.hash, data=excluded.data`, e.Chave, gid, hash, e.Data)
	}
	// o que saiu do sistema (aula estudada, edital apagado, revisão feita) sai da agenda — só do hoje em diante
	velhos, _ := linhas(db.Query(`SELECT chave, gid, COALESCE(data,'') AS data FROM google_eventos`))
	for _, v := range velhos {
		ch, _ := v["chave"].(string)
		if atuais[ch] {
			continue
		}
		if d, _ := v["data"].(string); d >= hoje() {
			gid, _ := v["gid"].(string)
			cod, err := chamarGoogle("DELETE", base+"/"+gid, nil, nil)
			if err != nil && cod != 404 && cod != 410 {
				res.Erros++
				continue
			}
			res.Apagados++
		}
		db.Exec(`DELETE FROM google_eventos WHERE chave=?`, ch)
	}
	return res, nil
}

func postGoogleSincronizar(w http.ResponseWriter, r *http.Request) {
	res, err := sincronizarGoogle()
	if err != nil {
		falha(w, err, 502)
		return
	}
	responder(w, res)
}

// avisarMudancaAgenda: depois de mudar cronograma/edital/aulas estudadas, sincroniza em alguns segundos
var timerAgenda struct {
	sync.Mutex
	t *time.Timer
}

func avisarMudancaAgenda() {
	if getConfig("google_refresh") == "" || !googleOpcoes().Auto {
		return
	}
	timerAgenda.Lock()
	defer timerAgenda.Unlock()
	if timerAgenda.t != nil {
		timerAgenda.t.Stop()
	}
	timerAgenda.t = time.AfterFunc(8*time.Second, func() { sincronizarGoogle() })
}

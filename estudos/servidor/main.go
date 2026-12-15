// Estudos Pendrive — servidor local que roda direto do pendrive.
// Guarda tudo em ./dados (ao lado do executável) e serve a interface em http://localhost:8765
package main

import (
	"database/sql"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

//go:embed web
var webFS embed.FS

var (
	db       *sql.DB
	dadosDir string
)

func main() {
	porta := flag.Int("porta", 8765, "porta HTTP")
	dir := flag.String("dados", "", "pasta de dados (padrão: ./dados ao lado do executável)")
	semNavegador := flag.Bool("sem-navegador", false, "não abrir o navegador automaticamente")
	flag.Parse()

	if *dir == "" {
		exe, err := os.Executable()
		if err != nil {
			log.Fatal(err)
		}
		exe, _ = filepath.EvalSymlinks(exe)
		*dir = filepath.Join(filepath.Dir(exe), "dados")
	}
	dadosDir = *dir
	for _, d := range []string{"", "materias", "videos", "tmp"} {
		if err := os.MkdirAll(filepath.Join(dadosDir, d), 0o755); err != nil {
			log.Fatal("não consegui criar a pasta de dados: ", err)
		}
	}

	var err error
	db, err = abrirBanco(filepath.Join(dadosDir, "estudos.db"))
	if err != nil {
		log.Fatal("erro no banco: ", err)
	}
	defer db.Close()
	go refazAnalisesLocais()

	mux := http.NewServeMux()
	registrarRotas(mux)

	sub, _ := fs.Sub(webFS, "web")
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.Handle("/arquivos/", http.StripPrefix("/arquivos/", http.FileServer(noDirFS{http.Dir(dadosDir)})))

	// Escolhe a porta. Se a 8765 estiver ocupada por OUTRO programa (ex.: outro sistema seu em localhost),
	// usa a próxima livre. Antes, o sistema achava que era ele mesmo, abria o navegador na porta do outro
	// programa e fechava — e o início automático repetia isso sem parar.
	var ln net.Listener
	for p := *porta; p < *porta+20; p++ {
		if ehNossoServidor(p) {
			fmt.Printf("O sistema já está aberto em http://localhost:%d\n", p)
			if !*semNavegador {
				abrirNavegador(fmt.Sprintf("http://localhost:%d", p))
			}
			return
		}
		if l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p)); err == nil {
			ln, *porta = l, p
			break
		}
		fmt.Printf("Porta %d ocupada por outro programa; tentando a próxima.\n", p)
	}
	if ln == nil {
		log.Fatal("não achei porta livre entre ", *porta, " e ", *porta+19)
	}
	portaAtual = *porta
	url := "http://localhost:" + fmt.Sprint(*porta)
	fmt.Println("==============================================")
	fmt.Println("  ESTUDOS PENDRIVE")
	fmt.Println("  Abra:  " + url)
	fmt.Println("  Dados: " + dadosDir)
	fmt.Println("  Feche esta janela para desligar.")
	fmt.Println("==============================================")

	if !*semNavegador {
		go abrirNavegador(url)
	}
	srv := &http.Server{Handler: cors(mux), ReadHeaderTimeout: 20 * time.Second}
	log.Fatal(srv.Serve(ln))
}

// cors libera a extensão do navegador e bloqueia sites quaisquer de escreverem nos seus dados.
func cors(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origem := r.Header.Get("Origin")
		// só a extensão e a própria página do sistema (não outros programas em localhost)
		propria := fmt.Sprintf(":%d", portaAtual)
		permitido := origem == "" ||
			strings.HasPrefix(origem, "chrome-extension://") ||
			strings.HasPrefix(origem, "moz-extension://") ||
			origem == "http://localhost"+propria ||
			origem == "http://127.0.0.1"+propria
		if origem != "" && permitido {
			w.Header().Set("Access-Control-Allow-Origin", origem)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Meta")
			w.Header().Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if !permitido && r.Method != http.MethodGet {
			http.Error(w, "origem não permitida", http.StatusForbidden)
			return
		}
		h.ServeHTTP(w, r)
		if r.Method != http.MethodGet && mudaAgenda(r.URL.Path) {
			avisarMudancaAgenda() // Google Agenda acompanha as mudanças
		}
	})
}

func mudaAgenda(p string) bool {
	for _, pre := range []string{"/api/cronograma", "/api/aulas", "/api/aula/", "/api/revisoes", "/api/edita", "/api/plano", "/api/cursos"} {
		if strings.HasPrefix(p, pre) {
			return true
		}
	}
	return false
}

type noDirFS struct{ fs http.FileSystem }

func (n noDirFS) Open(name string) (http.File, error) {
	f, err := n.fs.Open(name)
	if err != nil {
		return nil, err
	}
	if st, _ := f.Stat(); st != nil && st.IsDir() {
		f.Close()
		return nil, os.ErrNotExist
	}
	return f, nil
}

func abrirNavegador(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

// identificação para a extensão e para não confundir com outro programa na mesma porta
const assinatura = "estudos-pendrive"

var portaAtual int

// ehNossoServidor: a porta responde e é este sistema (e não outro programa)?
func ehNossoServidor(porta int) bool {
	c := http.Client{Timeout: 1500 * time.Millisecond}
	r, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/status", porta))
	if err != nil {
		return false
	}
	defer r.Body.Close()
	var st struct {
		App string `json:"app"`
	}
	json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&st)
	return st.App == assinatura
}

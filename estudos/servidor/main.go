// Estudos Pendrive — servidor local que roda direto do pendrive.
// Guarda tudo em ./dados (ao lado do executável) e serve a interface em http://localhost:8765
package main

import (
	"database/sql"
	"embed"
	"flag"
	"fmt"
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

	mux := http.NewServeMux()
	registrarRotas(mux)

	sub, _ := fs.Sub(webFS, "web")
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.Handle("/arquivos/", http.StripPrefix("/arquivos/", http.FileServer(noDirFS{http.Dir(dadosDir)})))

	endereco := fmt.Sprintf("127.0.0.1:%d", *porta)
	url := "http://localhost:" + fmt.Sprint(*porta)
	fmt.Println("==============================================")
	fmt.Println("  ESTUDOS PENDRIVE")
	fmt.Println("  Abra:  " + url)
	fmt.Println("  Dados: " + dadosDir)
	fmt.Println("  Feche esta janela para desligar.")
	fmt.Println("==============================================")

	ln, err := net.Listen("tcp", endereco)
	if err != nil {
		// já está rodando (clicou duas vezes no INICIAR): só abre o navegador
		fmt.Println("O sistema já está aberto.")
		if !*semNavegador {
			abrirNavegador(url)
		}
		return
	}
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
		permitido := origem == "" ||
			strings.HasPrefix(origem, "chrome-extension://") ||
			strings.HasPrefix(origem, "moz-extension://") ||
			strings.HasPrefix(origem, "http://localhost:") ||
			strings.HasPrefix(origem, "http://127.0.0.1:")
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
	})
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

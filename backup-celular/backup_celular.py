#!/usr/bin/env python3
"""
Backup Celular - backup local de um celular Android para um pendrive (ou HD),
feito pelo computador via ADB (depuracao USB). Sem nuvem, sem mensalidade.

O que faz:
  * Fotos e videos: copia tudo, le a data real de cada um (EXIF / metadados do
    video / nome do arquivo), organiza em pastas por ANO/MES, coloca a data no
    nome do arquivo e corrige a "data de modificacao" para a data em que foi
    tirada. Gera um indice (planilha) com data, camera e localizacao.
  * Demais arquivos (Download, Documents, WhatsApp, musicas, etc): copia
    mantendo as pastas e as datas originais.
  * Aplicativos instalados (APKs), contatos, redes Wi-Fi salvas e informacoes
    do sistema.
  * Backup incremental: na segunda vez so copia o que for novo ou mudou.
  * Restauracao: devolve tudo para o celular nos lugares originais,
    reinstala os apps e recadastra as redes Wi-Fi.

  * Extras: assistente de senhas Wi-Fi, galeria (galeria.html), lista de fotos
    repetidas, historico de chamadas/SMS (se o celular permitir), liberar espaco
    no celular, verificacao do backup e modo automatico.
  * Na primeira vez instala sozinho o que precisa (Pillow e o adb do Google).

Uso:
  python backup_celular.py              (abre o menu)
  python backup_celular.py backup | restaurar | wifi | liberar | verificar | galeria | automatico
Opcoes:
  --destino PASTA    onde guardar os backups (padrao: pasta "Backups" ao lado deste arquivo)
  --sem-apps         nao copia/reinstala aplicativos
  --adb CAMINHO      caminho do adb, se nao estiver no PATH nem em ./platform-tools
"""

import argparse
import csv
import datetime as dt
import hashlib
import html
import json
import os
import re
import shlex
import shutil
import struct
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import webbrowser
import zipfile

VERSAO = "2.0"
AUTO = False  # modo automatico: nao faz perguntas
RAIZ = "/storage/emulated/0"  # armazenamento interno do celular ("/sdcard")
PASTA_SCRIPT = os.path.dirname(os.path.abspath(__file__))
MANIFESTO = "backup_info.json"

EXT_FOTO = {".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".gif", ".dng", ".bmp"}
EXT_VIDEO = {".mp4", ".3gp", ".mov", ".mkv", ".webm", ".m4v"}
# Pastas (relativas a RAIZ) cujas fotos/videos vao para "Fotos e Videos" organizadas por data.
PASTAS_MIDIA = ("DCIM/", "Pictures/", "Movies/")
TRECHOS_MIDIA = ("WhatsApp Images", "WhatsApp Video", "Telegram Images", "Telegram Video")
MESES = ["", "Janeiro", "Fevereiro", "Marco", "Abril", "Maio", "Junho", "Julho",
         "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]

VELOCIDADE_PADRAO = 15 * 1024 * 1024  # bytes/s usado na 1a estimativa
CUSTO_POR_ARQUIVO = 0.05               # segundos de "overhead" por arquivo

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


# --------------------------------------------------------------------------- utilidades

class Log:
    def __init__(self):
        self.arquivo = None
        self.erros = []

    def abrir(self, pasta, nome):
        os.makedirs(pasta, exist_ok=True)
        self.arquivo = open(os.path.join(pasta, nome), "a", encoding="utf-8")

    def __call__(self, msg, erro=False):
        if erro:
            self.erros.append(msg)
        if self.arquivo:
            self.arquivo.write(f"[{dt.datetime.now():%H:%M:%S}] {'ERRO: ' if erro else ''}{msg}\n")
            self.arquivo.flush()


log = Log()


def tamanho_legivel(n):
    for unid in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unid == "TB":
            return f"{n:.1f} {unid}" if unid != "B" else f"{int(n)} B"
        n /= 1024


def tempo_legivel(seg):
    seg = int(max(0, seg))
    h, r = divmod(seg, 3600)
    m, s = divmod(r, 60)
    if h:
        return f"{h}h {m:02d}min"
    if m:
        return f"{m}min {s:02d}s"
    return f"{s}s"


def perguntar(msg, padrao=True):
    if AUTO:
        return padrao
    sufixo = " [S/n] " if padrao else " [s/N] "
    try:
        r = input(msg + sufixo).strip().lower()
    except EOFError:
        return padrao
    if not r:
        return padrao
    return r[0] in ("s", "y")


def nome_seguro(nome):
    """Remove caracteres que o Windows/pendrive (FAT/exFAT) nao aceita."""
    nome = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", nome).rstrip(" .")
    return nome or "_"


def caminho_local_seguro(rel):
    return os.path.join(*[nome_seguro(p) for p in rel.split("/") if p])


def salvar_json(caminho, dados):
    tmp = caminho + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dados, f, ensure_ascii=False, indent=1)
    os.replace(tmp, caminho)


class Progresso:
    def __init__(self, total_bytes, total_arquivos, titulo):
        self.total_bytes = max(total_bytes, 1)
        self.total_arquivos = total_arquivos
        self.bytes = 0
        self.arquivos = 0
        self.inicio = time.time()
        self.ultimo = 0
        print(f"\n{titulo}")

    def avancar(self, nbytes, narquivos=1):
        self.bytes += nbytes
        self.arquivos += narquivos
        agora = time.time()
        if agora - self.ultimo >= 0.5 or self.arquivos >= self.total_arquivos:
            self.ultimo = agora
            self.mostrar()

    def velocidade(self):
        dur = time.time() - self.inicio
        return self.bytes / dur if dur > 0 else 0

    def mostrar(self):
        frac = min(self.bytes / self.total_bytes, 1.0)
        barra = "#" * int(frac * 25) + "-" * (25 - int(frac * 25))
        vel = self.velocidade()
        dur = time.time() - self.inicio
        if frac >= 1:
            resta = "0s"
        elif self.arquivos and dur > 2 and frac > 0:
            resta = tempo_legivel(dur / frac - dur)
        else:
            resta = "calculando..."
        linha = (f"\r  [{barra}] {frac*100:5.1f}%  {tamanho_legivel(self.bytes)}/"
                 f"{tamanho_legivel(self.total_bytes)}  {self.arquivos}/{self.total_arquivos} arq."
                 f"  {tamanho_legivel(vel)}/s  falta ~{resta}   ")
        sys.stdout.write(linha)
        sys.stdout.flush()

    def fim(self):
        self.mostrar()
        print(f"\n  Concluido em {tempo_legivel(time.time() - self.inicio)}.")


# --------------------------------------------------------------------------- ADB

def achar_adb(caminho=None):
    candidatos = []
    if caminho:
        candidatos.append(caminho)
    exe = "adb.exe" if os.name == "nt" else "adb"
    candidatos += [os.path.join(PASTA_SCRIPT, "platform-tools", exe), os.path.join(PASTA_SCRIPT, exe)]
    for c in candidatos:
        if os.path.isfile(c):
            return c
    return shutil.which("adb")


class ADB:
    def __init__(self, exe):
        self.exe = exe
        self.serial = None

    def run(self, args, timeout=None):
        cmd = [self.exe] + (["-s", self.serial] if self.serial else []) + list(args)
        try:
            r = subprocess.run(cmd, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return 124, "", "tempo esgotado"
        dec = lambda b: b.decode("utf-8", errors="replace").replace("\r\n", "\n")
        return r.returncode, dec(r.stdout), dec(r.stderr)

    def shell(self, comando, timeout=900):
        rc, out, err = self.run(["shell", comando], timeout=timeout)
        return out

    def prop(self, nome):
        return self.shell(f"getprop {nome}").strip()

    def esperar_celular(self):
        avisado = None
        print("\nConecte o celular no cabo USB, com a 'Depuracao USB' ativada.")
        while True:
            rc, out, err = ADB(self.exe).run(["devices"], timeout=20)
            linhas = [l.split("\t") for l in out.splitlines()[1:] if "\t" in l]
            prontos = [l[0] for l in linhas if l[1].strip() == "device"]
            if prontos:
                if len(prontos) > 1:
                    print("Mais de um aparelho conectado:")
                    for i, s in enumerate(prontos, 1):
                        print(f"  {i}) {s}")
                    escolha = input("Numero do aparelho: ").strip()
                    self.serial = prontos[int(escolha) - 1] if escolha.isdigit() else prontos[0]
                else:
                    self.serial = prontos[0]
                return
            estado = linhas[0][1].strip() if linhas else "nenhum"
            if estado != avisado:
                avisado = estado
                if estado == "unauthorized":
                    print("-> Olhe a tela do celular e toque em 'Permitir' / 'Confiar neste computador'"
                          " (marque 'Sempre permitir').")
                elif estado == "offline":
                    print("-> Aparelho 'offline': desconecte e conecte o cabo de novo.")
                else:
                    print("-> Aguardando o celular... (Ctrl+C para cancelar)")
            time.sleep(2)

    def info(self):
        return {
            "serial": self.serial,
            "fabricante": self.prop("ro.product.manufacturer"),
            "modelo": self.prop("ro.product.model"),
            "android": self.prop("ro.build.version.release"),
            "sdk": int(self.prop("ro.build.version.sdk") or 0),
        }

    def listar_arquivos(self):
        """Lista {caminho_relativo: (tamanho, mtime)} de todo o armazenamento interno."""
        poda = ("\\( -path ./Android/data -o -path ./Android/obb -o -name .thumbnails"
                " -o -name '.Trash*' -o -name '.trashed-*' -o -name '.pending-*' \\) -prune -o -type f")
        cmd = f"cd {RAIZ} && find . {poda} -exec stat -c '%s|%Y|%n' {{}} + 2>/dev/null"
        out = self.shell(cmd, timeout=1800)
        if "|" not in out:  # aparelhos antigos sem "find -exec +"
            cmd = (f"cd {RAIZ} && find . {poda} -print 2>/dev/null | "
                   f"while read -r f; do stat -c '%s|%Y|%n' \"$f\"; done")
            out = self.shell(cmd, timeout=3600)
        arquivos = {}
        for linha in out.splitlines():
            partes = linha.split("|", 2)
            if len(partes) != 3 or not partes[0].isdigit():
                continue
            rel = partes[2][2:] if partes[2].startswith("./") else partes[2]
            arquivos[rel] = (int(partes[0]), int(partes[1] or 0))
        return arquivos


# --------------------------------------------------------------------------- metadados de fotos/videos

def _gps_para_graus(valor, ref):
    try:
        g, m, s = (float(x) for x in valor)
        dec = g + m / 60 + s / 3600
        return round(-dec if ref in ("S", "W") else dec, 6)
    except Exception:
        return None


def ler_exif(caminho):
    """Retorna (data, camera, lat, lon) a partir do EXIF, se o Pillow estiver instalado."""
    try:
        from PIL import Image
    except ImportError:
        return None, None, None, None
    try:
        try:
            import pillow_heif  # suporte a fotos .HEIC (iPhone/alguns Samsung)
            pillow_heif.register_heif_opener()
        except ImportError:
            pass
        with Image.open(caminho) as im:
            exif = im.getexif()
            sub = exif.get_ifd(0x8769)
            gps = exif.get_ifd(0x8825)
    except Exception:
        return None, None, None, None
    data = None
    bruto = sub.get(36867) or sub.get(36868) or exif.get(306)
    if bruto:
        try:
            data = dt.datetime.strptime(str(bruto).strip("\x00 ")[:19], "%Y:%m:%d %H:%M:%S")
        except ValueError:
            pass
    fab = str(exif.get(271) or "").strip("\x00 ")
    mod = str(exif.get(272) or "").strip("\x00 ")
    camera = mod if mod.lower().startswith(fab.lower()) else f"{fab} {mod}".strip()
    lat = lon = None
    if gps and 2 in gps and 4 in gps:
        lat = _gps_para_graus(gps[2], gps.get(1))
        lon = _gps_para_graus(gps[4], gps.get(3))
        if lat == 0 and lon == 0:
            lat = lon = None
    return data, camera or None, lat, lon


def ler_data_video(caminho):
    """Le a data de criacao gravada dentro de videos MP4/MOV/3GP (atomo 'mvhd')."""
    try:
        with open(caminho, "rb") as f:
            tam = os.fstat(f.fileno()).st_size

            def atomos(ini, fim):
                pos = ini
                while pos + 8 <= fim:
                    f.seek(pos)
                    cab = f.read(8)
                    if len(cab) < 8:
                        return
                    t, tipo = struct.unpack(">I4s", cab)
                    hl = 8
                    if t == 1:
                        t = struct.unpack(">Q", f.read(8))[0]
                        hl = 16
                    elif t == 0:
                        t = fim - pos
                    if t < hl:
                        return
                    yield tipo, pos + hl, pos + t
                    pos += t

            for tipo, ini, fim in atomos(0, tam):
                if tipo != b"moov":
                    continue
                for t2, i2, _ in atomos(ini, fim):
                    if t2 == b"mvhd":
                        f.seek(i2)
                        versao = f.read(4)[0]
                        seg = struct.unpack(">Q", f.read(8))[0] if versao == 1 else struct.unpack(">I", f.read(4))[0]
                        ts = seg - 2082844800  # epoca 1904 -> 1970 (UTC)
                        if ts > 946684800:   # depois de 2000
                            return dt.datetime.fromtimestamp(ts)
                return None
    except Exception:
        pass
    return None


RE_DATA_HORA = re.compile(r"(?<!\d)(20\d\d)[-_.]?(\d\d)[-_.]?(\d\d)[-_. ]?(\d\d)[-_.]?(\d\d)[-_.]?(\d\d)")
RE_DATA = re.compile(r"(?<!\d)(20\d\d)[-_]?(\d\d)[-_]?(\d\d)(?!\d)")


def data_pelo_nome(nome, mtime):
    agora = dt.datetime.now() + dt.timedelta(days=1)
    m = RE_DATA_HORA.search(nome)
    if m:
        try:
            d = dt.datetime(*map(int, m.groups()))
            if d <= agora:
                return d
        except ValueError:
            pass
    m = RE_DATA.search(nome)  # ex.: IMG-20230512-WA0001.jpg (WhatsApp)
    if m:
        try:
            d = dt.datetime(*map(int, m.groups()))
            if d <= agora:
                dm = dt.datetime.fromtimestamp(mtime)
                return dm if dm.date() == d.date() else d.replace(hour=12)
        except ValueError:
            pass
    return None


def descobrir_metadados(caminho, nome, mtime):
    ext = os.path.splitext(nome)[1].lower()
    data, camera, lat, lon = (None, None, None, None)
    fonte = None
    if ext in EXT_FOTO:
        data, camera, lat, lon = ler_exif(caminho)
        fonte = "exif" if data else None
    elif ext in EXT_VIDEO:
        data = ler_data_video(caminho)
        fonte = "video" if data else None
    if not data:
        data = data_pelo_nome(nome, mtime)
        fonte = "nome" if data else None
    if not data:
        data = dt.datetime.fromtimestamp(mtime) if mtime > 0 else dt.datetime.now()
        fonte = "arquivo"
    return {"data": data.strftime("%Y-%m-%d %H:%M:%S"), "fonte_data": fonte,
            "camera": camera, "lat": lat, "lon": lon}


def eh_midia(rel):
    ext = os.path.splitext(rel)[1].lower()
    if ext not in EXT_FOTO and ext not in EXT_VIDEO:
        return False
    if "/." in "/" + rel or "Sticker" in rel:
        return False
    return rel.startswith(PASTAS_MIDIA) or any(t in rel for t in TRECHOS_MIDIA)


# --------------------------------------------------------------------------- BACKUP

def pasta_do_aparelho(destino, info):
    nome = nome_seguro(f"{info['fabricante']} {info['modelo']} ({info['serial']})")
    return os.path.join(destino, nome)


def carregar_manifesto(pasta):
    caminho = os.path.join(pasta, MANIFESTO)
    if os.path.isfile(caminho):
        with open(caminho, encoding="utf-8") as f:
            return json.load(f)
    return {"versao": 1, "arquivos": {}, "apps": {}}


def destino_unico(pasta_base, rel_desejado, ocupados):
    """Evita sobrescrever arquivos diferentes com o mesmo nome."""
    base, ext = os.path.splitext(rel_desejado)
    rel, n = rel_desejado, 2
    while rel in ocupados or os.path.exists(os.path.join(pasta_base, rel)):
        rel = f"{base} ({n}){ext}"
        n += 1
    return rel


def fazer_backup(adb, destino, com_apps=True):
    adb.esperar_celular()
    info = adb.info()
    print(f"\nCelular: {info['fabricante']} {info['modelo']} - Android {info['android']}")
    pasta = pasta_do_aparelho(destino, info)
    os.makedirs(pasta, exist_ok=True)
    log.abrir(os.path.join(pasta, "logs"), f"backup_{dt.datetime.now():%Y%m%d_%H%M%S}.txt")
    log(f"Backup iniciado - {info}")
    man = carregar_manifesto(pasta)
    man["aparelho"] = info
    inicio_rodada = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # 1) Inventario --------------------------------------------------------
    print("\nLendo a lista de arquivos do celular (pode levar alguns minutos)...")
    no_celular = adb.listar_arquivos()
    if not no_celular:
        print("Nao consegui listar os arquivos do celular. Veja se a tela esta desbloqueada.")
        return
    pendentes = []
    for rel, (tam, mtime) in no_celular.items():
        reg = man["arquivos"].get(rel)
        if reg and reg["tam"] == tam and reg["mtime"] == mtime and \
                os.path.exists(os.path.join(pasta, reg["local"])):
            reg["visto"] = inicio_rodada
            continue
        pendentes.append((rel, tam, mtime))

    apps_pendentes = []
    if com_apps:
        print("Listando aplicativos instalados...")
        apps_pendentes = listar_apps_pendentes(adb, man, pasta)

    total_midia = sum(1 for r, _, _ in pendentes if eh_midia(r))
    bytes_arq = sum(t for _, t, _ in pendentes)
    bytes_apps = sum(t for _, _, t in apps_pendentes)
    total_bytes = bytes_arq + bytes_apps
    n_itens = len(pendentes) + len(apps_pendentes)
    vel = man.get("velocidade", VELOCIDADE_PADRAO)
    estimativa = total_bytes / vel + n_itens * CUSTO_POR_ARQUIVO

    print("\n================ RESUMO ================")
    print(f"  Arquivos no celular:        {len(no_celular)}")
    print(f"  Ja estavam no backup:       {len(no_celular) - len(pendentes)}")
    print(f"  Novos/alterados a copiar:   {len(pendentes)} ({tamanho_legivel(bytes_arq)})")
    print(f"     dos quais fotos/videos:  {total_midia}")
    if com_apps:
        print(f"  Aplicativos a copiar:       {len({p for p, _, _ in apps_pendentes})} ({tamanho_legivel(bytes_apps)})")
    print(f"  Tempo estimado:             ~{tempo_legivel(estimativa)}")
    livre = shutil.disk_usage(pasta).free
    print(f"  Espaco livre no destino:    {tamanho_legivel(livre)}")
    print("========================================")
    if total_bytes > livre:
        print("ATENCAO: nao ha espaco suficiente no pendrive para tudo.")
        if AUTO:
            return
    if not perguntar("Iniciar o backup?"):
        return

    try:
        if pendentes or apps_pendentes:
            prog = Progresso(total_bytes, n_itens, "Copiando arquivos...")
            copiar_arquivos(adb, pasta, man, pendentes, prog, inicio_rodada)
            if apps_pendentes:
                copiar_apps(adb, pasta, man, apps_pendentes, prog)
            prog.fim()
            if prog.velocidade() > 0 and total_bytes > 50 * 1024 * 1024:
                man["velocidade"] = prog.velocidade()
    except KeyboardInterrupt:
        print("\n\nInterrompido. O que ja foi copiado esta salvo; rode de novo para continuar.")
        salvar_json(os.path.join(pasta, MANIFESTO), man)
        return

    print("\nSalvando contatos, mensagens, redes Wi-Fi e informacoes do sistema...")
    backup_contatos(adb, pasta)
    backup_mensagens(adb, pasta)
    backup_wifi(adb, pasta, info)
    backup_sistema(adb, pasta)

    man["ultimo_backup"] = inicio_rodada
    salvar_json(os.path.join(pasta, MANIFESTO), man)
    gerar_indice_fotos(pasta, man)
    shutil.rmtree(os.path.join(pasta, ".temp"), ignore_errors=True)
    repetidas = relatorio_duplicadas(pasta, man)
    gerar_galeria(pasta, man)

    print(f"\nBACKUP CONCLUIDO em: {pasta}")
    print("  Abra 'galeria.html' nessa pasta para ver as fotos organizadas por data.")
    if repetidas:
        print(f"  {repetidas} foto(s)/video(s) repetidos encontrados (lista em 'duplicadas.csv').")
    if log.erros:
        print(f"{len(log.erros)} item(ns) nao puderam ser copiados (detalhes na pasta 'logs').")
    log("Backup concluido")
    return pasta


def copiar_arquivos(adb, pasta, man, pendentes, prog, rodada):
    temp = os.path.join(pasta, ".temp")
    shutil.rmtree(temp, ignore_errors=True)
    os.makedirs(temp, exist_ok=True)
    ocupados = {r["local"] for r in man["arquivos"].values()}
    ultimo_salvo = time.time()

    # Agrupa em lotes (varios arquivos por chamada do adb = bem mais rapido)
    lote, nomes, bytes_lote = [], set(), 0
    lotes = []
    for item in sorted(pendentes):
        nome = os.path.basename(item[0])
        if lote and (len(lote) >= 40 or nome in nomes or bytes_lote > 200 * 1024 * 1024):
            lotes.append(lote)
            lote, nomes, bytes_lote = [], set(), 0
        lote.append(item)
        nomes.add(nome)
        bytes_lote += item[1]
    if lote:
        lotes.append(lote)

    for lote in lotes:
        adb.run(["pull", "-a"] + [f"{RAIZ}/{r}" for r, _, _ in lote] + [temp], timeout=7200)
        for rel, tam, mtime in lote:
            tmp = os.path.join(temp, os.path.basename(rel))
            if not os.path.exists(tmp):  # tenta de novo sozinho
                rc, _, err = adb.run(["pull", "-a", f"{RAIZ}/{rel}", tmp], timeout=7200)
                if not os.path.exists(tmp):
                    log(f"Falha ao copiar {rel}: {err.strip()}", erro=True)
                    prog.avancar(tam)
                    continue
            try:
                registrar_arquivo(pasta, man, ocupados, rel, tam, mtime, tmp, rodada)
            except OSError as e:
                log(f"Falha ao gravar {rel}: {e}", erro=True)
                if os.path.exists(tmp):
                    os.remove(tmp)
            prog.avancar(tam)
        if time.time() - ultimo_salvo > 30:
            salvar_json(os.path.join(pasta, MANIFESTO), man)
            ultimo_salvo = time.time()
    salvar_json(os.path.join(pasta, MANIFESTO), man)


def registrar_arquivo(pasta, man, ocupados, rel, tam, mtime, tmp, rodada):
    antigo = man["arquivos"].get(rel)
    nome = os.path.basename(rel)
    reg = {"tam": tam, "mtime": mtime, "visto": rodada}
    if eh_midia(rel):
        meta = descobrir_metadados(tmp, nome, mtime)
        d = dt.datetime.strptime(meta["data"], "%Y-%m-%d %H:%M:%S")
        desejado = os.path.join("Fotos e Videos", f"{d:%Y}", f"{d:%m} - {MESES[d.month]}",
                                nome_seguro(f"{d:%Y-%m-%d %H.%M.%S} - {nome}"))
        reg.update(meta)
        reg["tipo"] = "midia"
        reg["hash"] = hash_rapido(tmp)
        data_arquivo = d.timestamp()
    else:
        desejado = os.path.join("Arquivos", caminho_local_seguro(rel))
        reg["tipo"] = "arquivo"
        data_arquivo = mtime
    if antigo and antigo.get("local"):
        ocupados.discard(antigo["local"])
        velho = os.path.join(pasta, antigo["local"])
        if os.path.exists(velho):
            os.remove(velho)  # versao anterior do mesmo arquivo
    local = destino_unico(pasta, desejado, ocupados)
    final = os.path.join(pasta, local)
    os.makedirs(os.path.dirname(final), exist_ok=True)
    shutil.move(tmp, final)
    if data_arquivo > 0:
        os.utime(final, (data_arquivo, data_arquivo))
    reg["local"] = local
    ocupados.add(local)
    man["arquivos"][rel] = reg


def listar_apps_pendentes(adb, man, pasta):
    cmd = ("for p in $(pm list packages -3 | cut -d: -f2); do "
           "for a in $(pm path \"$p\" | cut -d: -f2); do "
           "echo \"$p|$(stat -c %s \"$a\")|$a\"; done; done")
    pacotes = {}
    for linha in adb.shell(cmd, timeout=1800).splitlines():
        partes = linha.strip().split("|")
        if len(partes) == 3 and partes[1].isdigit():
            pacotes.setdefault(partes[0], []).append((partes[2], int(partes[1])))
    pendentes = []
    for pkg, apks in pacotes.items():
        reg = man["apps"].get(pkg)
        tam_total = sum(t for _, t in apks)
        if reg and reg.get("tam") == tam_total and all(
                os.path.exists(os.path.join(pasta, a)) for a in reg["apks"]):
            continue
        for caminho, tam in apks:
            pendentes.append((pkg, caminho, tam))
    return pendentes


def copiar_apps(adb, pasta, man, pendentes, prog):
    por_pacote = {}
    for pkg, caminho, tam in pendentes:
        por_pacote.setdefault(pkg, []).append((caminho, tam))
    for pkg, apks in por_pacote.items():
        dest = os.path.join(pasta, "Apps", nome_seguro(pkg))
        shutil.rmtree(dest, ignore_errors=True)
        os.makedirs(dest, exist_ok=True)
        locais = []
        ok = True
        for caminho, tam in apks:
            local = os.path.join(dest, os.path.basename(caminho))
            adb.run(["pull", caminho, local], timeout=3600)
            if os.path.exists(local):
                locais.append(os.path.relpath(local, pasta))
            else:
                ok = False
            prog.avancar(tam)
        if ok:
            man["apps"][pkg] = {"apks": locais, "tam": sum(t for _, t in apks)}
        else:
            log(f"Falha ao copiar o app {pkg}", erro=True)


def backup_contatos(adb, pasta):
    out = adb.shell("content query --uri content://com.android.contacts/data "
                    "--projection raw_contact_id:mimetype:data1", timeout=600)
    contatos = {}
    for linha in out.splitlines():
        m = re.match(r"^Row: \d+ raw_contact_id=(\d+), mimetype=(\S+), data1=(.*)$", linha)
        if not m:
            continue
        cid, tipo, valor = m.groups()
        if valor == "NULL" or not valor.strip():
            continue
        c = contatos.setdefault(cid, {"nome": "", "tel": [], "email": []})
        if tipo.endswith("/name"):
            c["nome"] = valor
        elif tipo.endswith("/phone_v2"):
            c["tel"].append(valor)
        elif tipo.endswith("/email_v2"):
            c["email"].append(valor)
    contatos = [c for c in contatos.values() if c["tel"] or c["email"]]
    if not contatos:
        log("Contatos: o celular nao permitiu ler os contatos pelo ADB.", erro=True)
        print("  Contatos: nao foi possivel ler (use o Smart Switch, veja o LEIA-ME).")
        return
    esc = lambda s: s.replace("\\", "\\\\").replace(",", "\\,").replace(";", "\\;")
    pasta_c = os.path.join(pasta, "Contatos")
    os.makedirs(pasta_c, exist_ok=True)
    arq = os.path.join(pasta_c, "contatos.vcf")
    if os.path.isfile(arq):
        with open(arq, encoding="utf-8") as f:
            antes = f.read().count("BEGIN:VCARD")
        if len(contatos) < antes:  # celular zerado/menos contatos: guarda a lista antiga
            os.replace(arq, os.path.join(pasta_c, f"contatos_ate_{dt.datetime.now():%Y-%m-%d}.vcf"))
    with open(arq, "w", encoding="utf-8", newline="\r\n") as f:
        for c in contatos:
            nome = c["nome"] or (c["tel"] + c["email"])[0]
            f.write("BEGIN:VCARD\nVERSION:3.0\n")
            f.write(f"FN:{esc(nome)}\nN:{esc(nome)};;;;\n")
            for t in dict.fromkeys(c["tel"]):
                f.write(f"TEL;TYPE=CELL:{t}\n")
            for e in dict.fromkeys(c["email"]):
                f.write(f"EMAIL:{e}\n")
            f.write("END:VCARD\n")
    print(f"  Contatos: {len(contatos)} salvos.")


def ler_wifi_csv(caminho):
    redes = {}
    if os.path.isfile(caminho):
        with open(caminho, encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f, delimiter=";"):
                if row.get("rede"):
                    redes[row["rede"]] = {"seguranca": row.get("seguranca", ""), "senha": row.get("senha", "")}
    return redes


def _gravar_wifi_csv(arq, redes):
    with open(arq, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["rede", "seguranca", "senha"])
        for ssid, d in sorted(redes.items(), key=lambda x: x[0].lower()):
            w.writerow([ssid, d["seguranca"], d["senha"]])


def backup_wifi(adb, pasta, info):
    pasta_w = os.path.join(pasta, "Wi-Fi")
    os.makedirs(pasta_w, exist_ok=True)
    arq = os.path.join(pasta_w, "redes_wifi.csv")
    redes = ler_wifi_csv(arq)
    encontradas = {}

    # Com root da para ler as senhas direto do arquivo do sistema.
    if "uid=0" in adb.shell("su -c id", timeout=30):
        for p in ("/data/misc/apex/com.android.wifi/WifiConfigStore.xml", "/data/misc/wifi/WifiConfigStore.xml"):
            xml = adb.shell(f"su -c cat {p}", timeout=60)
            for bloco in re.findall(r"<Network>(.*?)</Network>", xml, re.S):
                ssid = re.search(r'<string name="SSID">(.*?)</string>', bloco)
                psk = re.search(r'<string name="PreSharedKey">(.*?)</string>', bloco)
                if ssid:
                    s = html.unescape(ssid.group(1)).strip('"')
                    senha = html.unescape(psk.group(1)).strip('"') if psk else ""
                    encontradas[s] = {"seguranca": "wpa2" if senha else "open", "senha": senha}

    # Sem root (Android 11+): pega o nome das redes salvas, sem a senha.
    out = adb.shell("cmd wifi list-networks", timeout=60)
    for linha in out.splitlines()[1:]:
        partes = linha.split()
        if len(partes) >= 3 and partes[0].isdigit():
            ssid = linha.split(None, 1)[1].rsplit(None, 1)[0].strip()
            seg = partes[-1].lower()
            tipo = "wpa3" if "sae" in seg else "open" if seg in ("open", "none") else "wpa2"
            encontradas.setdefault(ssid, {"seguranca": tipo, "senha": ""})

    for ssid, dados in encontradas.items():
        atual = redes.get(ssid)
        if not atual:
            redes[ssid] = dados
        elif dados["senha"]:
            atual["senha"] = dados["senha"]
    _gravar_wifi_csv(arq, redes)
    sem_senha = [s for s, d in redes.items() if not d["senha"] and d["seguranca"] != "open"]
    print(f"  Wi-Fi: {len(redes)} redes salvas.", end="")
    if sem_senha:
        print(f" {len(sem_senha)} sem senha -> preencha a coluna 'senha' em Wi-Fi/redes_wifi.csv"
              " (so precisa fazer uma vez).")
    else:
        print()
    if not encontradas and info["sdk"] < 30:
        print("  (Android abaixo do 11 nao permite listar as redes pelo ADB; preencha a planilha manualmente.)")


def backup_sistema(adb, pasta):
    p = os.path.join(pasta, "Sistema")
    os.makedirs(p, exist_ok=True)
    for ns in ("system", "secure", "global"):
        with open(os.path.join(p, f"configuracoes_{ns}.txt"), "w", encoding="utf-8") as f:
            f.write(adb.shell(f"settings list {ns}", timeout=60))
    with open(os.path.join(p, "apps_instalados.txt"), "w", encoding="utf-8") as f:
        f.write(adb.shell("pm list packages -3", timeout=120))


def gerar_indice_fotos(pasta, man):
    midias = [(r, d) for r, d in man["arquivos"].items() if d.get("tipo") == "midia"]
    midias.sort(key=lambda x: x[1].get("data", ""))
    with open(os.path.join(pasta, "indice_fotos.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["data", "arquivo_no_backup", "camera", "latitude", "longitude", "mapa",
                    "origem_da_data", "caminho_no_celular"])
        for rel, d in midias:
            mapa = f"https://maps.google.com/?q={d['lat']},{d['lon']}" if d.get("lat") is not None else ""
            w.writerow([d.get("data"), d["local"], d.get("camera") or "", d.get("lat") or "",
                        d.get("lon") or "", mapa, d.get("fonte_data"), rel])


# --------------------------------------------------------------------------- RESTAURACAO

def escolher_backup(destino, serial):
    if not os.path.isdir(destino):
        return None
    opcoes = [os.path.join(destino, n) for n in sorted(os.listdir(destino))
              if os.path.isfile(os.path.join(destino, n, MANIFESTO))]
    if not opcoes:
        return None
    if len(opcoes) == 1 and serial is None:
        return opcoes[0]
    mesmo = [o for o in opcoes if serial and o.endswith(f"({serial})")]
    if len(mesmo) == 1:
        print(f"\nBackup encontrado para este celular: {os.path.basename(mesmo[0])}")
        if perguntar("Usar este backup?"):
            return mesmo[0]
    print("\nBackups disponiveis:")
    for i, o in enumerate(opcoes, 1):
        print(f"  {i}) {os.path.basename(o)}")
    escolha = input("Numero do backup a restaurar: ").strip()
    if escolha.isdigit() and 1 <= int(escolha) <= len(opcoes):
        return opcoes[int(escolha) - 1]
    return None


def restaurar(adb, destino, com_apps=True):
    adb.esperar_celular()
    info = adb.info()
    print(f"\nCelular: {info['fabricante']} {info['modelo']} - Android {info['android']}")
    pasta = escolher_backup(destino, info["serial"])
    if not pasta:
        print(f"Nenhum backup encontrado em {destino}")
        return
    man = carregar_manifesto(pasta)
    log.abrir(os.path.join(pasta, "logs"), f"restauracao_{dt.datetime.now():%Y%m%d_%H%M%S}.txt")
    log(f"Restauracao iniciada no aparelho {info}")

    ultimo = man.get("ultimo_backup")
    arquivos = {r: d for r, d in man["arquivos"].items() if os.path.exists(os.path.join(pasta, d["local"]))}
    apagados = {r: d for r, d in arquivos.items() if ultimo and d.get("visto", "") < ultimo}
    if apagados:
        print(f"\n{len(apagados)} arquivo(s) do backup ja tinham sido apagados do celular antes do ultimo backup.")
        if not perguntar("Restaurar esses tambem?", padrao=False):
            for r in apagados:
                arquivos.pop(r)

    print("Verificando o que ja existe no celular...")
    no_celular = adb.listar_arquivos()
    enviar = [(r, d) for r, d in arquivos.items()
              if r not in no_celular or no_celular[r][0] != d["tam"]]

    apps = {}
    if com_apps and man.get("apps"):
        instalados = {l.split(":", 1)[1].strip() for l in adb.shell("pm list packages", timeout=120).splitlines()
                      if ":" in l}
        apps = {p: d for p, d in man["apps"].items() if p not in instalados}

    wifi = {s: d for s, d in ler_wifi_csv(os.path.join(pasta, "Wi-Fi", "redes_wifi.csv")).items()
            if d["senha"] or d["seguranca"] == "open"}

    bytes_arq = sum(d["tam"] for _, d in enviar)
    bytes_apps = sum(d["tam"] for d in apps.values())
    vel = man.get("velocidade", VELOCIDADE_PADRAO)
    estimativa = (bytes_arq + bytes_apps) / vel + len(enviar) * CUSTO_POR_ARQUIVO * 2 + len(apps) * 5

    print("\n============== RESTAURACAO ==============")
    print(f"  Redes Wi-Fi a cadastrar:   {len(wifi)}")
    print(f"  Aplicativos a reinstalar:  {len(apps)} ({tamanho_legivel(bytes_apps)})")
    print(f"  Arquivos a devolver:       {len(enviar)} ({tamanho_legivel(bytes_arq)})")
    print(f"  Tempo estimado:            ~{tempo_legivel(estimativa)}")
    print("=========================================")
    print("Dica: NAO abra o WhatsApp antes de terminar, para ele achar o backup local das conversas.")
    if not perguntar("Iniciar a restauracao?"):
        return

    try:
        if wifi:
            print("\nCadastrando redes Wi-Fi...")
            for ssid, d in wifi.items():
                args = [ssid, d["seguranca"] or "wpa2"] + ([d["senha"]] if d["senha"] else [])
                q = " ".join(shlex.quote(a) for a in args)
                out = adb.shell(f"cmd wifi add-network {q}", timeout=60)
                if "nknown" in out or "rror" in out:
                    out = adb.shell(f"cmd wifi connect-network {q}", timeout=60)
                falhou = "nknown" in out or "rror" in out or "xception" in out
                print(f"  {'ERRO' if falhou else 'ok  '} {ssid}")
                if falhou:
                    log(f"Wi-Fi {ssid}: {out.strip()}", erro=True)

        if apps:
            prog = Progresso(bytes_apps, len(apps), "Reinstalando aplicativos...")
            for pkg, d in apps.items():
                apks = [os.path.join(pasta, a) for a in d["apks"]]
                rc, out, err = adb.run(["install-multiple", "-r"] + apks, timeout=1800)
                if "Success" not in out:
                    log(f"App {pkg}: {(out + err).strip()}", erro=True)
                prog.avancar(d["tam"])
            prog.fim()

        if enviar:
            prog = Progresso(bytes_arq, len(enviar), "Devolvendo arquivos para o celular...")
            for rel, d in sorted(enviar):
                local = os.path.join(pasta, d["local"])
                rc, out, err = adb.run(["push", local, f"{RAIZ}/{rel}"], timeout=7200)
                if rc != 0:
                    log(f"Falha ao enviar {rel}: {err.strip()}", erro=True)
                prog.avancar(d["tam"])
            prog.fim()
            # pede para a galeria reindexar (o reinicio do celular garante)
            adb.shell("content call --uri content://media --method scan_volume --arg external_primary", timeout=600)

        contatos = os.path.join(pasta, "Contatos", "contatos.vcf")
        if os.path.isfile(contatos):
            adb.run(["push", contatos, f"{RAIZ}/Download/contatos_backup.vcf"], timeout=120)
            print("\nContatos: o arquivo 'contatos_backup.vcf' foi colocado na pasta Download.")
            print("  Abra o app Contatos > Configuracoes > Importar > escolha esse arquivo.")
    except KeyboardInterrupt:
        print("\n\nInterrompido. Rode a restauracao de novo para continuar de onde parou.")
        return

    print("\nRESTAURACAO CONCLUIDA. Reinicie o celular para a galeria mostrar todas as fotos.")
    if log.erros:
        print(f"{len(log.erros)} item(ns) com problema (detalhes na pasta 'logs' do backup).")
    log("Restauracao concluida")


# --------------------------------------------------------------------------- instalacao automatica

URLS_ADB = {
    "win32": "https://dl.google.com/android/repository/platform-tools-latest-windows.zip",
    "darwin": "https://dl.google.com/android/repository/platform-tools-latest-darwin.zip",
    "linux": "https://dl.google.com/android/repository/platform-tools-latest-linux.zip",
}


def instalar_pacotes(pacotes):
    """Instala pacotes do Python com o pip (usado so na primeira vez)."""
    print(f"Instalando componentes: {', '.join(pacotes)} (so na primeira vez)...")
    if subprocess.run([sys.executable, "-m", "pip", "--version"], capture_output=True).returncode != 0:
        subprocess.run([sys.executable, "-m", "ensurepip", "--upgrade"], capture_output=True)
    for extra in ([], ["--user"]):
        r = subprocess.run([sys.executable, "-m", "pip", "install", "--quiet",
                            "--disable-pip-version-check", *extra, *pacotes])
        if r.returncode == 0:
            import importlib
            import site
            importlib.invalidate_caches()
            try:
                usuario = site.getusersitepackages()
                if usuario not in sys.path:
                    sys.path.append(usuario)
            except Exception:
                pass
            return True
    return False


def preparar_dependencias():
    faltando = []
    for modulo, pacote in (("PIL", "pillow"), ("pillow_heif", "pillow-heif")):
        try:
            __import__(modulo)
        except ImportError:
            faltando.append(pacote)
    if faltando and not instalar_pacotes(faltando):
        print("Aviso: nao consegui instalar", ", ".join(faltando),
              "- as datas das fotos serao lidas so pelo nome do arquivo.")


def baixar_adb():
    plataforma = "linux" if sys.platform.startswith("linux") else sys.platform
    url = os.environ.get("BACKUP_CELULAR_ADB_URL") or URLS_ADB.get(plataforma)
    if not url:
        return None
    print("\nBaixando as ferramentas de conexao do Android (SDK Platform-Tools, do Google)...")
    print("Ao continuar voce concorda com os termos de uso do Android SDK do Google.")
    destino_zip = os.path.join(PASTA_SCRIPT, "platform-tools.zip")

    def progresso(blocos, tam_bloco, total):
        if total > 0:
            sys.stdout.write(f"\r  {min(100, blocos * tam_bloco * 100 // total)}%   ")
            sys.stdout.flush()
    try:
        urllib.request.urlretrieve(url, destino_zip, progresso)
        print()
        with zipfile.ZipFile(destino_zip) as z:
            z.extractall(PASTA_SCRIPT)
        os.remove(destino_zip)
    except Exception as e:
        print(f"\nFalha no download: {e}")
        return None
    exe = achar_adb()
    if exe and os.name != "nt":
        os.chmod(exe, 0o755)
    return exe


# --------------------------------------------------------------------------- mensagens e chamadas

def _mesclar_csv(caminho, cabecalho, linhas_novas, chave):
    """Junta com o historico ja salvo (para nao perder nada se o celular foi zerado)."""
    existentes = []
    if os.path.isfile(caminho):
        with open(caminho, encoding="utf-8-sig", newline="") as f:
            existentes = list(csv.reader(f, delimiter=";"))[1:]
    vistos, todas = set(), []
    for linha in existentes + linhas_novas:
        k = chave(linha)
        if k not in vistos:
            vistos.add(k)
            todas.append(linha)
    todas.sort(key=lambda l: l[0], reverse=True)
    with open(caminho, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(cabecalho)
        w.writerows(todas)
    return len(todas)


def _data_ms(ms):
    try:
        return dt.datetime.fromtimestamp(int(ms) / 1000).strftime("%Y-%m-%d %H:%M:%S")
    except (ValueError, OSError):
        return ms


def backup_mensagens(adb, pasta):
    """Historico de chamadas e SMS (somente leitura; depende do celular permitir pelo ADB)."""
    p = os.path.join(pasta, "Mensagens e Chamadas")
    tipos_ch = {"1": "recebida", "2": "feita", "3": "perdida", "4": "correio de voz",
                "5": "recusada", "6": "bloqueada"}
    out = adb.shell("content query --uri content://call_log/calls "
                    "--projection date:duration:type:number:name", timeout=600)
    chamadas = [[_data_ms(d), tipos_ch.get(t, t), num, "" if nome == "NULL" else nome, dur]
                for d, dur, t, num, nome in re.findall(
                    r"^Row: \d+ date=(\d+), duration=(\d+), type=(\d+), number=(.*?), name=(.*)$", out, re.M)]
    out = adb.shell("content query --uri content://sms --projection date:type:address:body", timeout=900)
    sms = []
    for linha in out.splitlines():
        m = re.match(r"^Row: \d+ date=(\d+), type=(\d+), address=(.*?), body=(.*)$", linha)
        if m:
            d, t, end, corpo = m.groups()
            sms.append([_data_ms(d), {"1": "recebida", "2": "enviada"}.get(t, t), end, corpo])
        elif sms and not linha.startswith("Row:"):
            sms[-1][3] += "\n" + linha  # mensagem com quebra de linha
    partes = []
    if chamadas:
        os.makedirs(p, exist_ok=True)
        n = _mesclar_csv(os.path.join(p, "chamadas.csv"), ["data", "tipo", "numero", "nome", "duracao_seg"],
                         chamadas, lambda l: (l[0], l[2], l[1]))
        partes.append(f"{n} chamadas")
    if sms:
        os.makedirs(p, exist_ok=True)
        n = _mesclar_csv(os.path.join(p, "sms.csv"), ["data", "tipo", "numero", "mensagem"],
                         sms, lambda l: (l[0], l[2], l[1]))
        partes.append(f"{n} SMS")
    if partes:
        print(f"  Historico salvo: {', '.join(partes)}.")
    else:
        print("  SMS/chamadas: este celular nao libera pelo ADB (use o Smart Switch, veja o LEIA-ME).")


# --------------------------------------------------------------------------- fotos repetidas e galeria

def hash_rapido(caminho):
    """Impressao digital do arquivo (tamanho + inicio + fim) para achar repetidos rapido."""
    h = hashlib.sha1()
    try:
        tam = os.path.getsize(caminho)
        h.update(str(tam).encode())
        with open(caminho, "rb") as f:
            h.update(f.read(1024 * 1024))
            if tam > 1024 * 1024:
                f.seek(-65536, os.SEEK_END)
                h.update(f.read())
    except OSError:
        return None
    return h.hexdigest()


def relatorio_duplicadas(pasta, man):
    grupos, mudou = {}, False
    for rel, d in man["arquivos"].items():
        if d.get("tipo") != "midia":
            continue
        if not d.get("hash"):
            d["hash"] = hash_rapido(os.path.join(pasta, d["local"]))
            mudou = True
        if d["hash"]:
            grupos.setdefault(d["hash"], []).append((rel, d))
    if mudou:
        salvar_json(os.path.join(pasta, MANIFESTO), man)
    repetidos = [g for g in grupos.values() if len(g) > 1]
    with open(os.path.join(pasta, "duplicadas.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["grupo", "data", "tamanho", "arquivo_no_backup", "caminho_no_celular"])
        for i, g in enumerate(repetidos, 1):
            for rel, d in g:
                w.writerow([i, d.get("data"), tamanho_legivel(d["tam"]), d["local"], rel])
    return sum(len(g) - 1 for g in repetidos)


_HEIF_OK = None


def _abrir_imagem(caminho):
    global _HEIF_OK
    from PIL import Image
    if _HEIF_OK is None:
        try:
            import pillow_heif
            pillow_heif.register_heif_opener()
            _HEIF_OK = True
        except ImportError:
            _HEIF_OK = False
    return Image.open(caminho)


def miniatura(pasta, local):
    nome = hashlib.sha1(local.encode("utf-8")).hexdigest()[:20] + ".jpg"
    rel = os.path.join(".miniaturas", nome)
    final = os.path.join(pasta, rel)
    if os.path.exists(final):
        return rel
    try:
        from PIL import ImageOps
        with _abrir_imagem(os.path.join(pasta, local)) as im:
            im = ImageOps.exif_transpose(im)
            im.thumbnail((320, 320))
            os.makedirs(os.path.dirname(final), exist_ok=True)
            im.convert("RGB").save(final, "JPEG", quality=70)
        return rel
    except Exception:
        return None


def _legenda(data):
    return f"{data[8:10]}/{data[5:7]} {data[11:16]}" if len(data) >= 16 else data


def gerar_galeria(pasta, man):
    midias = sorted(((d.get("data", ""), rel, d) for rel, d in man["arquivos"].items()
                     if d.get("tipo") == "midia" and os.path.exists(os.path.join(pasta, d["local"]))),
                    reverse=True)
    if not midias:
        return
    try:
        __import__("PIL")
        tem_pil = True
    except ImportError:
        tem_pil = False
    sem_mini = [d for _, _, d in midias if tem_pil and os.path.splitext(d["local"])[1].lower() in EXT_FOTO
                and not os.path.exists(os.path.join(pasta, ".miniaturas",
                                                    hashlib.sha1(d["local"].encode("utf-8")).hexdigest()[:20] + ".jpg"))]
    prog = Progresso(len(sem_mini), len(sem_mini), "Gerando miniaturas da galeria...") if sem_mini else None
    url = lambda c: urllib.parse.quote(c.replace(os.sep, "/"))
    esc = html.escape
    meses, anos = {}, []
    for data, rel, d in midias:
        meses.setdefault(data[:7], []).append((rel, d))
    n_fotos = sum(1 for _, _, d in midias if os.path.splitext(d["local"])[1].lower() in EXT_FOTO)
    corpo = []
    for mes, itens in meses.items():
        ano, m = mes.split("-") if "-" in mes else (mes, "01")
        if ano not in anos:
            anos.append(ano)
            corpo.append(f'<h2 id="a{ano}">{ano}</h2>')
        corpo.append(f'<h3>{MESES[int(m)]} de {ano} <small>{len(itens)} itens</small></h3><div class="grade">')
        for rel, d in itens:
            ext = os.path.splitext(d["local"])[1].lower()
            mini = None
            if ext in EXT_FOTO and tem_pil:
                novo = d in sem_mini
                mini = miniatura(pasta, d["local"])
                if novo and prog:
                    prog.avancar(1)
            dica = esc(f"{d.get('data')}  {d.get('camera') or ''}\n{rel}")
            capa = (f'<img loading="lazy" src="{url(mini)}" alt="">' if mini
                    else f'<span class="ico">{"&#9654;" if ext in EXT_VIDEO else esc(ext)}</span>')
            mapa = (f'<a class="pin" target="_blank" title="Ver no mapa" '
                    f'href="https://maps.google.com/?q={d["lat"]},{d["lon"]}">&#128205;</a>'
                    if d.get("lat") is not None else "")
            corpo.append(f'<div class="item"><a href="{url(d["local"])}" target="_blank" title="{dica}">{capa}</a>'
                         f'<div class="leg">{esc(_legenda(d.get("data", "")))}{mapa}</div></div>')
        corpo.append("</div>")
    if prog:
        prog.fim()
    nav = " ".join(f'<a href="#a{a}">{a}</a>' for a in anos)
    pagina = f"""<!DOCTYPE html><html lang="pt-br"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Galeria do backup</title>
<style>
body{{font-family:system-ui,Segoe UI,Arial,sans-serif;margin:0;background:#f4f4f6;color:#222}}
header{{position:sticky;top:0;background:#1f2937;color:#fff;padding:12px 20px;z-index:2}}
header h1{{font-size:18px;margin:0 0 6px}} header a{{color:#93c5fd;margin-right:10px;text-decoration:none}}
main{{padding:0 20px 40px}} h2{{margin:28px 0 0;font-size:26px}} h3{{font-weight:600;margin:18px 0 8px}}
small{{color:#777;font-weight:400;font-size:13px}}
.grade{{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px}}
.item{{background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 1px 2px #0002}}
.item img,.ico{{width:100%;aspect-ratio:1;object-fit:cover;display:flex;align-items:center;justify-content:center}}
.ico{{background:#e5e7eb;color:#555;font-size:28px}}
.leg{{font-size:12px;padding:4px 6px;display:flex;justify-content:space-between}} .pin{{text-decoration:none}}
</style></head><body><header><h1>Galeria do backup - {esc(man.get("aparelho", {}).get("modelo", ""))}
<small style="color:#ccc">{n_fotos} fotos, {len(midias) - n_fotos} videos</small></h1>{nav}</header>
<main>{"".join(corpo)}</main></body></html>"""
    with open(os.path.join(pasta, "galeria.html"), "w", encoding="utf-8") as f:
        f.write(pagina)


# --------------------------------------------------------------------------- assistente de senhas Wi-Fi

def _senha_na_tela(xml):
    nos = [dict(re.findall(r'([\w-]+)="([^"]*)"', a)) for a in re.findall(r"<node ([^>]*?)/?>", xml)]
    textos = [(html.unescape(n.get("text", "")).strip(), n) for n in nos]
    rotulos = ("senha", "password", "palavra-passe", "contrasena", "contraseña")

    def valida(t):
        return 8 <= len(t) <= 63 and not set(t) <= set("•●*·.") and t.lower() not in rotulos

    for t, n in textos:
        rid = n.get("resource-id", "").lower()
        if ("password" in rid or "senha" in rid) and n.get("password") != "true" and valida(t):
            return t
    for i, (t, _) in enumerate(textos):
        if t.lower() in rotulos:
            for t2, n2 in textos[i + 1:i + 4]:
                if n2.get("password") != "true" and valida(t2):
                    return t2
    return None


def _senha_no_qr(adb):
    try:
        import cv2
        import numpy
    except ImportError:
        if not instalar_pacotes(["opencv-python-headless"]):
            return None
        try:
            import cv2
            import numpy
        except ImportError:
            return None
    cmd = [adb.exe] + (["-s", adb.serial] if adb.serial else []) + ["exec-out", "screencap", "-p"]
    try:
        png = subprocess.run(cmd, capture_output=True, timeout=30).stdout
        img = cv2.imdecode(numpy.frombuffer(png, numpy.uint8), cv2.IMREAD_COLOR)
        texto, _, _ = cv2.QRCodeDetector().detectAndDecode(img)
    except Exception:
        return None
    m = re.search(r"(?:^WIFI:|;)P:((?:\\.|[^;\\])*)", texto or "")
    return re.sub(r"\\(.)", r"\1", m.group(1)) if m else None


def assistente_wifi(adb, destino):
    adb.esperar_celular()
    info = adb.info()
    pasta = escolher_backup(destino, info["serial"]) or pasta_do_aparelho(destino, info)
    arq = os.path.join(pasta, "Wi-Fi", "redes_wifi.csv")
    print("\nAtualizando a lista de redes salvas no celular...")
    backup_wifi(adb, pasta, info)
    redes = ler_wifi_csv(arq)
    faltam = [s for s, d in redes.items() if not d["senha"] and d["seguranca"] != "open"]
    if not faltam:
        print("Todas as redes ja tem senha salva.")
        return
    print(f"""
{len(faltam)} rede(s) sem senha. Vou abrir a tela de Wi-Fi no celular.
Para cada rede, no celular:
  * toque na engrenagem da rede e depois em "Codigo QR"   (eu leio o QR sozinho), OU
  * toque no olho ao lado da senha e use a digital       (eu leio o texto da tela).
Depois aperte Enter aqui. Tambem pode digitar a senha direto, ou 'p' para pular.""")
    adb.shell("am start -a android.settings.WIFI_SETTINGS", timeout=30)
    for ssid in faltam:
        while True:
            try:
                r = input(f"\nRede '{ssid}' - deixe a senha/QR na tela e aperte Enter: ")
            except EOFError:
                return
            if r.strip().lower() == "p":
                break
            senha = r if r else None
            if not senha:
                adb.shell("uiautomator dump /data/local/tmp/tela.xml", timeout=30)
                senha = _senha_na_tela(adb.shell("cat /data/local/tmp/tela.xml; rm -f /data/local/tmp/tela.xml"))
                if not senha:
                    print("  Nao achei a senha no texto da tela, tentando ler o codigo QR...")
                    senha = _senha_no_qr(adb)
                if not senha:
                    print("  Nao consegui ler. Mostre a senha/QR na tela e tente de novo, ou digite a senha.")
                    continue
                if not perguntar(f"  Encontrei a senha: {senha}   Esta certa?"):
                    continue
            redes[ssid]["senha"] = senha
            redes[ssid]["seguranca"] = redes[ssid]["seguranca"] or "wpa2"
            _gravar_wifi_csv(arq, redes)
            print("  Salva!")
            break
    print("\nPronto. As senhas ficam no pendrive e serao usadas na restauracao.")


# --------------------------------------------------------------------------- liberar espaco / verificar

def liberar_espaco(adb, destino):
    adb.esperar_celular()
    info = adb.info()
    pasta = escolher_backup(destino, info["serial"])
    if not pasta:
        print("Faca um backup primeiro.")
        return
    man = carregar_manifesto(pasta)
    r = input("\nApagar do celular fotos/videos com mais de quantos meses? [12]: ").strip()
    meses = int(r) if r.isdigit() else 12
    limite = (dt.datetime.now() - dt.timedelta(days=30 * meses)).strftime("%Y-%m-%d")
    print("Conferindo o que esta seguro no backup...")
    no_cel = adb.listar_arquivos()
    cands, por_ano = [], {}
    for rel, d in man["arquivos"].items():
        local = os.path.join(pasta, d.get("local", ""))
        if (d.get("tipo") == "midia" and d.get("data", "9") < limite and rel in no_cel
                and no_cel[rel][0] == d["tam"] and os.path.isfile(local) and os.path.getsize(local) == d["tam"]):
            cands.append(rel)
            ano = por_ano.setdefault(d["data"][:4], [0, 0])
            ano[0] += 1
            ano[1] += d["tam"]
    if not cands:
        print("Nada para apagar (so apago o que ja esta conferido no backup).")
        return
    print("\nFotos/videos que estao no backup e podem sair do celular:")
    for ano in sorted(por_ano):
        print(f"  {ano}: {por_ano[ano][0]} itens ({tamanho_legivel(por_ano[ano][1])})")
    total = sum(v[1] for v in por_ano.values())
    print(f"  TOTAL: {len(cands)} itens, libera {tamanho_legivel(total)}")
    print("Eles continuam no pendrive e na galeria.html. Na restauracao, voce escolhe se quer de volta.")
    if input("Digite APAGAR para confirmar: ").strip().upper() != "APAGAR":
        print("Cancelado.")
        return
    agora = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    for i in range(0, len(cands), 50):
        lote = cands[i:i + 50]
        adb.shell("rm -f " + " ".join(shlex.quote(f"{RAIZ}/{r}") for r in lote), timeout=300)
        for r in lote:
            man["arquivos"][r]["liberado"] = agora
    salvar_json(os.path.join(pasta, MANIFESTO), man)
    adb.shell("content call --uri content://media --method scan_volume --arg external_primary", timeout=600)
    print(f"Pronto: {tamanho_legivel(total)} liberados. Reinicie o celular se a galeria ainda mostrar as fotos.")


def verificar_backup(destino):
    pasta = escolher_backup(destino, None)
    if not pasta:
        print(f"Nenhum backup encontrado em {destino}")
        return
    man = carregar_manifesto(pasta)
    print("\nConferindo os arquivos do backup...")
    itens = list(man["arquivos"].items())
    prog = Progresso(len(itens), len(itens), "")
    problemas = []
    for rel, d in itens:
        local = os.path.join(pasta, d.get("local", ""))
        if not os.path.isfile(local):
            problemas.append((rel, "faltando"))
        elif os.path.getsize(local) != d["tam"]:
            problemas.append((rel, "tamanho diferente (corrompido?)"))
        prog.avancar(1)
    prog.fim()
    apps_ruins = [p for p, d in man.get("apps", {}).items()
                  if not all(os.path.isfile(os.path.join(pasta, a)) for a in d["apks"])]
    print(f"\n  Arquivos conferidos: {len(itens)}   com problema: {len(problemas)}")
    print(f"  Apps conferidos:     {len(man.get('apps', {}))}   com problema: {len(apps_ruins)}")
    for rel, motivo in problemas[:20]:
        print(f"    - {rel}: {motivo}")
    if len(problemas) > 20:
        print(f"    ... e mais {len(problemas) - 20}")
    if (problemas or apps_ruins) and perguntar("Marcar para copiar de novo no proximo backup?"):
        for rel, _ in problemas:
            man["arquivos"][rel]["mtime"] = -1  # forca copiar de novo, sem esquecer o registro
        for p in apps_ruins:
            man["apps"][p]["tam"] = -1
        salvar_json(os.path.join(pasta, MANIFESTO), man)
        print("Ok. Conecte o celular e faca um backup (os que ainda estiverem no celular serao copiados).")
    elif not problemas and not apps_ruins:
        print("Tudo certo com o backup!")


def modo_automatico(adb, destino, com_apps):
    global AUTO
    AUTO = True
    print("\nMODO AUTOMATICO: toda vez que o celular for conectado (com depuracao USB),")
    print("o backup comeca sozinho. Deixe esta janela aberta. Ctrl+C para sair.")
    while True:
        adb.serial = None
        log.erros = []
        fazer_backup(adb, destino, com_apps)
        sys.stdout.write("\a")
        print("\nPode desconectar o celular. Aguardando a proxima conexao...")
        while True:
            rc, out, _ = ADB(adb.exe).run(["devices"], timeout=20)
            if f"{adb.serial}\tdevice" not in out:
                break
            time.sleep(3)


# --------------------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(description="Backup local de celular Android via ADB")
    ap.add_argument("acao", nargs="?", choices=["backup", "restaurar", "wifi", "liberar", "verificar",
                                                "galeria", "automatico"])
    ap.add_argument("--destino", default=os.path.join(PASTA_SCRIPT, "Backups"))
    ap.add_argument("--sem-apps", action="store_true")
    ap.add_argument("--adb")
    args = ap.parse_args()

    print(f"=== Backup Celular v{VERSAO} ===")
    preparar_dependencias()
    exe = achar_adb(args.adb) or baixar_adb()
    if not exe:
        print("\nNao consegui obter o 'adb'. Baixe o 'SDK Platform-Tools' do Google e extraia a pasta\n"
              f"'platform-tools' dentro de: {PASTA_SCRIPT}")
        return 1

    acao = args.acao
    if not acao:
        print("""
  1) Fazer backup do celular
  2) Restaurar backup no celular
  3) Assistente de senhas Wi-Fi
  4) Liberar espaco no celular (apaga fotos antigas que ja estao no backup)
  5) Verificar se o backup esta integro
  6) Abrir a galeria de fotos do backup
  7) Modo automatico (faz backup sempre que conectar o celular)
  0) Sair""")
        acao = {"1": "backup", "2": "restaurar", "3": "wifi", "4": "liberar", "5": "verificar",
                "6": "galeria", "7": "automatico"}.get(input("Escolha: ").strip())
        if not acao:
            return 0
    adb = ADB(exe)
    com_apps = not args.sem_apps
    try:
        if acao == "backup":
            fazer_backup(adb, args.destino, com_apps)
        elif acao == "restaurar":
            restaurar(adb, args.destino, com_apps)
        elif acao == "wifi":
            assistente_wifi(adb, args.destino)
        elif acao == "liberar":
            liberar_espaco(adb, args.destino)
        elif acao == "verificar":
            verificar_backup(args.destino)
        elif acao == "galeria":
            pasta = escolher_backup(args.destino, None)
            if pasta:
                gerar_galeria(pasta, carregar_manifesto(pasta))
                import pathlib
                webbrowser.open(pathlib.Path(pasta, "galeria.html").resolve().as_uri())
        elif acao == "automatico":
            modo_automatico(adb, args.destino, com_apps)
    except KeyboardInterrupt:
        print("\nCancelado.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Genera los PDF de soluciones y los datos de la aplicación a partir de contenido/*.md

Uso:  python scripts/construir.py [2026-1 2026-2 ...] [--sin-pdf]
Requiere: pymupdf y Pillow (pip install pymupdf pillow) y pdflatex.

Formato de contenido/AAAA-E.md (E = 1, 2 o 4):

    @@ número | bloque | título [| auto  ó  pág:y0-y1; pág:y0-y1]
    enunciado (o nada, si el enunciado se recorta del PDF oficial)
    ---
    solución

El bloque debe coincidir con el del tema principal de la pregunta, que está en
contenido/clasificacion.txt. El programa oficial está en contenido/temario.txt.

Marcado admitido: párrafos, **negrita**, *cursiva*, `código`, listas (- y 1.),
tablas con |, bloques ```, fórmulas $...$ y $$...$$, e imágenes
![pie](fig:nombre)  -> contenido/figuras/nombre.tex (TikZ)
![pie](rec:pág:x0,y0,x1,y1) -> recorte del PDF oficial (fracciones de página)
"""
import html
import json
import pathlib
import re
import subprocess
import sys
import unicodedata

import pymupdf
from PIL import Image

RAIZ = pathlib.Path(__file__).resolve().parent.parent
CONT = RAIZ / "contenido"
EXAM = RAIZ / "exámenes"
DATOS = RAIZ / "app" / "datos"
IMG = RAIZ / "app" / "img"
TMP = RAIZ / ".build"
NOMBRE = {1: "primer ejercicio", 2: "segundo ejercicio", 4: "cuarto ejercicio"}
BLOQUES = {
    1: {"I": "Producción estadística oficial", "II": "Inferencia y modelización", "III": "Almacenamiento y modelos de datos",
        "IV": "Cuentas nacionales", "V": "Demografía", "VI": "Derecho", "X": "Fuera del temario de este ejercicio"},
    4: {"I": "Producción estadística: métodos avanzados", "II": "Inferencia y modelización", "III": "Almacenamiento y modelos de datos",
        "IV": "Procesamiento de datos", "X": "Fuera del temario de este ejercicio"},
}
BLOQUES[2] = {k: v for k, v in BLOQUES[1].items() if k != "VI"}


def filas(nombre):
    """Líneas «a | b | c» de un fichero de contenido/, sin comentarios."""
    return [[c.strip() for c in l.split("|", 2)] for l in (CONT / nombre).read_text(encoding="utf8").splitlines() if l.strip() and l[0] != "#"]


TEMARIO = {c: {"id": c, "nombre": n, "texto": t} for c, n, t in filas("temario.txt")}
TEMAS = {q: c.split() for q, c, _ in filas("clasificacion.txt")}


def bloque_de(tema, e):
    """Bloque que corresponde a un tema en el ejercicio e; X si hoy no entra en él."""
    parte, b = tema.split("-")[:2]
    return b if parte == ("E" if e == 4 else "C") else "X"


def rotulo(tema):
    parte, b, *n = tema.split("-")
    nombre = TEMARIO[tema]["nombre"]
    return nombre if parte == "X" else f"{'Temario específico, tema' if parte == 'E' else 'Tema'} {b}.{n[0]}. {nombre}"


# ---------------------------------------------------------------- análisis
def leer(ruta):
    preguntas, actual = [], None
    for linea in ruta.read_text(encoding="utf8").splitlines():
        if linea.startswith("@@ "):
            c = [x.strip() for x in linea[3:].split("|")]
            actual = {"n": int(c[0]), "bloque": c[1], "titulo": c[2], "recorte": c[3] if len(c) > 3 else "", "partes": [[], []], "k": 0}
            preguntas.append(actual)
        elif actual is None:
            continue
        elif linea.strip() == "---" and actual["k"] == 0:
            actual["k"] = 1
        else:
            actual["partes"][actual["k"]].append(linea)
    return preguntas


def bloques(lineas):
    """Convierte líneas en una lista de nodos (tipo, datos)."""
    out, i = [], 0
    while i < len(lineas):
        l = lineas[i]
        s = l.strip()
        if not s:
            i += 1
        elif s.startswith("```"):
            j = i + 1
            while j < len(lineas) and not lineas[j].strip().startswith("```"):
                j += 1
            out.append(("codigo", "\n".join(lineas[i + 1:j])))
            i = j + 1
        elif s.startswith("$$"):
            j, buf = i, s[2:]
            while not buf.rstrip().endswith("$$"):
                j += 1
                if j >= len(lineas):
                    raise ValueError("fórmula sin cerrar: " + s)
                buf += "\n" + lineas[j]
            out.append(("formula", buf.rstrip()[:-2].strip()))
            i = j + 1
        elif s.startswith("|"):
            filas = []
            while i < len(lineas) and lineas[i].strip().startswith("|"):
                filas.append(lineas[i].strip())
                i += 1
            celdas = [[c.strip().replace("¦", "|") for c in trocear(f)] for f in filas]
            cab = len(celdas) > 1 and all(re.fullmatch(r":?-+:?", c) for c in celdas[1])
            out.append(("tabla", (celdas[0] if cab else None, celdas[2:] if cab else celdas)))
        elif m := re.fullmatch(r"!\[(.*?)\]\((fig|rec):(.+?)\)", s):
            out.append(("imagen", m.groups()))
            i += 1
        elif s.startswith("### "):
            out.append(("titulo", s[4:]))
            i += 1
        elif re.match(r"(- |\d+\. )", s):
            orden = int(s.split(".")[0]) if s[0] != "-" else 0
            items = []
            while i < len(lineas):
                t = lineas[i]
                m = re.match(r" ?(- |\d+\. )(.*)", t)
                if m and (m[1][0] != "-") == bool(orden):
                    items.append([m[2]])
                    i += 1
                elif items and t.startswith("$$"):  # fórmula pegada al elemento
                    while True:
                        items[-1].append(lineas[i])
                        i += 1
                        if items[-1][-1].rstrip().endswith("$$") and items[-1][-1].strip() != "$$" or i >= len(lineas):
                            break
                elif items and t.startswith("  "):
                    items[-1].append(t[3:] if orden and t.startswith("   ") else t[2:])
                    i += 1
                elif not t.strip() and i + 1 < len(lineas) and lineas[i + 1].startswith("  "):
                    items[-1].append("")
                    i += 1
                else:
                    break
            if not items:
                raise ValueError("lista mal formada: " + lineas[i])
            out.append(("lista", (orden, [bloques(x) for x in items])))
        else:
            buf = [s]
            i += 1
            while i < len(lineas) and lineas[i].strip() and not re.match(r"\s*(\$\$|\||```|!\[|### |- |\d+\. )", lineas[i]):
                buf.append(lineas[i].strip())
                i += 1
            out.append(("parrafo", " ".join(buf)))
    return out


def trocear(fila):
    """Divide una fila por | respetando las fórmulas."""
    fila = fila.strip()[1:]
    if fila.endswith("|"):
        fila = fila[:-1]
    celdas, act, mat = [], "", False
    for ch in fila:
        if ch == "$":
            mat = not mat
        if ch == "|" and not mat:
            celdas.append(act)
            act = ""
        else:
            act += ch
    return celdas + [act]


def mate(t):
    return re.sub(r"(?<=\d)(?<!_\d),(?=\d)", "{,}", t).replace("‰", r"\text{‰}")


TOK = re.compile(r"(\$[^$]+\$|`[^`]+`|\*\*.+?\*\*(?!\*)|(?<![\w*])\*[^*\s][^*]*\*(?![\w*]))")


# ---------------------------------------------------------------- HTML
def h_inline(t):
    out = ""
    for p in TOK.split(t):
        if not p:
            continue
        if p[0] == "$" and len(p) > 2:
            out += r"\(" + html.escape(mate(p[1:-1]), quote=False) + r"\)"
        elif p[0] == "`" and len(p) > 2:
            out += "<code>" + html.escape(p[1:-1], quote=False) + "</code>"
        elif p.startswith("**") and len(p) > 4:
            out += "<strong>" + h_inline(p[2:-2]) + "</strong>"
        elif p[0] == "*" and len(p) > 2:
            out += "<em>" + h_inline(p[1:-1]) + "</em>"
        else:
            out += html.escape(p, quote=False)
    return out


def h(nodos, ctx):
    o = []
    for tipo, d in nodos:
        if tipo == "parrafo":
            o.append(f"<p>{h_inline(d)}</p>")
        elif tipo == "titulo":
            o.append(f"<h4>{h_inline(d)}</h4>")
        elif tipo == "formula":
            o.append(r'<div class="f">\[' + html.escape(mate(d), quote=False) + r"\]</div>")
        elif tipo == "codigo":
            o.append(f"<pre><code>{html.escape(d, quote=False)}</code></pre>")
        elif tipo == "lista":
            et = "ol" if d[0] else "ul"
            it = "".join("<li>" + (h_inline(x[0][1]) + h(x[1:], ctx) if x and x[0][0] == "parrafo" else h(x, ctx)) + "</li>" for x in d[1])
            ini = f' start="{d[0]}"' if d[0] > 1 else ""
            o.append(f"<{et}{ini}>{it}</{et}>")
        elif tipo == "tabla":
            cab, filas = d
            t = ""
            if cab:
                t += "<thead><tr>" + "".join(f"<th>{h_inline(c)}</th>" for c in cab) + "</tr></thead>"
            t += "<tbody>" + "".join("<tr>" + "".join(f"<td>{h_inline(c)}</td>" for c in f) + "</tr>" for f in filas) + "</tbody>"
            o.append(f'<div class="t"><table>{t}</table></div>')
        elif tipo == "imagen":
            src, w, hh = imagen(d, ctx)
            o.append(f'<figure><img src="app/img/{src}" width="{w}" height="{hh}" alt="{html.escape(d[0])}" loading="lazy">' + (f"<figcaption>{h_inline(d[0])}</figcaption>" if d[0] else "") + "</figure>")
    return "".join(o)


# ---------------------------------------------------------------- LaTeX
ESC = {"\\": r"\textbackslash{}", "&": r"\&", "%": r"\%", "$": r"\$", "#": r"\#", "_": r"\_", "{": r"\{", "}": r"\}", "~": r"\textasciitilde{}", "^": r"\textasciicircum{}",
       "→": r"$\to$", "⇒": r"$\Rightarrow$", "←": r"$\leftarrow$", "↔": r"$\leftrightarrow$", "≤": r"$\le$", "≥": r"$\ge$", "≠": r"$\ne$", "≈": r"$\approx$", "×": r"$\times$", "·": r"$\cdot$", "−": r"$-$", "±": r"$\pm$",
       "∈": r"$\in$", "∞": r"$\infty$", "α": r"$\alpha$", "β": r"$\beta$", "σ": r"$\sigma$", "μ": r"$\mu$", "λ": r"$\lambda$", "…": r"\dots{}", "–": "--", "—": "---", "«": r"\guillemotleft{}", "»": r"\guillemotright{}", "“": "``", "”": "''", "’": "'", "€": r"\euro{}", "º": r"\textordmasculine{}", "ª": r"\textordfeminine{}", "✓": r"$\checkmark$", "↑": r"$\uparrow$", "↓": r"$\downarrow$", "<": r"\textless{}", ">": r"\textgreater{}", "\u00a0": "~", "\"": r"\textquotedbl{}"}


def t_esc(t):
    return "".join(ESC.get(c, c) for c in t)


def t_mate(t):
    """En modo matemático \\euro sale como una libra: se compone siempre en redonda."""
    return mate(t).replace("€", r"\text{\upshape\euro{}}")


def t_inline(t):
    out = ""
    for p in TOK.split(t):
        if not p:
            continue
        if p[0] == "$" and len(p) > 2:
            out += "$" + t_mate(p[1:-1]) + "$"
        elif p[0] == "`" and len(p) > 2:
            out += r"\texttt{" + re.sub(r"(/|\\&|\?|=)(?=\w)", r"\1\\allowbreak{}", t_esc(p[1:-1]).replace("-", "{-}")) + "}"
        elif p.startswith("**") and len(p) > 4:
            out += r"\textbf{" + t_inline(p[2:-2]) + "}"
        elif p[0] == "*" and len(p) > 2:
            out += r"\emph{" + t_inline(p[1:-1]) + "}"
        else:
            out += t_esc(p)
    return out


def ancho(c):
    return len(re.sub(r"\\[a-zA-Z]+|[${}\\^_*`]", "", c))


def anchos(todas, mx):
    """Reparte el ancho de página entre columnas sin que ninguna sea menor que su palabra más larga."""
    nc = len(mx)
    util = 0.97 - 0.026 * nc
    pesos = [min(max(m, 5), 60) for m in mx]
    minimo = []
    for k in range(nc):
        palabras = [(len(w), f is todas[0] or "**" in f[k]) for f in todas if k < len(f) for w in re.sub(r"\$[^$]*\$", "xxxx", f[k]).replace("*", "").replace("`", "").split()]
        minimo.append(max((n * (1.25 if negrita else 1.08) + 0.8 for n, negrita in palabras), default=3) / 88)
    if sum(minimo) >= util:
        return [util * m / sum(minimo) for m in minimo]
    libres, resto, w = set(range(nc)), util, [0] * nc
    while True:
        total = sum(pesos[k] for k in libres)
        cortas = [k for k in libres if resto * pesos[k] / total < minimo[k]]
        if not cortas:
            break
        for k in cortas:
            w[k] = minimo[k]
            resto -= minimo[k]
            libres.discard(k)
    for k in libres:
        w[k] = resto * pesos[k] / total
    return w


def t(nodos, ctx):
    o = []
    for tipo, d in nodos:
        if tipo == "parrafo":
            o.append(t_inline(d) + "\n")
        elif tipo == "titulo":
            o.append(r"\subsubsection*{" + t_inline(d) + "}\n")
        elif tipo == "formula":
            o.append("\\[\n" + t_mate(d) + "\n\\]\n")
        elif tipo == "codigo":
            o.append("\\begin{lstlisting}\n" + d + "\n\\end{lstlisting}\n")
        elif tipo == "lista":
            et = "enumerate" if d[0] else "itemize"
            o.append(f"\\begin{{{et}}}" + (f"[start={d[0]}]" if d[0] > 1 else "") + "\n" + "".join(r"\item " + t(x, ctx).strip() + "\n" for x in d[1]) + f"\\end{{{et}}}\n")
        elif tipo == "tabla":
            cab, filas = d
            todas = ([cab] if cab else []) + filas
            nc = max(len(f) for f in todas)
            mx = [max((ancho(f[k]) if k < len(f) else 0) for f in todas) for k in range(nc)]
            if sum(mx) + 3 * nc > 88:
                cols = "".join(r">{\raggedright\arraybackslash}p{%.3f\linewidth}" % w for w in anchos(todas, mx))
            else:
                cols = "".join("l" if k == 0 else ("c" if mx[k] < 22 else "l") for k in range(nc))
            fila = lambda f: " & ".join(t_inline(c) for c in f + [""] * (nc - len(f))) + r" \\" + "\n"
            o.append("\\begin{center}\\small\\begin{tabular}{" + cols + "}\\toprule\n" + (r"\rowcolor{azul!8}" + " & ".join(r"\textbf{" + t_inline(c) + "}" for c in cab) + "\\\\\\midrule\n" if cab else "") + "".join(fila(f) for f in filas) + "\\bottomrule\\end{tabular}\\end{center}\n")
        elif tipo == "imagen":
            src, w, hh = imagen(d, ctx)
            if d[1] == "fig":
                inc = r"\includegraphics[max width=\linewidth]{%s}" % (TMP / "fig" / (d[2] + ".pdf")).as_posix()
            else:
                inc = r"\includegraphics[width=%.3f\linewidth,max height=%.2f\textheight]{%s}" % (min(1, w / 900), ctx.get("alto", 0.8), (IMG / src).as_posix())
            o.append("\\begin{center}\n" + inc + (r"\\[2pt]{\small\itshape " + t_inline(d[0]) + "}" if d[0] else "") + "\n\\end{center}\n")
    return "\n".join(o)


# ---------------------------------------------------------------- imágenes
_docs = {}


PAGINAS_INDICE = re.compile(r"indice-anadido:(\d+)")


def pdf_oficial(ctx):
    """PDF oficial tal como lo publica el INE, sin las páginas de índice que añade indexar_enunciados.py."""
    ruta = EXAM / str(ctx["anio"]) / NOMBRE[ctx["e"]] / "enunciados" / f"{ctx['anio']} - {NOMBRE[ctx['e']]}.pdf"
    if ruta not in _docs:
        doc = pymupdf.open(ruta)
        m = PAGINAS_INDICE.search(doc.metadata.get("keywords") or "")
        if m:
            doc.delete_pages(0, int(m[1]) - 1)
        _docs[ruta] = doc
    return _docs[ruta]


def png(pagina, rect, destino, dpi=170):
    pix = pagina.get_pixmap(dpi=dpi, clip=rect, colorspace=pymupdf.csGRAY if pagina.parent.metadata.get("_g") else pymupdf.csRGB)
    pix.save(destino)
    with Image.open(destino) as im:          # paleta de 32 colores: pesa mucho menos y se lee igual
        reducida = im.convert("RGB").quantize(32)
    reducida.save(destino, optimize=True)
    return round(pix.width * 130 / dpi), round(pix.height * 130 / dpi)


def imagen(d, ctx):
    """Devuelve (fichero, ancho, alto) tras generar la imagen si hace falta."""
    _, tipo, ref = d
    if tipo == "fig":
        fuente = CONT / "figuras" / (ref + ".tex")
        (TMP / "fig").mkdir(parents=True, exist_ok=True)
        pdf = TMP / "fig" / (ref + ".pdf")
        destino = IMG / f"fig-{ref}.png"
        if not pdf.exists() or pdf.stat().st_mtime < fuente.stat().st_mtime:
            tex = TMP / "fig" / (ref + ".tex")
            tex.write_text(FIG % fuente.read_text(encoding="utf8"), encoding="utf8")
            latex(tex)
        doc = pymupdf.open(pdf)
        if not destino.exists() or destino.stat().st_mtime < pdf.stat().st_mtime:
            doc[0].get_pixmap(dpi=200).save(destino)
        r = doc[0].rect
        return destino.name, round(r.width * 1.5), round(r.height * 1.5)
    pag, caja = ref.split(":")
    x0, y0, x1, y1 = map(float, caja.split(","))
    p = pdf_oficial(ctx)[int(pag) - 1]
    W, H = p.rect.width, p.rect.height
    nombre = f"{ctx['anio']}-{ctx['e']}-p{pag}-{int(y0 * 1000)}-{int(x0 * 1000)}.png"
    w, hh = png(p, pymupdf.Rect(x0 * W, y0 * H, x1 * W, y1 * H), IMG / nombre)
    return nombre, w, hh


def recortes(preg, todas, ctx):
    """Lista de ref. rec: con el enunciado de una cuestión práctica."""
    doc = pdf_oficial(ctx)
    if preg["recorte"] != "auto":
        tramos = []
        for parte in preg["recorte"].split(";"):
            pag, franja = parte.strip().split(":")
            y0, y1 = map(float, franja.split("-"))
            tramos.append((int(pag) - 1, y0, y1))
        return ajustar(doc, [(i, y0 * doc[i].rect.height, y1 * doc[i].rect.height) for i, y0, y1 in tramos])
    marcas = {}
    for i, p in enumerate(doc):
        for b in p.get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                s = unicodedata.normalize("NFC", "".join(x["text"] for x in l["spans"]))
                m = re.match(r"\s*(?:Cuesti\W*o\W*n|CUESTI\W*O?\W*N?)\s*(\d+)\b", s, re.I)
                if m:
                    marcas.setdefault(int(m[1]), (i, l["bbox"][1]))
    ini = marcas[preg["n"]]
    fin = marcas.get(preg["n"] + 1, (len(doc) - 1, 1e9))
    tramos = []
    for i in range(ini[0], fin[0] + 1):
        p = doc[i]
        H, W = p.rect.height, p.rect.width
        arr = ini[1] - 8 if i == ini[0] else 0.055 * H
        aba = fin[1] - 5 if i == fin[0] and fin[1] < 1e8 else 0.945 * H
        # excluye los filetes de cabecera y pie
        for d in p.get_drawings():
            r = d["rect"]
            if r.height < 2 and r.width > 0.5 * W:
                if r.y0 < 0.08 * H:
                    arr = max(arr, r.y1 + 1)
                elif r.y0 > 0.9 * H:
                    aba = min(aba, r.y0 - 1)
        if aba - arr >= 12:
            tramos.append((i, arr, aba))
    return ajustar(doc, tramos)


def ajustar(doc, tramos):
    """Ciñe cada tramo (página, y0, y1) a la tinta, con anchura común."""
    out = []
    for i, arr, aba in tramos:
        p = doc[i]
        H, W = p.rect.height, p.rect.width
        # ajusta a la tinta: caja de los píxeles oscuros
        pix = p.get_pixmap(dpi=72, clip=pymupdf.Rect(0, arr, W, aba), colorspace=pymupdf.csGRAY)
        filas = [k for k in range(pix.height) if min(pix.samples[k * pix.stride:k * pix.stride + pix.width]) < 150]
        if not filas:
            continue
        cols = [k for k in range(pix.width) if min(pix.samples[k::pix.stride]) < 150]
        # descarta el número de página suelto al pie
        if cols[-1] - cols[0] < 30:
            continue
        out.append((i + 1, cols[0] / W, (pix.y + filas[0] - 4) / H, (cols[-1] + 1) / W, (pix.y + filas[-1] + 5) / H))
    x0, x1 = min(o[1] for o in out) - 0.012, max(o[3] for o in out) + 0.012
    return [("", "rec", f"{o[0]}:{x0:.4f},{o[2]:.4f},{x1:.4f},{o[4]:.4f}") for o in out]


# ---------------------------------------------------------------- PDF
FIG = r"""\documentclass[border=4pt]{standalone}
\usepackage[T1]{fontenc}\usepackage[utf8]{inputenc}\usepackage{lmodern,amsmath,amssymb}
\usepackage{pgfplots}\pgfplotsset{compat=1.17}
\usetikzlibrary{arrows.meta,positioning,calc,patterns,shapes.geometric,fit,backgrounds}
\definecolor{azul}{HTML}{1D4E79}\definecolor{rojo}{HTML}{B5402A}\definecolor{verde}{HTML}{2E7D5B}\definecolor{ocre}{HTML}{C58B1B}
\begin{document}
%s
\end{document}
"""

CAB = r"""\documentclass[11pt,a4paper]{article}
\usepackage[T1]{fontenc}\usepackage[utf8]{inputenc}
\usepackage[spanish,es-noshorthands,es-tabla,es-nodecimaldot,es-noindentfirst]{babel}
\usepackage{lmodern,microtype,amsmath,amssymb,eurosym,graphicx,booktabs,array,enumitem,fancyhdr,needspace}
\usepackage[table]{xcolor}
\usepackage[export]{adjustbox}
\usepackage[a4paper,margin=2.2cm,headheight=14pt]{geometry}
\usepackage[most]{tcolorbox}
\usepackage{listings}
\definecolor{azul}{HTML}{1D4E79}
\usepackage[colorlinks,linkcolor=azul,urlcolor=azul]{hyperref}
\setlength{\parindent}{0pt}\setlength{\parskip}{6pt plus 2pt}
\setlist{itemsep=2pt,topsep=2pt,parsep=2pt}
\allowdisplaybreaks\emergencystretch=2em
\AtBeginDocument{\spanishplainpercent}
\newcommand{\sen}{\operatorname{sen}}
\lstset{upquote=true,basicstyle=\ttfamily\small,columns=fullflexible,keepspaces=true,breaklines=true,frame=single,rulecolor=\color{azul!30},backgroundcolor=\color{azul!3},showstringspaces=false,inputencoding=utf8,extendedchars=true,
literate={á}{{\'a}}1 {é}{{\'e}}1 {í}{{\'i}}1 {ó}{{\'o}}1 {ú}{{\'u}}1 {ñ}{{\~n}}1 {Á}{{\'A}}1 {É}{{\'E}}1 {Í}{{\'I}}1 {Ó}{{\'O}}1 {Ú}{{\'U}}1 {Ñ}{{\~N}}1 {¿}{{?`}}1 {¡}{{!`}}1 {ü}{{\"u}}1 {←}{{$\leftarrow$}}1 {→}{{$\to$}}1 {≤}{{$\le$}}1 {≥}{{$\ge$}}1 {≠}{{$\ne$}}1 {×}{{$\times$}}1 {·}{{$\cdot$}}1 {∞}{{$\infty$}}1 {—}{{---}}1 {–}{{--}}1 {º}{{\textordmasculine}}1 {ª}{{\textordfeminine}}1}
\newtcolorbox{enunciado}{breakable,enhanced,colback=azul!4,colframe=azul!45,boxrule=0.5pt,arc=2pt,left=8pt,right=8pt,top=6pt,bottom=6pt}
\pagestyle{fancy}\fancyhf{}\renewcommand{\headrulewidth}{0.3pt}
\fancyhead[L]{\small Cuerpo Superior de Estadísticos del Estado}\fancyhead[R]{\small @T@}\fancyfoot[C]{\small\thepage}
\hypersetup{pdftitle={@T@ - Soluciones}}
\begin{document}
\begin{center}{\Large\bfseries\color{azul} Cuerpo Superior de Estadísticos del Estado}\\[4pt]
{\large\bfseries @T@}\\[2pt]{\large Soluciones desarrolladas}\end{center}
{\small\itshape Material de estudio no oficial. Los enunciados son los publicados por el INE; las soluciones son de elaboración propia y no proceden del Tribunal. La normativa citada está actualizada a diciembre de 2026.}

\setcounter{tocdepth}{2}\renewcommand{\contentsname}{Índice}
\tableofcontents
\clearpage

"""


def latex(tex):
    for _ in range(3 if "fig" not in tex.parts else 1):   # tres pasadas: el índice desplaza las páginas
        r = subprocess.run(["pdflatex", "-interaction=nonstopmode", "-halt-on-error", tex.name], cwd=tex.parent, capture_output=True)
        if r.returncode:
            log = r.stdout.decode("latin1")
            k = log.find("\n!")
            raise SystemExit(f"LaTeX falló en {tex.name}:\n{log[k:k + 1500]}")


def indice_pdf(e, preguntas):
    """Índice impreso del PDF de soluciones: cada bloque una vez, en el orden del temario."""
    etiqueta = "Cuestión" if e != 1 else "Pregunta"
    o = ["\\section*{Índice}"]
    for x, b in BLOQUES[e].items():
        ps = [p for p in preguntas if p["bloque"] == x]
        if ps:
            o.append("\\medskip{\\bfseries\\color{azul}%s}\\par\\nopagebreak" % t_inline(b if x == "X" else f"Bloque {x}: {b}"))
            o += ["\\noindent\\hangindent=1.5em\\hangafter=1 \\hyperref[q:%d]{%s %d. %s}\\nobreak\\leaders\\hbox to 0.6em{\\hss.\\hss}\\hfill\\nobreak"
                  "\\hbox to 2em{\\hfill\\pageref{q:%d}}\\par" % (p["n"], etiqueta, p["n"], t_inline(p["titulo"]), p["n"]) for p in ps]
    return "\n".join(o)


def construir(ident, con_pdf):
    anio, e = map(int, ident.split("-"))
    ctx = {"anio": anio, "e": e}
    preguntas = leer(CONT / f"{ident}.md")
    datos, tex = [], []
    titulo = f"{NOMBRE[e].capitalize()} — {anio}"
    for p in preguntas:
        assert p["bloque"] in BLOQUES[e], (ident, p["n"], p["bloque"])
        temas = TEMAS[f"{ident}-{p['n']}"]
        assert all(x in TEMARIO for x in temas) and bloque_de(temas[0], e) == p["bloque"], (ident, p["n"], p["bloque"], temas)
        assert any(x.strip() for x in p["partes"][1]), f"{ident} {p['n']} sin solución"
        ctx["alto"] = 0.6 if p["n"] == 1 else 0.8
        enun = bloques(p["partes"][0])
        if p["recorte"]:
            enun = [("imagen", r) for r in recortes(p, preguntas, ctx)] + enun
        sol = bloques(p["partes"][1])
        datos.append({"id": f"{ident}-{p['n']}", "n": p["n"], "bloque": p["bloque"], "titulo": p["titulo"], "enunciado": h(enun, ctx), "solucion": h(sol, ctx)})
        if con_pdf:
            etiqueta = "Cuestión" if e != 1 else "Pregunta"
            b = BLOQUES[e][p["bloque"]]
            tex.append(("\\clearpage" if p["recorte"] and p["n"] > 1 else "\\needspace{12\\baselineskip}") + "\\section*{%s %d. %s}\\phantomsection\\addcontentsline{toc}{section}{%s %d. %s}\\label{q:%d}\n{\\small\\color{azul!80!black}%s}\\par\n\\begin{enunciado}\n%s\\end{enunciado}\n\\textbf{\\color{azul}Solución.} %s\n" % (
                etiqueta, p["n"], t_inline(p["titulo"]), etiqueta, p["n"], t_inline(p["titulo"]), p["n"], t_inline((b if p["bloque"] == "X" else f"Bloque {p['bloque']}: {b}") + ". " + rotulo(temas[0])), t(enun, ctx), t(sol, ctx)))
    esperado = list(range(1, len(preguntas) + 1))
    assert [p["n"] for p in preguntas] == esperado, (ident, [p["n"] for p in preguntas])
    DATOS.mkdir(parents=True, exist_ok=True)
    (DATOS / f"{ident}.json").write_text(json.dumps({"anio": anio, "ejercicio": e, "preguntas": datos}, ensure_ascii=False), encoding="utf8")
    if con_pdf:
        TMP.mkdir(exist_ok=True)
        f = TMP / f"{ident}.tex"
        f.write_text(CAB.replace("@T@", titulo.replace("—", "---")).replace("\\tableofcontents", indice_pdf(e, preguntas))
                     + "\n".join(tex) + "\n\\end{document}\n", encoding="utf8")
        latex(f)
        destino = EXAM / str(anio) / NOMBRE[e] / "soluciones" / f"{anio} - {NOMBRE[e]} - soluciones.pdf"
        # marcadores agrupados por bloque, en el mismo orden que el índice impreso
        doc = pymupdf.open(TMP / f"{ident}.pdf")
        pagina = {i: pg for (_, _, pg), i in zip(doc.get_toc(), range(1, len(preguntas) + 1))}
        toc = []
        for x, b in BLOQUES[e].items():
            ps = [p for p in preguntas if p["bloque"] == x]
            if ps:
                toc.append([1, b if x == "X" else f"Bloque {x}: {b}", pagina[ps[0]["n"]]])
                toc += [[2, f"{'Cuestión' if e != 1 else 'Pregunta'} {p['n']}. " + re.sub(r"[$\\{}]", "", p["titulo"]), pagina[p["n"]]] for p in ps]
        doc.set_toc(toc)
        doc.save(destino, garbage=1, deflate=True)
        doc.close()
    print(ident, len(preguntas), "preguntas", "+ PDF" if con_pdf else "")


def indice():
    ex = []
    for f in sorted(DATOS.glob("????-?.json"), reverse=True):
        d = json.loads(f.read_text(encoding="utf8"))
        ex.append({"id": f.stem, "anio": d["anio"], "ejercicio": d["ejercicio"], "preguntas": [{"id": p["id"], "n": p["n"], "bloque": p["bloque"], "titulo": p["titulo"], "temas": TEMAS[p["id"]]} for p in d["preguntas"]]})
    (DATOS / "indice.json").write_text(json.dumps({"bloques": BLOQUES, "temario": list(TEMARIO.values()), "examenes": ex}, ensure_ascii=False), encoding="utf8")


if __name__ == "__main__":
    ids = [a for a in sys.argv[1:] if not a.startswith("--")] or sorted(f.stem for f in CONT.glob("????-?.md"))
    IMG.mkdir(parents=True, exist_ok=True)
    for x in ids:
        construir(x, "--sin-pdf" not in sys.argv)
    indice()

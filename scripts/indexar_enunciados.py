"""Añade un índice al principio de los enunciados oficiales (exámenes/AAAA/…/enunciados).

Uso:  python scripts/indexar_enunciados.py [2025-1 ...]
Sin argumentos se indexan todos. Se puede repetir: antes de indexar se quitan las
páginas de índice añadidas la vez anterior, de modo que el contenido oficial no cambia.

El índice agrupa las preguntas por bloques del temario, con su título y la página en
que empiezan; cada línea enlaza con esa página y el PDF recibe además marcadores.
Las páginas añadidas se anotan en los metadatos (palabra clave «indice-anadido:N»),
y construir.py las descarta al recortar imágenes del PDF oficial.
"""
import re
import sys
import time
import unicodedata

import pymupdf

import construir as c

# Escaneados sin texto: página (1, 2, …) en que empieza cada pregunta, comprobada a mano.
MANUAL = {"2017-4": [1, 1, 1, 1, 2, 2, 3, 5, 7, 7, 8]}

MARCAS = [r"(?:Cuesti\W{0,2}o\W{0,2}n|CUESTI\W{0,2}ON|Pregunta|PREGUNTA)\s*(\d+)\b", r"(?m)^\s*(\d+)\s*\.\s*-"]

CAB = r"""\documentclass[11pt,a4paper]{article}
\usepackage[T1]{fontenc}\usepackage[utf8]{inputenc}
\usepackage[spanish,es-noshorthands,es-nodecimaldot]{babel}
\usepackage{lmodern,microtype,amsmath,amssymb,xcolor}
\usepackage[a4paper,margin=2.2cm]{geometry}
\definecolor{azul}{HTML}{1D4E79}
\setlength{\parindent}{0pt}\setlength{\parskip}{3pt}\pagestyle{empty}
\newcommand{\entrada}[2]{\noindent\hangindent=1.5em\hangafter=1 #1\nobreak\leaders\hbox to 0.6em{\hss.\hss}\hfill\nobreak\hbox to 2em{\hfill #2}\par}
\begin{document}
\begin{center}{\Large\bfseries\color{azul} Cuerpo Superior de Estadísticos del Estado}\\[4pt]
{\large\bfseries @T@}\\[2pt]{\large Enunciados oficiales}\end{center}
{\small\itshape Índice añadido para facilitar la consulta: no forma parte del documento publicado por el INE, que empieza tras esta página. Los títulos de las preguntas son orientativos y no oficiales.}

\section*{Índice}
"""


def _palabras(s):
    s = unicodedata.normalize("NFKD", s.lower())
    return re.findall(r"[a-zñ]{4,}", "".join(x for x in s if not unicodedata.combining(x)))


def paginas(doc, enunciados, fijas):
    """Página (desde 0) en que empieza cada pregunta: la secuencia no decreciente que mejor
    casa las primeras palabras de cada enunciado y las marcas «Pregunta n» / «n.-».
    fijas: {n: página} conocidas por el recorte de la propia pregunta."""
    P, N = len(doc), len(enunciados)
    texto = [unicodedata.normalize("NFC", p.get_text()) for p in doc]
    vocab = [set(_palabras(t)) for t in texto]
    marca = [{int(m[1]) for pat in MARCAS for m in re.finditer(pat, t)} for t in texto]
    nota = []
    for n, e in enumerate(enunciados):
        ws = list(dict.fromkeys(_palabras(e)))[:12]
        if n + 1 in fijas:
            nota.append([10 if p == fijas[n + 1] else 0 for p in range(P)])
        else:
            nota.append([sum(w in vocab[p] for w in ws) / max(1, len(ws)) + (0.5 if n + 1 in marca[p] else 0) for p in range(P)])
    mejor = [[nota[0][p] - 0.01 * p for p in range(P)]]
    previo = []
    for n in range(1, N):
        fila, arg, top, k = [], [], -1e9, 0
        for p in range(P):
            if mejor[-1][p] > top:
                top, k = mejor[-1][p], p
            fila.append(top + nota[n][p])
            arg.append(k)
        mejor.append(fila)
        previo.append(arg)
    p = max(range(P), key=lambda q: mejor[-1][q])
    res = [p]
    for arg in reversed(previo):
        p = arg[p]
        res.append(p)
    res.reverse()
    dudosas = [n + 1 for n in range(N) if nota[n][res[n]] < 0.3]
    return res, dudosas


def indexar(ident):
    anio, e = map(int, ident.split("-"))
    ruta = c.EXAM / str(anio) / c.NOMBRE[e] / "enunciados" / f"{anio} - {c.NOMBRE[e]}.pdf"
    doc = pymupdf.open(ruta)
    meta = dict(doc.metadata)
    m = c.PAGINAS_INDICE.search(meta.get("keywords") or "")
    if m:                                   # quita el índice de una ejecución anterior
        doc.delete_pages(0, int(m[1]) - 1)
        meta["keywords"] = c.PAGINAS_INDICE.sub("", meta["keywords"] or "").strip()
    doc.set_toc([])
    preguntas = c.leer(c.CONT / f"{ident}.md")
    if ident in MANUAL:
        pag, dudosas = [x - 1 for x in MANUAL[ident]], []
    else:
        fijas = {p["n"]: int(p["recorte"].split(":")[0]) - 1 for p in preguntas if p["recorte"] not in ("", "auto")}
        pag, dudosas = paginas(doc, ["\n".join(p["partes"][0]) for p in preguntas], fijas)
    assert len(pag) == len(preguntas)
    etiqueta = "Pregunta" if e == 1 else "Cuestión"
    titulo = f"{c.NOMBRE[e].capitalize()} — {anio}"

    # cada bloque una sola vez, en el orden del temario, con sus preguntas en orden
    grupos = [(x, [(p, q) for p, q in zip(preguntas, pag) if p["bloque"] == x]) for x in c.BLOQUES[e]]
    grupos = [(x, g) for x, g in grupos if g]

    def nombre_bloque(x):
        return c.BLOQUES[e][x] if x == "X" else f"Bloque {x}: {c.BLOQUES[e][x]}"

    def compilar(k):
        lineas = []
        for x, g in grupos:
            lineas.append("\\medskip{\\bfseries\\color{azul} %s}\\par\\nopagebreak" % c.t_inline(nombre_bloque(x)))
            for p, q in g:
                lineas.append("\\entrada{%s %d. %s}{%d}" % (etiqueta, p["n"], c.t_inline(p["titulo"]), q + 1 + k))
        c.TMP.mkdir(exist_ok=True)
        f = c.TMP / f"indice-{ident}.tex"
        f.write_text(CAB.replace("@T@", titulo.replace("—", "---")) + "\n".join(lineas) + "\n\\end{document}\n", encoding="utf8")
        c.latex(f)
        return pymupdf.open(f.with_suffix(".pdf"))

    k = 1
    while True:
        indice = compilar(k)
        if len(indice) == k:
            break
        k = len(indice)
    # se insertan las páginas del índice en el documento oficial, que no se reescribe
    doc.insert_pdf(indice, start_at=0)
    indice.close()
    toc = [[1, "Índice (añadido)", 1]]
    for x, g in grupos:
        toc.append([1, nombre_bloque(x), g[0][1] + k + 1])
        for p, q in g:
            destino = q + k
            toc.append([2, f"{etiqueta} {p['n']}. " + re.sub(r"[$\\{}]", "", p["titulo"]), destino + 1])
            rotulo = f"{etiqueta} {p['n']}."
            for i in range(k):
                r = doc[i].search_for(rotulo)
                if r:
                    ancho = doc[i].rect.width
                    doc[i].insert_link({"kind": pymupdf.LINK_GOTO, "page": destino, "from": pymupdf.Rect(60, r[0].y0, ancho - 60, r[0].y1), "to": pymupdf.Point(0, 0)})
                    break
            else:
                raise SystemExit(f"{ident}: no encuentro «{rotulo}» en el índice")
    doc.set_toc(toc)
    meta["keywords"] = ((meta.get("keywords") or "") + f" indice-anadido:{k}").strip()
    doc.set_metadata({x: v for x, v in meta.items() if x in ("title", "author", "subject", "keywords", "creator", "producer", "creationDate", "modDate")})
    tmp = ruta.with_suffix(".tmp.pdf")
    doc.save(tmp, garbage=2, deflate=True)   # garbage=2: quita objetos huérfanos sin fusionar los del documento oficial
    doc.close()
    for intento in range(20):              # Windows puede retener el fichero un instante
        try:
            tmp.replace(ruta)
            break
        except PermissionError:
            time.sleep(0.5)
    else:
        raise SystemExit(f"{ruta}: no se puede sustituir (¿abierto en otro programa?)")
    print(ident, len(preguntas), "preguntas,", k, "página(s) de índice", f"(revisar: {dudosas})" if dudosas else "")


if __name__ == "__main__":
    ids = [a for a in sys.argv[1:] if not a.startswith("--")] or sorted(f.stem for f in c.CONT.glob("????-?.md"))
    for x in ids:
        indexar(x)

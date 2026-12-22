"""Genera los ejercicios adicionales (PDF y datos de simulados.html).

Uso:  python scripts/construir_adicionales.py [1.C-I-2 ...] [--sin-pdf]
Sin argumentos se rehace todo. Con temas, solo esos temas y los PDF de sus bloques.

Fuente: contenido/adicionales/E.TEMA.md (E = 1, 2 o 4; TEMA = código de temario.txt),
con el mismo marcado que los exámenes. El bloque se deduce del tema:

    @@ número | título
    enunciado
    ---
    solución
"""
import json
import re
import shutil
import sys
import time
import unicodedata

import construir as c

ORIGEN = c.CONT / "adicionales"
DATOS = c.DATOS / "simulados"
SALIDA = c.RAIZ / "ejercicios_adicionales"
POR_TEMA = 40
SIN_AMPLIAR = {(1, "IV"), (1, "VI"), (2, "IV")}  # Cuentas nacionales y Derecho: 20 por tema
AVISO = "Material de estudio no oficial. Los enunciados y las soluciones son de elaboración propia, al estilo de los exámenes del INE; no proceden del Tribunal."
BLOQUES = {e: [b for b in c.BLOQUES[e] if b != "X"] for e in (1, 2, 4)}


def por_tema(e, b):
    return 20 if (e, b) in SIN_AMPLIAR else POR_TEMA


def carpeta(e, b):
    t = unicodedata.normalize("NFD", c.BLOQUES[e][b].lower()).encode("ascii", "ignore").decode()
    return f"{c.NOMBRE[e].replace(' ', '_')}/{b}_" + re.sub(r"\W+", "_", t)


def temas(e, b):
    return [t for t in c.TEMARIO if t.startswith(f"{'E' if e == 4 else 'C'}-{b}-")]


def leer(ident):
    """Preguntas de un tema, o [] si aún no está escrito."""
    f = ORIGEN / f"{ident}.md"
    if not f.exists():
        return []
    preguntas = []
    for l in f.read_text(encoding="utf8").splitlines():
        if l.startswith("@@ "):
            n, titulo = (x.strip() for x in l[3:].split("|", 1))
            preguntas.append({"n": int(n), "titulo": titulo, "partes": [[], []], "k": 0})
        elif preguntas and l.strip() == "---" and not preguntas[-1]["k"]:
            preguntas[-1]["k"] = 1
        elif preguntas:
            preguntas[-1]["partes"][preguntas[-1]["k"]].append(l)
    assert [p["n"] for p in preguntas] == list(range(1, len(preguntas) + 1)), (ident, "numeración")
    for p in preguntas:
        assert all(any(x.strip() for x in parte) for parte in p["partes"]), (ident, p["n"], "falta enunciado o solución")
        p["enunciado"], p["solucion"] = map(c.bloques, p["partes"])
    return preguntas


def datos(ident):
    DATOS.mkdir(parents=True, exist_ok=True)
    ps = [{"id": f"{ident}.{p['n']}", "n": p["n"], "bloque": ident.split("-")[1], "titulo": p["titulo"],
           "enunciado": c.h(p["enunciado"], {}), "solucion": c.h(p["solucion"], {})} for p in leer(ident)]
    (DATOS / f"{ident}.json").write_text(json.dumps({"preguntas": ps}, ensure_ascii=False), encoding="utf8")
    print(ident, len(ps), "ejercicios")


def pdf(e, b, con_solucion):
    tipo = "Soluciones" if con_solucion else "Enunciados"
    nombre = f"{c.NOMBRE[e].capitalize()} - Bloque {b} - {tipo}"
    cab = c.CAB.replace("@T@ - Soluciones", nombre).replace("@T@", f"{c.NOMBRE[e].capitalize()} --- Bloque {b}")
    cab = cab.replace("Soluciones desarrolladas", f"{c.BLOQUES[e][b]}\\\\[2pt] Ejercicios adicionales: {tipo.lower()}")
    cab = re.sub(r"Material de estudio no oficial\..*?(?=\})", lambda _: AVISO, cab)
    # primero un resumen con solo los temas y después el índice detallado por ejercicios
    cab = cab.replace("\\tableofcontents", "\\makeatletter\\section*{Temas}\\@starttoc{tem}\\makeatother\n"
                      "\\clearpage\\renewcommand{\\contentsname}{Índice detallado}\\tableofcontents")
    tex = []
    for t in temas(e, b):
        ps = leer(f"{e}.{t}")
        if not ps:
            continue
        tex.append(("\\clearpage" if tex else "") + "\\section*{%s}\\phantomsection\\addcontentsline{toc}{section}{%s}\\addcontentsline{tem}{section}{%s}\n" % ((c.t_inline(c.rotulo(t).replace("Temario específico, t", "T")),) * 3))
        num = t.split("-", 1)[1].replace("-", ".")
        for p in ps:
            tit = c.t_inline(f"{num}. Ejercicio {p['n']}. {p['titulo']}")
            en_indice = c.t_inline(f"Ejercicio {p['n']}. {p['titulo']}")
            s = "\\needspace{9\\baselineskip}\\subsection*{%s}\\phantomsection\\addcontentsline{toc}{subsection}{%s}\n\\begin{enunciado}\n%s\\end{enunciado}\n" % (tit, en_indice, c.t(p["enunciado"], {}))
            tex.append(s + ("\\textbf{\\color{azul}Solución.} %s\n" % c.t(p["solucion"], {}) if con_solucion else ""))
    if not tex:
        return
    c.TMP.mkdir(exist_ok=True)
    f = c.TMP / f"ad-{e}-{b}-{tipo[0]}.tex"
    f.write_text(cab + "\n".join(tex) + "\n\\end{document}\n", encoding="utf8")
    c.latex(f)
    destino = SALIDA / carpeta(e, b) / tipo / f"{nombre}.pdf"
    destino.parent.mkdir(parents=True, exist_ok=True)
    for intento in range(20):              # Windows puede retener el fichero un instante
        try:
            shutil.copyfile(f.with_suffix(".pdf"), destino)
            break
        except PermissionError:
            time.sleep(0.5)
    else:
        raise SystemExit(f"{destino}: no se puede escribir (¿abierto en otro programa?)")
    print("  PDF", nombre)


def indice():
    ex, pdfs, total = [], [], 0
    for e in (1, 2, 4):
        for b in BLOQUES[e]:
            hay = 0
            for t in temas(e, b):
                f = DATOS / f"{e}.{t}.json"
                if not f.exists():
                    continue
                ps = json.loads(f.read_text(encoding="utf8"))["preguntas"]
                ex.append({"id": f"{e}.{t}", "ejercicio": e, "preguntas": [{"id": p["id"], "n": p["n"], "bloque": b, "titulo": p["titulo"], "temas": [t]} for p in ps]})
                hay += len(ps)
                if len(ps) != por_tema(e, b):
                    print(f"  aviso: {e}.{t} tiene {len(ps)} ejercicios de {por_tema(e, b)}")
            total += hay
            base = f"ejercicios_adicionales/{carpeta(e, b)}"
            nombre = f"{c.NOMBRE[e].capitalize()} - Bloque {b}"
            pdfs.append({"ejercicio": e, "bloque": b, "ejercicios": hay, **({} if not hay else {k.lower(): f"{base}/{k}/{nombre} - {k}.pdf" for k in ("Enunciados", "Soluciones")})})
    (c.DATOS / "simulados.json").write_text(json.dumps({"bloques": c.BLOQUES, "temario": list(c.TEMARIO.values()), "examenes": ex, "pdf": pdfs}, ensure_ascii=False), encoding="utf8")
    esperados = sum(len(temas(e, b)) for e in (1, 2, 4) for b in BLOQUES[e])
    previstos = sum(len(temas(e, b)) * por_tema(e, b) for e in (1, 2, 4) for b in BLOQUES[e])
    print(f"{len(ex)} de {esperados} temas, {total} de {previstos} ejercicios")


if __name__ == "__main__":
    ids = [a for a in sys.argv[1:] if not a.startswith("--")] or sorted(f.stem for f in ORIGEN.glob("*.md"))
    validos = {f"{e}.{t}" for e in (1, 2, 4) for b in BLOQUES[e] for t in temas(e, b)}
    assert set(ids) <= validos, set(ids) - validos
    for e in (1, 2, 4):
        for b in BLOQUES[e]:
            for k in ("Enunciados", "Soluciones"):
                (SALIDA / carpeta(e, b) / k).mkdir(parents=True, exist_ok=True)
    for x in ids:
        datos(x)
    if "--sin-pdf" not in sys.argv:
        for e, b in sorted({(int(x[0]), x.split("-")[1]) for x in ids}):
            pdf(e, b, False)
            pdf(e, b, True)
    indice()

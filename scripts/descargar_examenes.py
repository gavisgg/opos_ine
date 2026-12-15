"""Descarga los enunciados oficiales (turno libre) publicados por el INE.

Uso: python scripts/descargar_examenes.py
Fuente: https://www.ine.es/dyngs/FYE/index.htm?cid=259
"""
import io
import pathlib
import urllib.request
import zipfile

RAIZ = pathlib.Path(__file__).resolve().parent.parent / "exámenes"
BASE = "https://www.ine.es/ine/oposiciones/"
P, S, C = "primer ejercicio", "segundo ejercicio", "cuarto ejercicio"

# El año es el de celebración, con la misma etiqueta que usa la web del INE
# (los ficheros "2022" del INE corresponden al examen celebrado en 2023).
FUENTES = {
    2026: {P: "PlantillaExamen_General_CSE2026.pdf", S: "SegundoEj_General_sup25.pdf", C: "super_ejercicio2026_4_I.pdf"},
    2025: {P: "PlantillaExamen_General_CSE2025.pdf", S: "SegundoEj_General_sup24.pdf", C: "super_ejercicio2025_4_I.pdf"},
    2024: {P: "PlantillaExamen_General_CSE2024.pdf", S: "SegundoEjercicio_General_CSEE24.pdf", C: "super_ejercicio2024_4_I.pdf"},
    2023: {P: "super_ejercicio2022_1.pdf", S: "super_ejercicio2022_2.pdf", C: "super_ejercicio2022_4.zip"},
    2019: {P: "super_ejercicio2019_1.pdf", S: "super_ejercicio2019_2.pdf"},
    2018: {P: "super_ejercicio2018_1.pdf", S: "super_ejercicio2018_2.pdf"},
    2017: {P: "super_ejercicio2017_1.pdf", C: "super_ejercicio2017_4.pdf"},
    2016: {P: "super_ejercicio2016_1.pdf", S: "super_ejercicio2016_2.pdf"},
    2015: {P: "super_ejercicio2015_1.pdf", S: "super_ejercicio2015_2.pdf"},
    2014: {P: "super_ejercicio2014_1.pdf", S: "super_ejercicio2014_2.pdf"},
}


def bajar(nombre):
    req = urllib.request.Request(BASE + nombre, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        datos = r.read()
    if nombre.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(datos)) as z:
            datos = z.read(next(n for n in z.namelist() if n.endswith("Especialidad I.pdf")))
    if not datos.startswith(b"%PDF"):
        raise ValueError(f"{nombre} no es un PDF")
    return datos


for anio, ejercicios in FUENTES.items():
    for ejercicio, nombre in ejercicios.items():
        carpeta = RAIZ / str(anio) / ejercicio
        (carpeta / "soluciones").mkdir(parents=True, exist_ok=True)
        (carpeta / "enunciados").mkdir(parents=True, exist_ok=True)
        destino = carpeta / "enunciados" / f"{anio} - {ejercicio}.pdf"
        if not destino.exists():
            destino.write_bytes(bajar(nombre))
        print("ok", destino.relative_to(RAIZ))

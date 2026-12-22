# Oposiciones al INE: simulacros y práctica

Aplicación web estática para preparar el ingreso en el Cuerpo Superior de Estadísticos del Estado, especialidad I (Estadística-Ciencia de Datos). Usa los exámenes publicados por el INE.

## Qué incluye

- **Simulacros** del primer, segundo y cuarto ejercicio, con un examen real o con preguntas al azar que respetan el reparto por bloques. Hay fase de elección, cronómetro por pregunta y cronómetro total.
- **Práctica por bloques y temas** del programa, pregunta a pregunta. Cada pregunta indica su tema.
- **Estadísticas por temas** (`estadisticas.html`): temas más preguntados por año y ejercicio, prioridades de estudio y preguntas que podrías responder con lo que ya sabes.
- **Ejercicios simulados** (`simulados.html`): ejercicios originales al estilo de los exámenes, con simulacro y práctica por bloques y temas. Hay 40 por tema del programa, salvo en los bloques de Derecho y de Cuentas nacionales (bloques IV y VI del primer ejercicio y IV del segundo), que tienen 20: 5.720 en total (59 temas del primer ejercicio, 45 del segundo y 53 del cuarto; el bloque VI del segundo, de inglés, no tiene). Los PDF de enunciados y soluciones, por bloque, están en `ejercicios_adicionales/`.
- **Filtro por años**, uno o varios, que se aplica a los simulacros y a la práctica.
- **PDF** de los enunciados oficiales y de las soluciones. Todos los PDF tienen índice al principio, con enlaces, y marcadores: los de exámenes, por bloques del temario y preguntas; los de ejercicios simulados, por temas y ejercicios.

| Ejercicio | Años disponibles |
|---|---|
| Primero | 2014-2019 y 2023-2026 |
| Segundo | 2014-2016, 2018, 2019 y 2023-2026 |
| Cuarto | 2017 y 2023-2026 |

Las soluciones **no son oficiales**. Las preguntas que ya no corresponden al temario actual están en el bloque «Fuera del temario de este ejercicio» y no salen en los simulacros al azar.

## Verla en local

```
python -m http.server 8000
```

Abre <http://localhost:8000>. No funciona abriendo `index.html` con doble clic, porque el navegador bloquea la carga de los datos.

## Publicarla en GitHub Pages

En el repositorio: *Settings → Pages → Deploy from a branch*, rama `main`, carpeta `/ (root)`. No hay que compilar nada.

## Corregir o añadir contenido

| Carpeta | Contenido |
|---|---|
| `contenido/` | Fuente de enunciados y soluciones, un fichero `AAAA-E.md` por examen |
| `contenido/temario.txt` | Programa oficial (BOE-A-2025-26900), con un código por tema |
| `contenido/clasificacion.txt` | Tema de cada pregunta: primero el principal, después los secundarios |
| `contenido/adicionales/` | Ejercicios simulados, un fichero `E.TEMA.md` por ejercicio y tema. Se generan con `python scripts/construir_adicionales.py` |
| `contenido/figuras/` | Figuras en TikZ |
| `exámenes/<año>/<ejercicio>/` | PDF en `enunciados/` y `soluciones/` |
| `app/` | Código, datos e imágenes de la aplicación |
| `scripts/` | Descarga de exámenes y generación de PDF y datos |

Los PDF de soluciones y los datos de la aplicación salen del mismo fichero. Tras editar, por ejemplo, `contenido/2026-1.md`:

```
pip install pymupdf pillow
python scripts/construir.py 2026-1
```

Sin argumentos se regenera todo. Con `--sin-pdf` se actualizan solo los datos de la aplicación. Para los PDF hace falta una distribución de LaTeX con `pdflatex`. Si cambias el tema principal de una pregunta, su bloque en `contenido/AAAA-E.md` debe coincidir; el script avisa si no. El formato de los ficheros está descrito al principio de `scripts/construir.py`.

A los enunciados oficiales se les antepone una página de índice (marcada como añadida; el resto del documento no cambia) con:

```
python scripts/indexar_enunciados.py 2026-1
```

Se puede repetir sin problema: primero quita el índice anterior. `construir.py` ignora esas páginas al recortar imágenes de los enunciados. Si se vuelve a descargar un enunciado, hay que indexarlo de nuevo.

## Fuente

Enunciados: [Instituto Nacional de Estadística](https://www.ine.es/dyngs/FYE/index.htm?cid=259). Las fórmulas se muestran con [KaTeX](https://katex.org) (licencia MIT, incluida en `app/katex/`).

# Oposiciones al INE: simulacros y práctica

Aplicación web estática para preparar el ingreso en el Cuerpo Superior de Estadísticos del Estado, especialidad I (Estadística-Ciencia de Datos). Usa los exámenes publicados por el INE.

## Qué incluye

- **Simulacros** del primer, segundo y cuarto ejercicio, con un examen real o con preguntas al azar que respetan el reparto por bloques. Hay fase de elección, cronómetro por pregunta y cronómetro total.
- **Práctica por bloques** del temario, pregunta a pregunta.
- **Filtro por años**, uno o varios, que se aplica a los simulacros y a la práctica.
- **PDF** de los enunciados oficiales y de las soluciones.

| Ejercicio | Años disponibles |
|---|---|
| Primero | 2014-2019 y 2023-2026 |
| Segundo | 2014-2016, 2018, 2019 y 2023-2026 |
| Cuarto | 2017 y 2023-2026 |

Las soluciones **no son oficiales**. Las preguntas que ya no corresponden al temario actual están en el bloque «Fuera del temario vigente» y no salen en los simulacros al azar.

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
| `contenido/figuras/` | Figuras en TikZ |
| `exámenes/<año>/<ejercicio>/` | PDF en `enunciados/` y `soluciones/` |
| `app/` | Código, datos e imágenes de la aplicación |
| `scripts/` | Descarga de exámenes y generación de PDF y datos |

Los PDF de soluciones y los datos de la aplicación salen del mismo fichero. Tras editar, por ejemplo, `contenido/2026-1.md`:

```
pip install pymupdf pillow
python scripts/construir.py 2026-1
```

Sin argumentos se regenera todo. Con `--sin-pdf` se actualizan solo los datos de la aplicación. Para los PDF hace falta una distribución de LaTeX con `pdflatex`. El formato de los ficheros está descrito al principio de `scripts/construir.py`.

## Fuente

Enunciados: [Instituto Nacional de Estadística](https://www.ine.es/dyngs/FYE/index.htm?cid=259). Las fórmulas se muestran con [KaTeX](https://katex.org) (licencia MIT, incluida en `app/katex/`).

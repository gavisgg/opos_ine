"use strict";
/* Datos y funciones que comparten la página de ejercicios y la de estadísticas. */
const MIN = 60000;
const EJ = {
  1: { nombre: "Primer ejercicio", corto: "Primero", carpeta: "primer ejercicio", total: 125, eleccion: 5, elegir: 25, de: 30, unidad: 5, sing: "pregunta", plur: "preguntas" },
  2: { nombre: "Segundo ejercicio", corto: "Segundo", carpeta: "segundo ejercicio", total: 100, eleccion: 2, elegir: 4, de: 8, unidad: 25, sing: "cuestión", plur: "cuestiones" },
  4: { nombre: "Cuarto ejercicio", corto: "Cuarto", carpeta: "cuarto ejercicio", total: 100, eleccion: 2, elegir: 4, de: 8, unidad: 25, sing: "cuestión", plur: "cuestiones" },
};
/* Bloque de cada pregunta, en el orden de los exámenes recientes (2024 a 2026). */
const PATRON = {
  1: [["I", 8], ["II", 8], ["III", 2], ["IV", 4], ["V", 5], ["VI", 3]].flatMap(([b, n]) => Array(n).fill(b)),
  2: ["I", "II", "III", "V", "IV", "I", "II", "IV"],
  4: ["I", "II", "IV", "II", "II", "I", "IV", "III"],
};

let indice = null;
const temario = new Map();        // código de tema -> { id, nombre, texto }
const ficha = new Map();          // id de pregunta -> { id, n, bloque, titulo, temas }

const $ = (sel, raiz = document) => raiz.querySelector(sel);
const enumerar = (l) => l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} y ${l.at(-1)}`;

/** "C-II-5" -> "II.5"; los códigos X-… no tienen número. */
const numTema = (id) => id[0] === "X" ? "" : id.slice(2).replace("-", ".");

/** Nombre completo de un tema, visto desde un ejercicio. */
function nombreTema(id, ej) {
  const t = temario.get(id).nombre;
  if (id[0] === "X") return `Fuera del programa: ${t}`;
  const propio = id[0] === (ej === 4 ? "E" : "C");
  return `${propio ? "Tema" : id[0] === "E" ? "Temario específico, tema" : "Temario común, tema"} ${numTema(id)}. ${t}`;
}

function cargarIndice(nombre = "indice") {
  return fetch(`app/datos/${nombre}.json`)
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => {
      indice = d;
      d.temario.forEach((t) => temario.set(t.id, t));
      d.examenes.forEach((e) => e.preguntas.forEach((p) => ficha.set(p.id, p)));
    });
}

const ERROR_CARGA = `<p class="cargando">No se han podido cargar los exámenes. Si has abierto el archivo directamente desde el disco, sirve la carpeta con <code>python -m http.server</code> y entra en <code>http://localhost:8000</code>.</p>`;

"use strict";

/* ------------------------------------------------------------------ datos */
/* index.html usa los exámenes reales; simulados.html, los ejercicios adicionales. */
const SIMULADOS = document.body.dataset.banco === "simulados";
const DATOS = SIMULADOS ? "app/datos/simulados" : "app/datos";
const CLAVE = SIMULADOS ? "opos-ine-sesion-simulados" : "opos-ine-sesion", CLAVE_ANIOS = "opos-ine-anios";

const app = document.getElementById("app");
const banco = new Map();          // id de pregunta -> pregunta completa
const cargados = new Map();       // id de examen -> promesa
let S = null;                     // sesión en curso
let ultimo = 0, guardado = 0;

const examen = (id) => indice.examenes.find((e) => e.id === id);
const bloque = (ej, b) => (b === "X" ? "" : `Bloque ${b}. `) + indice.bloques[ej][b];
const cap = (t) => t[0].toUpperCase() + t.slice(1);
const cuenta = (n, ej) => `${n} ${n === 1 ? EJ[ej].sing : EJ[ej].plur}`;

function barajar(lista) {
  const a = lista.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Exámenes de un ejercicio dentro de los años elegidos en el filtro. */
const examenesDe = (ej) => indice.examenes.filter((e) => e.ejercicio === ej && (!filtro.length || filtro.includes(e.anio)));

/** Preguntas de un ejercicio y un bloque, de los años elegidos. */
function deBloque(ej, b) {
  return examenesDe(ej)
    .flatMap((e) => e.preguntas.filter((p) => p.bloque === b).map((p) => p.id));
}

/** Las de un bloque que tratan un tema; sin tema, todas. */
function deTema(ej, b, tema) {
  const ids = deBloque(ej, b);
  return tema ? ids.filter((id) => ficha.get(id).temas.includes(tema)) : ids;
}

/** Temas presentes en un bloque, en el orden del programa. */
function temasDe(ej, b) {
  const hay = new Set(deBloque(ej, b).flatMap((id) => ficha.get(id).temas));
  return [...temario.keys()].filter((t) => hay.has(t));
}

const lineaTemas = (id, ej) => {
  const [uno, ...mas] = ficha.get(id).temas;
  return `<p class="tema"><strong>${nombreTema(uno, ej)}</strong>${mas.length ? `<span>También: ${mas.map((t) => nombreTema(t, ej).replace(/^Tema /, "")).join("; ")}</span>` : ""}</p>`;
};

/** Sorteo con el reparto por bloques. Los huecos de un bloque sin preguntas suficientes
    se cubren con otros bloques del temario. `ids` es null si ni así se completa. */
function examenAleatorio(ej) {
  const reserva = {}, cortos = new Set();
  for (const b of new Set(PATRON[ej])) reserva[b] = barajar(deBloque(ej, b));
  const ids = PATRON[ej].map((b) => reserva[b].pop() ?? (cortos.add(b), null));
  const resto = barajar(Object.values(reserva).flat());
  const completo = ids.map((id) => id ?? resto.pop());
  return { ids: completo.every(Boolean) ? completo : null, cortos: [...cortos] };
}

/** Fichero de una pregunta: "2026-1-5" -> "2026-1"; "1.C-I-2.7" -> "1.C-I-2". */
const examenDe = (idPregunta) => idPregunta.replace(/[-.]\d+$/, "");

function cargar(ids) {
  const necesarios = [...new Set(ids.map(examenDe))];
  return Promise.all(necesarios.map((id) => {
    if (!cargados.has(id)) {
      const p = fetch(`${DATOS}/${id}.json`)
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((d) => d.preguntas.forEach((q) => banco.set(q.id, q)));
      p.catch(() => cargados.delete(id));
      cargados.set(id, p);
    }
    return cargados.get(id);
  }));
}

/* --------------------------------------------------------------- utilidades */
function reloj(ms) {
  const neg = ms < 0;
  const s = neg ? Math.floor(-ms / 1000) : Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const dos = (x) => String(x).padStart(2, "0");
  return (neg && s > 0 ? "+" : "") + (h ? `${h}:${dos(m)}` : m) + ":" + dos(r);
}

function formulas(nodo) {
  renderMathInElement(nodo, {
    delimiters: [{ left: "\\[", right: "\\]", display: true }, { left: "\\(", right: "\\)", display: false }],
    throwOnError: false, strict: false,
  });
}

function pintar(html) {
  app.innerHTML = html;
  formulas(app);
  window.scrollTo(0, 0);
}

function origen(id) {
  if (SIMULADOS) return `Ejercicio simulado ${numTema(ficha.get(id).temas[0])}, n.º ${ficha.get(id).n}`;
  const [anio, , n] = id.split("-");
  return `Examen de ${anio}, n.º ${n}`;
}

function guardar() {
  try {
    if (S && S.fase !== "fin") localStorage.setItem(CLAVE, JSON.stringify(S));
    else localStorage.removeItem(CLAVE);
  } catch { /* sin almacenamiento: la sesión no se recupera al recargar */ }
}

function sesionGuardada() {
  try {
    const s = JSON.parse(localStorage.getItem(CLAVE));
    const validos = new Set(indice.examenes.flatMap((e) => e.preguntas.map((p) => p.id)));
    return s && s.ids.every((id) => validos.has(id)) ? s : null;
  } catch { return null; }
}

/* ------------------------------------------------------------------- inicio */
const opciones = { ejSim: 1, origen: "anio", anio: {}, elegir: {}, ejPrac: 1, bloque: {}, tema: {}, n: {} };

let filtro = [];                   // años elegidos; vacío = todos
if (!SIMULADOS) try { filtro = (JSON.parse(localStorage.getItem(CLAVE_ANIOS)) ?? []).map(Number); } catch { /* sin almacenamiento */ }

const textoAnios = () => filtro.length ? " de " + enumerar(filtro) : "";

function filtroAnios() {
  const f = $("#filtro");
  f.innerHTML = `<h2 id="tAnios">Años</h2>
    <div class="chips" role="group" aria-labelledby="tAnios"><button type="button" data-anio="" aria-pressed="${!filtro.length}">Todos</button>${anios().map((a) =>
      `<button type="button" data-anio="${a}" aria-pressed="${filtro.includes(a)}">${a}</button>`).join("")}</div>
    <p class="nota">Elige uno o varios. Se aplica al simulacro y a la práctica.</p>`;
  f.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const a = Number(b.dataset.anio);
    filtro = !a ? [] : filtro.includes(a) ? filtro.filter((x) => x !== a) : [...filtro, a].sort((x, y) => x - y);
    if (filtro.length === anios().length) filtro = [];
    try { localStorage.setItem(CLAVE_ANIOS, JSON.stringify(filtro)); } catch { /* sin almacenamiento */ }
    filtroAnios();
    formSimulacro();
    formPractica();
    $(`[data-anio="${b.dataset.anio}"]`, f).focus();
  };
}

function selectorEjercicio(nombre, valor) {
  return `<fieldset class="segmentos"><legend>Ejercicio</legend>${[1, 2, 4].map((e) =>
    `<label><input type="radio" name="${nombre}" value="${e}" ${e === valor ? "checked" : ""}><span>${EJ[e].nombre.split(" ")[0]}</span></label>`).join("")}</fieldset>`;
}

function inicio() {
  const pend = sesionGuardada();
  app.innerHTML = `
  <header class="portada">
    <nav class="menu" aria-label="Páginas"><a href="index.html" ${SIMULADOS ? "" : 'aria-current="page"'}>Exámenes reales</a><a href="simulados.html" ${SIMULADOS ? 'aria-current="page"' : ""}>Ejercicios simulados</a><a href="estadisticas.html">Estadísticas por temas</a></nav>
    <h1>Cuerpo Superior de Estadísticos del Estado</h1>
    <p>${SIMULADOS ? `${ficha.size} ejercicios originales con solución, al estilo de los exámenes del INE. Especialidad Estadística-Ciencia de Datos.`
      : `Exámenes del INE resueltos, de ${Math.min(...indice.examenes.map((e) => e.anio))} a ${Math.max(...indice.examenes.map((e) => e.anio))}. Especialidad Estadística-Ciencia de Datos.`}</p>
  </header>
  <main class="ancho">
    <p id="aviso" class="aviso" role="alert" hidden></p>
    ${pend ? `<section class="pendiente">
      <p><strong>Tienes una sesión a medias.</strong> ${pend.titulo}. Quedan ${reloj(pend.total)}.</p>
      <div><button id="continuar" class="principal">Continuar</button> <button id="descartar">Descartar</button></div>
    </section>` : ""}
    ${SIMULADOS ? "" : `<section id="filtro" class="filtro"></section>`}
    <div class="modos">
      <form id="sim" class="modo"></form>
      <form id="prac" class="modo"></form>
    </div>
    <section class="archivo">
      ${SIMULADOS ? archivoSimulados() : archivoReal()}
    </section>
  </main>`;
  if (!SIMULADOS) filtroAnios();
  formSimulacro();
  formPractica();
  if (pend) {
    $("#continuar").onclick = () => lanzar(pend, true);
    $("#descartar").onclick = () => { S = null; guardar(); inicio(); };
  }
}

const archivoReal = () => `
      <h2>Exámenes y soluciones en PDF</h2>
      <div class="t"><table>
        <thead><tr><th scope="col">Año</th>${[1, 2, 4].map((e) => `<th scope="col">${EJ[e].nombre}</th>`).join("")}</tr></thead>
        <tbody>${anios().map((a) => `<tr><th scope="row">${a}</th>${[1, 2, 4].map((e) => celdaPdf(a, e)).join("")}</tr>`).join("")}</tbody>
      </table></div>
      <p class="nota">Las soluciones son de elaboración propia, no oficiales. El año es el que usa la web del INE para cada proceso.</p>`;

const archivoSimulados = () => `
      <h2>Enunciados y soluciones en PDF</h2>
      <div class="t"><table>
        <thead><tr><th scope="col">Bloque</th><th scope="col">Ejercicios</th><th scope="col">PDF</th></tr></thead>
        <tbody>${indice.pdf.map((p) => `<tr><th scope="row">${EJ[p.ejercicio].corto}. ${bloque(p.ejercicio, p.bloque)}</th><td>${p.ejercicios}</td>${p.ejercicios
          ? `<td><a href="${encodeURI(p.enunciados)}">Enunciados</a> <a href="${encodeURI(p.soluciones)}">Soluciones</a></td>` : `<td class="vacio">En preparación</td>`}</tr>`).join("")}</tbody>
      </table></div>
      <p class="nota">Enunciados y soluciones son de elaboración propia. No son preguntas del Tribunal.</p>`;

const anios = () => [...new Set(indice.examenes.map((e) => e.anio))].sort((a, b) => b - a);

function celdaPdf(a, e) {
  if (!examen(`${a}-${e}`)) return `<td class="vacio">No publicado</td>`;
  const c = EJ[e].carpeta;
  const base = `exámenes/${a}/${c}`;
  return `<td><a href="${encodeURI(`${base}/enunciados/${a} - ${c}.pdf`)}">Enunciado</a> <a href="${encodeURI(`${base}/soluciones/${a} - ${c} - soluciones.pdf`)}">Soluciones</a></td>`;
}

function formSimulacro() {
  const f = $("#sim"), o = opciones, ej = o.ejSim, E = EJ[ej];
  const disp = examenesDe(ej), sorteo = examenAleatorio(ej);
  if (SIMULADOS) { simulacroSimulados(f, ej, sorteo); return; }
  if (!disp.length) {
    f.innerHTML = `<h2>Simulacro</h2>${selectorEjercicio("ejSim", ej)}
      <p class="aviso">No hay ${E.nombre.toLowerCase()} publicado${textoAnios()}. Elige otro ejercicio o añade años.</p>`;
    f.onchange = (ev) => { o.ejSim = Number(ev.target.value); formSimulacro(); $("#sim [name=ejSim]:checked").focus(); };
    f.onsubmit = (ev) => ev.preventDefault();
    return;
  }
  const id = disp.some((e) => e.id === o.anio[ej]) ? o.anio[ej] : disp[0].id;
  const modo = sorteo.ids ? o.origen : "anio";
  const n = modo === "anio" ? examen(id).preguntas.length : E.de;
  const antiguo = n !== E.de;
  const elegir = antiguo ? Math.min(n, o.elegir[id] ?? E.elegir) : E.elegir;
  f.innerHTML = `
    <h2>Simulacro</h2>
    ${selectorEjercicio("ejSim", ej)}
    <fieldset class="lineas"><legend>Preguntas</legend>
      <label><input type="radio" name="origen" value="anio" ${modo === "anio" ? "checked" : ""}> Un examen real
        <select name="anio" aria-label="Año del examen">${disp.map((e) => `<option value="${e.id}" ${e.id === id ? "selected" : ""}>${e.anio}</option>`).join("")}</select></label>
      <label><input type="radio" name="origen" value="azar" ${modo === "azar" ? "checked" : ""} ${sorteo.ids ? "" : "disabled"}> Al azar entre ${filtro.length ? "los años elegidos" : "todos los años"}, con el reparto por bloques actual</label>
    </fieldset>
    ${!sorteo.ids ? `<p class="nota">Para sortear preguntas hacen falta ${E.de} del temario vigente. Añade más años.</p>`
      : modo === "azar" && sorteo.cortos.length ? `<p class="nota">En los años elegidos faltan preguntas de ${sorteo.cortos.length === 1 ? "este bloque" : "estos bloques"}: ${enumerar(sorteo.cortos)}. Se completará con otros bloques.</p>` : ""}
    ${antiguo ? `<p class="nota">Este examen es de un formato anterior, con ${cuenta(n, ej)}. Puedes ajustar cuántas resolver.</p>
      <label class="campo">Preguntas que resolverás <input type="number" name="elegir" min="1" max="${n}" value="${elegir}" required></label>` : ""}
    <dl class="resumen">
      <div><dt>Duración</dt><dd>${E.total} min</dd></div>
      <div><dt>Elección</dt><dd>${E.eleccion} min</dd></div>
      <div><dt>Se resuelven</dt><dd><span id="cuantas">${elegir}</span> de ${n}</dd></div>
    </dl>
    <button class="principal">Empezar simulacro</button>`;
  f.onchange = (ev) => {
    const t = ev.target;
    if (t.name === "elegir") { o.elegir[id] = Number(t.value); if (t.checkValidity()) $("#cuantas").textContent = t.value; return; }
    if (t.name === "ejSim") o.ejSim = Number(t.value);
    if (t.name === "origen") o.origen = t.value;
    if (t.name === "anio") { o.anio[ej] = t.value; o.origen = "anio"; }
    formSimulacro();
    const foco = $(t.type === "radio" ? `#sim [name=${t.name}]:checked` : `#sim [name=${t.name}]`);
    if (foco) foco.focus();
  };
  f.onsubmit = (ev) => {
    ev.preventDefault();
    const azar = modo === "azar";
    const ids = azar ? examenAleatorio(ej).ids : examen(id).preguntas.map((p) => p.id);
    const num = antiguo ? Number(f.elements.elegir.value) : E.elegir;
    lanzar({
      modo: "sim", ej, titulo: `Simulacro, ${E.nombre.toLowerCase()}, ${azar ? "preguntas al azar" + textoAnios() : "examen de " + examen(id).anio}`,
      ids, elegir: num, fase: "eleccion", sel: [], total: E.total * MIN, limite: E.eleccion * MIN,
    });
  };
}

/** Simulacro con ejercicios adicionales: siempre al azar, con el formato de examen actual. */
function simulacroSimulados(f, ej, sorteo) {
  const E = EJ[ej], cortos = sorteo.cortos;
  f.innerHTML = `
    <h2>Simulacro</h2>
    ${selectorEjercicio("ejSim", ej)}
    ${sorteo.ids ? `<p class="nota">${cap(E.plur)} al azar, con el reparto por bloques de los exámenes actuales. Cada simulacro es distinto.</p>
    ${cortos.length ? `<p class="aviso">Todavía faltan ejercicios de ${cortos.length === 1 ? "este bloque" : "estos bloques"}: ${enumerar(cortos)}. Se completará con otros.</p>` : ""}`
      : `<p class="aviso">Todavía no hay ejercicios suficientes para un simulacro de este ejercicio.</p>`}
    <dl class="resumen">
      <div><dt>Duración</dt><dd>${E.total} min</dd></div>
      <div><dt>Elección</dt><dd>${E.eleccion} min</dd></div>
      <div><dt>Se resuelven</dt><dd>${E.elegir} de ${E.de}</dd></div>
    </dl>
    <button class="principal" ${sorteo.ids ? "" : "disabled"}>Empezar simulacro</button>`;
  f.onchange = (ev) => { opciones.ejSim = Number(ev.target.value); formSimulacro(); $("#sim [name=ejSim]:checked").focus(); };
  f.onsubmit = (ev) => {
    ev.preventDefault();
    lanzar({
      modo: "sim", ej, titulo: `Simulacro con ejercicios simulados, ${E.nombre.toLowerCase()}`, ids: examenAleatorio(ej).ids,
      elegir: E.elegir, fase: "eleccion", sel: [], total: E.total * MIN, limite: E.eleccion * MIN,
    });
  };
}

function formPractica() {
  const f = $("#prac"), o = opciones, ej = o.ejPrac, E = EJ[ej];
  const bloques = Object.keys(indice.bloques[ej]).filter((b) => deBloque(ej, b).length);
  if (!bloques.length) {
    f.innerHTML = `<h2>Práctica por bloques y temas</h2>${selectorEjercicio("ejPrac", ej)}
      <p class="aviso">${SIMULADOS ? "Todavía no hay ejercicios de este tipo." : `No hay ${E.nombre.toLowerCase()} publicado${textoAnios()}. Elige otro ejercicio o añade años.`}</p>`;
    f.oninput = (ev) => { o.ejPrac = Number(ev.target.value); formPractica(); $("#prac [name=ejPrac]:checked").focus(); };
    f.onsubmit = (ev) => ev.preventDefault();
    return;
  }
  const b = bloques.includes(o.bloque[ej]) ? o.bloque[ej] : bloques[0];
  const temas = temasDe(ej, b), tema = temas.includes(o.tema[ej]) ? o.tema[ej] : "";
  const max = deTema(ej, b, tema).length;
  const n = Math.max(1, Math.min(max, o.n[ej] ?? (ej === 1 ? 5 : 1)));
  f.innerHTML = `
    <h2>Práctica por bloques y temas</h2>
    ${selectorEjercicio("ejPrac", ej)}
    <label class="campo">Bloque <select name="bloque">${bloques.map((x) =>
      `<option value="${x}" ${x === b ? "selected" : ""}>${bloque(ej, x)} (${deBloque(ej, x).length})</option>`).join("")}</select></label>
    <label class="campo">Tema <select name="tema"><option value="">Todos los del bloque</option>${temas.map((x) =>
      `<option value="${x}" ${x === tema ? "selected" : ""}>${x[0] === "X" ? "" : (x[0] === (ej === 4 ? "E" : "C") ? "" : x[0] === "E" ? "Específico " : "Común ") + numTema(x) + ". "}${temario.get(x).nombre} (${deTema(ej, b, x).length})</option>`).join("")}</select></label>
    <label class="campo">Número de ${E.plur} <input type="number" name="n" min="1" max="${max}" value="${n}" required></label>
    <dl class="resumen">
      <div><dt>Duración</dt><dd><span id="durPrac">${n * E.unidad}</span> min</dd></div>
      <div><dt>Por ${E.sing}</dt><dd>${E.unidad} min</dd></div>
      <div><dt>Disponibles</dt><dd>${max}</dd></div>
    </dl>
    <button class="principal">Empezar práctica</button>`;
  f.oninput = (ev) => {
    const t = ev.target;
    if (t.name === "n") { if (t.checkValidity()) { o.n[ej] = Number(t.value); $("#durPrac").textContent = t.value * E.unidad; } return; }
    if (t.name === "ejPrac") o.ejPrac = Number(t.value);
    if (t.name === "bloque") { o.bloque[ej] = t.value; o.tema[ej] = ""; }
    if (t.name === "tema") o.tema[ej] = t.value;
    formPractica();
    const foco = $(t.type === "radio" ? `#prac [name=${t.name}]:checked` : `#prac [name=${t.name}]`);
    if (foco) foco.focus();
  };
  f.onsubmit = (ev) => {
    ev.preventDefault();
    const num = Number(f.elements.n.value);
    const ids = barajar(deTema(ej, b, tema)).slice(0, num);
    lanzar({
      modo: "prac", ej, titulo: `Práctica, ${E.nombre.toLowerCase()}, ${tema ? nombreTema(tema, ej) : bloque(ej, b)}${filtro.length ? ", exámenes" + textoAnios() : ""}`, ids, elegir: num, fase: "resolver",
      sel: ids, total: num * E.unidad * MIN, porEj: E.unidad * MIN, i: 0, usados: [0], vistas: [], abierta: false,
    });
  };
}

/* ------------------------------------------------------------------- sesión */
async function lanzar(s, reanudada) {
  try {
    await cargar(s.ids);
  } catch {
    const a = $("#aviso");
    a.textContent = "No se han podido cargar las preguntas. Comprueba la conexión y vuelve a intentarlo.";
    a.hidden = false;
    a.scrollIntoView({ block: "center" });
    return;
  }
  S = s;
  ultimo = Date.now();
  if (!reanudada) guardar();
  S.fase === "eleccion" ? vistaEleccion() : vistaResolver();
}

function salir() {
  guardar();
  S = null;
  inicio();
}

function latido() {
  const ahora = Date.now(), dt = ahora - ultimo;
  ultimo = ahora;
  if (!S || S.fase === "fin") return;
  if (S.fase === "eleccion") {
    const gasto = Math.min(dt, S.limite);
    S.limite -= gasto;
    S.total -= gasto;
    if (S.limite <= 0) { agotarEleccion(); return; }
  } else if (!S.abierta) {
    S.total -= dt;
    S.usados[S.i] += dt;
  }
  refrescar();
  if (ahora - guardado > 2000) { guardado = ahora; guardar(); }
}

function refrescar() {
  const poner = (id, ms, aviso) => {
    const n = document.getElementById(id);
    if (!n) return;
    const t = reloj(ms);
    if (n.textContent !== t) n.textContent = t;
    n.parentElement.classList.toggle("apurado", ms <= aviso && ms > 0);
    n.parentElement.classList.toggle("agotado", ms <= 0);
  };
  if (S.fase === "eleccion") {
    poner("rEleccion", S.limite, 30000);
    poner("rTotal", S.total, 0);
  } else {
    poner("rEj", S.porEj - S.usados[S.i], MIN);
    poner("rTotal", S.total, 10 * MIN);
  }
}

const marcador = (id, texto) => `<div class="marcador"><span class="rotulo">${texto}</span><span class="cifra" id="${id}" role="timer"></span></div>`;

/* Elección de las preguntas */
function vistaEleccion() {
  const E = EJ[S.ej];
  pintar(`
  <div class="barra"><div class="ancho">
    ${marcador("rEleccion", "Para elegir")}
    ${marcador("rTotal", "Total")}
    <p class="contador"><strong id="nSel"></strong></p>
    <div class="acciones"><button id="salir">Salir</button><button id="empezar" class="principal">Empezar a resolver</button></div>
  </div></div>
  <main class="ancho">
    <h1 class="menor">Elige ${cuenta(S.elegir, S.ej)} de ${S.ids.length}</h1>
    <p class="nota">Si se acaba el tiempo, se completan con las primeras que no hayas marcado. El tiempo que no gastes aquí se reparte entre las elegidas.</p>
    <ol class="hoja">${S.ids.map((id, k) => `
      <li class="enunciado" data-id="${id}">
        <label class="marca"><input type="checkbox" value="${id}" ${S.sel.includes(id) ? "checked" : ""}><span>${cap(E.sing)} ${k + 1}</span></label>
        ${lineaTemas(id, S.ej)}
        <div class="texto">${banco.get(id).enunciado}</div>
      </li>`).join("")}</ol>
  </main>`);
  const actualizar = () => {
    $("#nSel").textContent = `${S.sel.length} de ${S.elegir} elegidas`;
    $("#empezar").disabled = S.sel.length !== S.elegir;
    const lleno = S.sel.length >= S.elegir;
    app.querySelectorAll(".marca input").forEach((c) => {
      c.disabled = lleno && !c.checked;
      c.closest("li").classList.toggle("elegida", c.checked);
    });
  };
  const alternar = (c) => {
    S.sel = c.checked ? [...S.sel, c.value] : S.sel.filter((x) => x !== c.value);
    actualizar();
    guardar();
  };
  $(".hoja").addEventListener("change", (ev) => alternar(ev.target));
  $(".hoja").addEventListener("click", (ev) => {       // clic en cualquier parte del enunciado
    if (ev.target.closest(".marca") || String(getSelection())) return;
    const li = ev.target.closest(".enunciado");
    const c = li && $(".marca input", li);
    if (c && !c.disabled) { c.checked = !c.checked; alternar(c); }
  });
  $("#empezar").onclick = () => resolver();
  $("#salir").onclick = salir;
  actualizar();
  refrescar();
}

function agotarEleccion() {
  const faltan = S.elegir - S.sel.length;
  S.sel = S.sel.concat(S.ids.filter((id) => !S.sel.includes(id)).slice(0, faltan));
  resolver(faltan ? `Se acabó el tiempo de elección. Se han añadido ${faltan} sin marcar, por orden.` : "Se acabó el tiempo de elección.");
}

function resolver(mensaje) {
  S.sel = S.ids.filter((id) => S.sel.includes(id));      // en el orden del examen
  Object.assign(S, { fase: "resolver", porEj: S.total / S.sel.length, i: 0, usados: [0], vistas: [], abierta: false });
  guardar();
  vistaResolver(mensaje);
}

/* Resolución, una a una */
function vistaResolver(mensaje) {
  const E = EJ[S.ej], id = S.sel[S.i], p = banco.get(id), prac = S.modo === "prac", ultima = S.i === S.sel.length - 1;
  const num = prac ? "" : `${cap(E.sing)} ${S.ids.indexOf(id) + 1}. `;
  const verTxt = prac ? "Ver resultado" : "Ver respuesta";
  pintar(`
  <div class="barra"><div class="ancho">
    ${marcador("rEj", prac || S.ej !== 1 ? "Esta " + E.sing : "Esta pregunta")}
    ${marcador("rTotal", "Total")}
    <p class="contador"><strong>${S.i + 1} de ${S.sel.length}</strong><span id="pausa" hidden>En pausa</span></p>
    <div class="acciones"><button id="salir">Salir</button><button id="ver" aria-expanded="false" aria-controls="solucion">${verTxt}</button>
      <button id="listo" class="principal">${ultima ? "Terminar" : prac ? "Siguiente ejercicio" : "Terminado"}</button></div>
  </div></div>
  <main class="ancho">
    ${mensaje ? `<p class="aviso" role="status">${mensaje}</p>` : ""}
    <article class="enunciado suelto">
      <p class="origen">${num}${origen(id)}</p>
      ${lineaTemas(id, S.ej)}
      <div class="texto">${p.enunciado}</div>
    </article>
    <section id="solucion" class="solucion" hidden></section>
  </main>`);
  const mostrar = () => {
    const sol = $("#solucion");
    if (S.abierta && !sol.innerHTML) {
      sol.innerHTML = `<h2>Solución</h2><p class="origen">${p.titulo}. ${bloque(S.ej, p.bloque)}</p><div class="texto">${p.solucion}</div>`;
      formulas(sol);
    }
    sol.hidden = !S.abierta;
    $("#pausa").hidden = !S.abierta;
    $(".barra").classList.toggle("pausada", S.abierta);
    const v = $("#ver");
    v.textContent = S.abierta ? "Ocultar y seguir" : verTxt;
    v.setAttribute("aria-expanded", S.abierta);
  };
  $("#ver").onclick = () => {
    latido();
    S.abierta = !S.abierta;
    if (S.abierta) S.vistas[S.i] = true;
    mostrar();
    if (S.abierta) $("#solucion").scrollIntoView({ block: "start", behavior: "smooth" });
    guardar();
  };
  $("#listo").onclick = () => {
    latido();
    S.abierta = false;
    if (ultima) { vistaFin(); return; }
    S.i++;
    S.usados[S.i] = 0;
    guardar();
    vistaResolver();
  };
  $("#salir").onclick = salir;
  mostrar();
  refrescar();
}

/* Resumen final */
function vistaFin() {
  S.fase = "fin";
  guardar();
  const E = EJ[S.ej], gastado = S.usados.reduce((a, b) => a + b, 0);
  pintar(`
  <main class="ancho fin">
    <h1 class="menor">${S.modo === "sim" ? "Simulacro terminado" : "Práctica terminada"}</h1>
    <p>${S.titulo}</p>
    <dl class="resumen">
      <div><dt>Tiempo resolviendo</dt><dd>${reloj(gastado)}</dd></div>
      <div><dt>${S.total < 0 ? "Tiempo excedido" : "Tiempo sobrante"}</dt><dd class="${S.total < 0 ? "mal" : ""}">${reloj(Math.abs(S.total))}</dd></div>
      <div><dt>Previsto por ${E.sing}</dt><dd>${reloj(S.porEj)}</dd></div>
    </dl>
    <p><button id="volver" class="principal">Volver al inicio</button></p>
    <h2>Repaso</h2>
    <div class="repaso">${S.sel.map((id, k) => {
      const p = banco.get(id);
      return `<details data-id="${id}"><summary>
        <span class="num">${k + 1}</span><span class="tit">${p.titulo}<small>${origen(id)}. ${nombreTema(ficha.get(id).temas[0], S.ej)}${S.vistas[k] ? ". Consultaste la solución" : ""}</small></span>
        <span class="dur ${S.usados[k] > S.porEj ? "mal" : ""}">${reloj(S.usados[k])}</span></summary><div class="dentro"></div></details>`;
    }).join("")}</div>
  </main>`);
  app.querySelectorAll("details").forEach((d) => d.addEventListener("toggle", () => {
    const dentro = $(".dentro", d);
    if (!d.open || dentro.innerHTML) return;
    const p = banco.get(d.dataset.id);
    dentro.innerHTML = `<div class="enunciado suelto"><div class="texto">${p.enunciado}</div></div><section class="solucion"><h2>Solución</h2><div class="texto">${p.solucion}</div></section>`;
    formulas(dentro);
  }));
  $("#volver").onclick = () => { S = null; inicio(); };
}

/* ----------------------------------------------------------------- arranque */
setInterval(latido, 250);
addEventListener("pagehide", () => { if (S) guardar(); });

/** Enlaces desde las estadísticas: index.html?ej=1&tema=C-II-5&anios=2023,2024 */
function aplicarEnlace() {
  const q = new URLSearchParams(location.search), ej = Number(q.get("ej")), tema = q.get("tema");
  if (!EJ[ej] || !temario.has(tema)) return false;
  filtro = SIMULADOS ? [] : (q.get("anios") ?? "").split(",").map(Number).filter((a) => anios().includes(a));
  if (filtro.length === anios().length) filtro = [];
  const ids = examenesDe(ej).flatMap((e) => e.preguntas).filter((p) => p.temas.includes(tema));
  const b = (ids.find((p) => p.temas[0] === tema) ?? ids[0])?.bloque;
  if (b) Object.assign(opciones, { ejPrac: ej, bloque: { [ej]: b }, tema: { [ej]: tema }, n: { [ej]: ej === 1 ? 5 : 1 } });
  history.replaceState(null, "", location.pathname);
  return true;
}

cargarIndice(SIMULADOS ? "simulados" : "indice").then(() => {
  const enlace = aplicarEnlace();
  inicio();
  if (enlace) $("#prac").scrollIntoView({ block: "center" });
}, () => { app.innerHTML = ERROR_CARGA; });

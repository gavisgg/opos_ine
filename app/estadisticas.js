"use strict";

const app = document.getElementById("app");
const CLAVE_SABIDOS = "opos-ine-temas-sabidos";
const ALFA = 0.5;                 // suavizado: ningún tema del programa queda en cero
const OLVIDO = 0.85;              // peso de un examen respecto al del año siguiente
const ACTUAL = 2023;              // primer año con el formato y el programa actuales
const PARTES = { C: { nombre: "Primer y segundo ejercicio", ejs: [1, 2] }, E: { nombre: "Cuarto ejercicio", ejs: [4] } };
const NIVELES = ["Alta", "Media", "Baja"];

const F = { desde: 0, hasta: 0, ejs: new Set([1, 2, 4]), todos: false };   // filtros
const V = { barras: 12, filas: 25, mapa: "C", orden: "prioridad", busca: "" };        // vista
let sabidos = new Set();
try { sabidos = new Set(JSON.parse(localStorage.getItem(CLAVE_SABIDOS)) ?? []); } catch { /* sin almacenamiento */ }

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (x, d = 0) => x.toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x) => `${num(100 * x)} %`;
const suma = (l) => l.reduce((a, b) => a + b, 0);
const anios = () => [...new Set(indice.examenes.map((e) => e.anio))].sort((a, b) => a - b);
const pl = (n, uno, varios) => `${num(n)} ${n === 1 ? uno : varios}`;
const plano = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const corto = (id) => {
  const t = temario.get(id);
  return id[0] === "X" ? t.nombre : `${numTema(id)}. ${t.nombre}`;
};
const parteTxt = (t) => ({ C: "Temario común", E: "Temario específico", X: "Fuera del programa" })[t[0]];
const temasParte = (p) => [...temario.keys()].filter((t) => t[0] === p);
const bloqueTema = (id) => id.split("-")[1];
const cupo = (ej) => PATRON[ej].reduce((o, b) => ({ ...o, [b]: (o[b] ?? 0) + 1 }), {});

/* ------------------------------------------------------------------ cálculo */
const enRango = (e) => e.anio >= F.desde && e.anio <= F.hasta && F.ejs.has(e.ejercicio);
const rango = () => F.desde === F.hasta ? `${F.desde}` : `${F.desde}-${F.hasta}`;
const ejsActivos = () => [...F.ejs].sort();
const aniosRango = () => anios().filter((a) => a >= F.desde && a <= F.hasta);

/** Recuento por tema: total, por ejercicio, por año y lista de preguntas. */
function contar() {
  const r = new Map([...temario.keys()].map((t) => [t, { total: 0, ej: { 1: 0, 2: 0, 4: 0 }, anio: {}, preguntas: [] }]));
  for (const e of indice.examenes.filter(enRango)) for (const p of e.preguntas) {
    (F.todos ? p.temas : p.temas.slice(0, 1)).forEach((t, k) => {
      const c = r.get(t);
      c.total++;
      c.ej[e.ejercicio]++;
      c.anio[e.anio] = (c.anio[e.anio] ?? 0) + 1;
      c.preguntas.push({ p, e, secundario: k > 0 });
    });
  }
  return r;
}

/** Preguntas esperadas de cada tema en el próximo examen de un ejercicio.
    El tribunal reparte siempre igual por bloques; dentro de cada bloque se usa la cuota histórica del tema,
    con más peso para los años recientes y un suavizado para los que no han salido. */
function modelo(ej, examenes, ref) {
  const r = new Map();
  let vistas = 0;
  for (const [b, n] of Object.entries(cupo(ej))) {
    const cuenta = {};
    let total = 0;
    for (const e of examenes) for (const p of e.preguntas) if (p.bloque === b) {
      const w = OLVIDO ** (ref - e.anio);
      cuenta[p.temas[0]] = (cuenta[p.temas[0]] ?? 0) + w;
      total += w;
      vistas++;
    }
    const del = temasParte(ej === 4 ? "E" : "C").filter((t) => bloqueTema(t) === b);
    for (const t of del) {
      const cuota = ((cuenta[t] ?? 0) + ALFA) / (total + ALFA * del.length);
      r.set(t, { esperadas: n * cuota, prob: 1 - (1 - cuota) ** n });
    }
  }
  return vistas ? r : null;
}

/** Prioridad de los temas de una parte del programa, según su peso esperado en las preguntas. */
function prioridades(parte) {
  const modelos = PARTES[parte].ejs.filter((ej) => F.ejs.has(ej))
    .map((ej) => ({ ej, m: modelo(ej, indice.examenes.filter((e) => e.ejercicio === ej && enRango(e)), F.hasta) })).filter((x) => x.m);
  if (!modelos.length) return null;
  const lista = temasParte(parte).map((t) => ({
    t,
    por: Object.fromEntries(modelos.map(({ ej, m }) => [ej, m.get(t)])),
    peso: suma(modelos.map(({ ej, m }) => (m.get(t)?.esperadas ?? 0) / PATRON[ej].length)) / modelos.length,
  })).filter((x) => x.peso > 0).sort((a, b) => b.peso - a.peso);
  let acum = 0;
  for (const x of lista) {
    x.nivel = acum < 0.5 ? 0 : acum < 0.8 ? 1 : 2;
    acum += x.peso;
    x.acum = acum;
  }
  return { lista, ejs: modelos.map((x) => x.ej) };
}

/** ¿Habría acertado el método? Cada examen del rango, pronosticado solo con los anteriores. */
function contraste(ej) {
  let preg = 0, acierto = 0, cuotaTemas = 0, pruebas = 0;
  for (const e of indice.examenes.filter((x) => x.ejercicio === ej && enRango(x) && x.anio >= ACTUAL)) {
    const m = modelo(ej, indice.examenes.filter((x) => x.ejercicio === ej && x.anio < e.anio), e.anio);
    if (!m) continue;
    const orden = [...m].sort((a, b) => b[1].esperadas - a[1].esperadas), elegidos = new Set();
    let ac = 0;
    for (const [t, x] of orden) {
      if (ac >= PATRON[ej].length / 2) break;
      elegidos.add(t);
      ac += x.esperadas;
    }
    preg += e.preguntas.length;
    acierto += e.preguntas.filter((p) => elegidos.has(p.temas[0])).length;
    cuotaTemas += elegidos.size / orden.length;
    pruebas++;
  }
  return pruebas ? { preg, acierto, cubre: acierto / preg, temas: cuotaTemas / pruebas } : null;
}

/* --------------------------------------------------------------- estructura */
function armazon() {
  const op = anios().map((a) => `<option>${a}</option>`).join("");
  app.innerHTML = `
  <header class="portada">
    <nav class="menu" aria-label="Páginas"><a href="index.html">Exámenes reales</a><a href="simulados.html">Ejercicios simulados</a><a href="estadisticas.html" aria-current="page">Estadísticas por temas</a></nav>
    <h1>Estadísticas por temas</h1>
    <p>Las ${num(ficha.size)} preguntas de los exámenes, clasificadas según el programa oficial de la especialidad I (<a href="https://www.boe.es/diario_boe/txt.php?id=BOE-A-2025-26900">BOE-A-2025-26900</a>).</p>
  </header>
  <form class="filtros" aria-label="Filtros"><div class="ancho">
    <label>Desde <select name="desde">${op}</select></label>
    <label>Hasta <select name="hasta">${op}</select></label>
    <div class="chips" role="group" aria-label="Rangos habituales">
      <button type="button" data-rango="actual">Formato actual</button><button type="button" data-rango="todo">Todos los años</button></div>
    <div class="chips" role="group" aria-label="Ejercicios">${[1, 2, 4].map((e) => `<button type="button" data-ej="${e}">${EJ[e].corto}</button>`).join("")}</div>
    <label class="casilla"><input type="checkbox" name="todos"> Contar temas secundarios</label>
  </div></form>
  <main class="ancho stats">
    <section id="kpis" class="kpis" aria-label="Resumen"></section>
    <section id="conclusiones"></section>
    <section id="barras"></section>
    <section id="mapa"></section>
    <section id="cobertura"></section>
    <section id="tabla"></section>
    <section id="metodo"></section>
  </main>
  <div id="globo" class="globo" hidden></div>`;
  const f = $(".filtros");
  f.onsubmit = (ev) => ev.preventDefault();
  f.onchange = (ev) => {
    const { name, value, checked } = ev.target;
    if (name === "todos") F.todos = checked;
    else {
      F[name] = Number(value);
      if (F.desde > F.hasta) F[name === "desde" ? "hasta" : "desde"] = F[name];
    }
    pintar();
  };
  f.onclick = (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    if (b.dataset.rango) [F.desde, F.hasta] = [b.dataset.rango === "actual" ? ACTUAL : anios()[0], anios().at(-1)];
    else {
      const e = Number(b.dataset.ej);
      if (!F.ejs.has(e)) F.ejs.add(e);
      else if (F.ejs.size > 1) F.ejs.delete(e);        // siempre queda al menos uno
    }
    pintar();
  };
  pintarMetodo();
  globos();
}

function pintar() {
  const f = $(".filtros"), u = anios().at(-1);
  f.elements.desde.value = F.desde;
  f.elements.hasta.value = F.hasta;
  f.elements.todos.checked = F.todos;
  f.querySelectorAll("[data-ej]").forEach((b) => b.setAttribute("aria-pressed", F.ejs.has(Number(b.dataset.ej))));
  $("[data-rango=actual]", f).setAttribute("aria-pressed", F.desde === ACTUAL && F.hasta === u);
  $("[data-rango=todo]", f).setAttribute("aria-pressed", F.desde === anios()[0] && F.hasta === u);
  const c = contar(), pr = { C: prioridades("C"), E: prioridades("E") };
  pintarKpis(c);
  pintarConclusiones(c, pr);
  pintarBarras(c);
  pintarMapa(c);
  pintarCobertura(pr);
  pintarTabla(c, pr);
}

/* ------------------------------------------------------------------ resumen */
function pintarKpis(c) {
  const ex = indice.examenes.filter(enRango), preg = ex.flatMap((e) => e.preguntas);
  const partes = [F.ejs.has(1) || F.ejs.has(2) ? "C" : "", F.ejs.has(4) ? "E" : ""].filter(Boolean);
  const temas = partes.flatMap(temasParte), vistos = temas.filter((t) => c.get(t).total);
  const fuera = preg.filter((p) => p.bloque === "X").length;
  const dato = (r, v, n) => `<div><span>${r}</span><strong>${v}</strong><small>${n}</small></div>`;
  $("#kpis").innerHTML = dato("Preguntas analizadas", num(preg.length), `${pl(ex.length, "examen", "exámenes")}, ${rango()}`)
    + dato("Temas preguntados", `${vistos.length} de ${temas.length}`, "del programa de esos ejercicios")
    + dato("Temas sin ninguna pregunta", num(temas.length - vistos.length), "en el rango elegido")
    + dato("Fuera del programa actual", preg.length ? pct(fuera / preg.length) : "0 %", `${pl(fuera, "pregunta", "preguntas")} que hoy no entrarían`);
}

/* ------------------------------------------------------------- conclusiones */
function pintarConclusiones(c, pr) {
  $("#conclusiones").innerHTML = `<h2>Conclusiones: qué estudiar primero</h2>
    <div class="dos">${["C", "E"].filter((p) => PARTES[p].ejs.some((e) => F.ejs.has(e))).map((p) => conclusion(p, c, pr[p])).join("")}</div>`;
  $("#conclusiones").querySelectorAll("svg").forEach(curva);
}

function conclusion(parte, c, pr) {
  const ejs = PARTES[parte].ejs.filter((e) => F.ejs.has(e));
  const titulo = ejs.length === 2 ? PARTES[parte].nombre : EJ[ejs[0]].nombre;
  if (!pr) return `<article class="tarjeta"><h3>${titulo}</h3><p>No hay preguntas del programa actual en ${rango()}. Amplía el rango de años.</p></article>`;
  const total = pr.lista.length, alta = pr.lista.filter((x) => x.nivel === 0).length, media = pr.lista.filter((x) => x.nivel < 2).length;
  const puntos = [`<strong>${alta} de ${total} temas</strong> concentran la mitad de las preguntas esperadas, y ${media} temas, el 80 %.`];
  for (const ej of pr.ejs) {
    const ex = indice.examenes.filter((e) => e.ejercicio === ej && enRango(e));
    if (ex.length > 1) {
      const fijos = pr.lista.map((x) => x.t).filter((t) => ex.every((e) => e.preguntas.some((p) => p.temas[0] === t)));
      if (fijos.length) puntos.push(`${EJ[ej].nombre}: ${fijos.length === 1 ? "ha salido" : "han salido"} en los ${ex.length} exámenes del rango ${enumerar(fijos.map((t) => `<strong>${corto(t)}</strong>`))}.`);
    }
    const k = contraste(ej);
    if (k) {
      const mejora = k.cubre / k.temas;
      puntos.push(`${EJ[ej].nombre}: ${mejora >= 1.8 ? "los exámenes anteriores orientan bastante" : mejora >= 1.25 ? "los exámenes anteriores orientan solo en parte" : "los exámenes anteriores apenas orientan"}. Estudiar el ${pct(k.temas)} de los temas, elegidos con ellos, habría cubierto el <strong>${pct(k.cubre)}</strong> de las preguntas (${k.acierto} de ${k.preg}).`);
    }
  }
  if (ejs.includes(1)) puntos.push("En el primero se responden 25 de 30: solo puedes descartar 5 preguntas. Prioriza, pero no dejes bloques enteros sin estudiar.");
  if (ejs.includes(2) || ejs.includes(4)) puntos.push(`En el ${ejs.includes(4) ? "cuarto" : "segundo"} basta con 4 de 8 cuestiones: compensa dominar a fondo pocos temas.`);
  const nunca = pr.lista.filter((x) => !c.get(x.t).total).map((x) => x.t);
  return `<article class="tarjeta"><h3>${titulo}</h3>
    <ul class="hallazgos">${puntos.map((x) => `<li>${x}</li>`).join("")}</ul>
    <h4>Los 10 temas con más peso</h4>
    <div class="t"><table class="rank"><thead><tr><th scope="col">Tema</th>${pr.ejs.map((e) => `<th scope="col" class="n">Prob. ${EJ[e].corto.toLowerCase()}</th>`).join("")}<th scope="col" class="n">Peso</th></tr></thead>
      <tbody>${pr.lista.slice(0, 10).map((x) => `<tr><th scope="row">${corto(x.t)}</th>${pr.ejs.map((e) => `<td class="n">${x.por[e] ? pct(x.por[e].prob) : "No entra"}</td>`).join("")}<td class="n">${num(100 * x.peso, 1)} %</td></tr>`).join("")}</tbody></table></div>
    <p class="nota">Prob.: probabilidad estimada de que salga al menos una pregunta en el próximo examen. Peso: parte de las preguntas que se espera de ese tema${pr.ejs.length > 1 ? ", media de los dos ejercicios" : ""}.</p>
    <h4>Cuánto cubres según los temas que estudies</h4>
    <svg data-puntos="${[0, ...pr.lista.map((x) => x.acum.toFixed(4))].join(" ")}" data-nombres="${esc(pr.lista.map((x) => corto(x.t)).join("|"))}" tabindex="0" role="img" aria-label="Curva de cobertura: ${alta} temas cubren la mitad de las preguntas esperadas y ${media} el 80 por ciento, de un total de ${total}."></svg>
    ${nunca.length ? `<details><summary>${pl(nunca.length, "tema del programa", "temas del programa")} sin preguntas en ${rango()}</summary><p>${nunca.map(corto).join("; ")}.</p></details>` : ""}
  </article>`;
}

/** Curva acumulada, con los temas ordenados por peso. */
function curva(svg) {
  const y = svg.dataset.puntos.split(" ").map(Number), nombres = svg.dataset.nombres.split("|"), n = y.length - 1;
  const W = Math.max(260, svg.getBoundingClientRect().width), H = 210, m = { i: 46, d: 12, a: 10, b: 40 };
  const px = (k) => m.i + (W - m.i - m.d) * k / n, py = (v) => m.a + (H - m.a - m.b) * (1 - v);
  const marca = (v) => y.findIndex((z) => z >= v - 1e-4);
  const saltos = [...Array(Math.floor(n / 10) + 1).keys()].map((k) => k * 10);
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = [0, 0.25, 0.5, 0.75, 1].map((v) => `<line class="guia" x1="${m.i}" x2="${W - m.d}" y1="${py(v)}" y2="${py(v)}"/><text x="${m.i - 6}" y="${py(v) + 4}" text-anchor="end">${100 * v} %</text>`).join("")
    + saltos.map((k) => `<text x="${px(k)}" y="${H - m.b + 17}" text-anchor="middle">${k}</text>`).join("")
    + `<text x="${(m.i + W - m.d) / 2}" y="${H - 4}" text-anchor="middle">Número de temas, de mayor a menor peso</text>
    <path class="linea" d="M${y.map((v, k) => `${px(k).toFixed(1)} ${py(v).toFixed(1)}`).join("L")}"/>`
    + [0.5, 0.8].map(marca).map((k) => `<circle cx="${px(k)}" cy="${py(y[k])}" r="5"/><text class="dato" x="${px(k) + 9}" y="${py(y[k]) + 16}">${k} temas, ${pct(y[k])}</text>`).join("")
    + `<line class="cursor" y1="${m.a}" y2="${H - m.b}" visibility="hidden"/>`;
  const cursor = $(".cursor", svg);
  let k = marca(0.5);
  const ver = (nuevo) => {
    k = Math.max(1, Math.min(n, nuevo));
    const caja = svg.getBoundingClientRect();
    cursor.setAttribute("x1", px(k));
    cursor.setAttribute("x2", px(k));
    cursor.setAttribute("visibility", "visible");
    globo(`${pct(y[k])} con ${pl(k, "tema", "temas")}`, `El número ${k} es ${nombres[k - 1]}`, caja.left + px(k) * caja.width / W, caja.top + py(y[k]) * caja.height / H);
  };
  svg.onpointermove = (ev) => {
    const caja = svg.getBoundingClientRect();
    ver(Math.round(((ev.clientX - caja.left) * W / caja.width - m.i) / (W - m.i - m.d) * n));
  };
  svg.onpointerleave = svg.onblur = () => { cursor.setAttribute("visibility", "hidden"); globo(); };
  svg.onfocus = () => { if (svg.matches(":focus-visible")) ver(k); };
  svg.onkeydown = (ev) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
    if (d) { ev.preventDefault(); ver(k + d); }
  };
}

/* ------------------------------------------------------------------- barras */
function pintarBarras(c) {
  const lista = [...c].filter(([, x]) => x.total).sort((a, b) => b[1].total - a[1].total);
  const max = lista[0]?.[1].total ?? 1, ejs = ejsActivos();
  const reparto = (x) => ejs.filter((e) => x.ej[e]).map((e) => `${EJ[e].corto}: ${x.ej[e]}`).join(", ");
  $("#barras").innerHTML = `<h2>Temas más preguntados</h2>
    <p class="nota">Número de preguntas por tema y ejercicio, ${rango()}.</p>
    ${ejs.length > 1 ? `<ul class="leyenda">${ejs.map((e) => `<li><i class="e${e}"></i>${EJ[e].corto}</li>`).join("")}</ul>` : ""}
    <ol class="barras">${lista.slice(0, V.barras).map(([t, x]) => `<li tabindex="0" data-t="${pl(x.total, "pregunta", "preguntas")}" data-s="${esc(`${corto(t)} (${parteTxt(t).toLowerCase()}). ${reparto(x)}`)}">
      <span class="nom">${corto(t)}<small>${parteTxt(t)}</small></span>
      <span class="pista"><span class="pila" style="width:${88 * x.total / max}%">${ejs.filter((e) => x.ej[e]).map((e) => `<i class="e${e}" style="flex:${x.ej[e]}"></i>`).join("")}</span><b>${x.total}</b></span></li>`).join("")}</ol>
    ${lista.length > 12 ? `<button type="button" id="mas">${V.barras > 12 ? "Ver solo los 12 primeros" : `Ver los ${lista.length} temas`}</button>` : ""}`;
  const mas = $("#mas");
  if (mas) mas.onclick = () => { V.barras = V.barras > 12 ? 12 : Infinity; pintarBarras(c); $("#mas").focus(); };
}

/* --------------------------------------------------------------- tema x año */
function pintarMapa(c) {
  const as = aniosRango(), temas = temasParte(V.mapa);
  const max = Math.max(1, ...temas.flatMap((t) => Object.values(c.get(t).anio)));
  const bloques = indice.bloques[V.mapa === "E" ? 4 : 1];
  let previo = "";
  const casilla = (t, x, a) => {
    const n = x.anio[a] ?? 0;
    if (!n) return `<td class="cero">·</td>`;
    const cuales = x.preguntas.filter((q) => q.e.anio === a).map((q) => `${EJ[q.e.ejercicio].corto.toLowerCase()} n.º ${q.p.n}`).join(", ");
    return `<td tabindex="0" style="--i:${Math.round(15 + 85 * n / max)}%" class="lleno ${n / max > 0.45 ? "fuerte" : ""}" data-t="${pl(n, "pregunta", "preguntas")} en ${a}" data-s="${esc(`${corto(t)}: ${cuales}`)}">${n}</td>`;
  };
  $("#mapa").innerHTML = `<h2>Preguntas de cada tema, año a año</h2>
    <div class="chips" role="group" aria-label="Parte del programa">${["C", "E", "X"].map((k) =>
      `<button type="button" data-parte="${k}" aria-pressed="${V.mapa === k}">${parteTxt(k)}</button>`).join("")}</div>
    <div class="t"><table class="mapa"><thead><tr><th scope="col">Tema</th>${as.map((a) => `<th scope="col">${a}</th>`).join("")}<th scope="col">Total</th></tr></thead>
    <tbody>${temas.map((t) => {
      const x = c.get(t), b = bloqueTema(t);
      const cab = V.mapa !== "X" && b !== previo ? `<tr class="cab"><th colspan="${as.length + 2}" scope="colgroup">${b}. ${bloques[b]}</th></tr>` : "";
      previo = b;
      return `${cab}<tr><th scope="row">${corto(t)}</th>${as.map((a) => casilla(t, x, a)).join("")}<td class="suma">${x.total}</td></tr>`;
    }).join("")}</tbody></table></div>
    <p class="nota">Cuanto más intensa la casilla, más preguntas.${as[0] < ACTUAL ? " Hasta 2019 los exámenes tenían otro formato y número de preguntas, así que no se comparan directamente con los actuales." : ""}</p>`;
  $("#mapa").onclick = (ev) => {
    const b = ev.target.closest("[data-parte]");
    if (!b) return;
    V.mapa = b.dataset.parte;
    pintarMapa(c);
    $(`#mapa [data-parte=${V.mapa}]`).focus();
  };
}

/* ---------------------------------------------------------- cobertura propia */
function guardarSabidos() {
  try { localStorage.setItem(CLAVE_SABIDOS, JSON.stringify([...sabidos])); } catch { /* sin almacenamiento */ }
}

function pintarCobertura(pr) {
  const ex = indice.examenes.filter((e) => enRango(e) && e.anio >= ACTUAL), ejs = ejsActivos();
  const as = [...new Set(ex.map((e) => e.anio))], n = sabidos.size;
  const celda = (a, e) => {
    const x = ex.find((z) => z.anio === a && z.ejercicio === e);
    if (!x) return "<td></td>";
    const ok = x.preguntas.filter((p) => sabidos.has(p.temas[0])).length, de = x.preguntas.length, hacen = EJ[e].elegir;
    return `<td><span class="medidor"><i style="width:${100 * ok / de}%"></i><u style="left:${100 * hacen / de}%"></u></span><strong>${ok}</strong> de ${de}. ${ok >= hacen ? "✓ Suficientes" : `Faltan ${hacen - ok}`}</td>`;
  };
  $("#cobertura").innerHTML = `<h2>Qué habrías podido responder</h2>
    <p>Marca en la tabla de abajo los temas que dominas y verás cuántas preguntas de cada examen habrías podido responder. ${n ? `Tienes <strong>${pl(n, "tema marcado", "temas marcados")}</strong>.` : "Aún no has marcado ninguno."}</p>
    <div class="chips"><button type="button" data-marca="0">Marcar los de prioridad alta</button><button type="button" data-marca="1">Marcar alta y media</button><button type="button" data-marca="no" ${n ? "" : "disabled"}>Quitar todos</button></div>
    ${as.length ? `<div class="t"><table class="cob"><thead><tr><th scope="col">Examen</th>${ejs.map((e) => `<th scope="col">${EJ[e].nombre}<small>hay que responder ${EJ[e].elegir} de ${EJ[e].de}</small></th>`).join("")}</tr></thead>
    <tbody>${as.map((a) => `<tr><th scope="row">${a}</th>${ejs.map((e) => celda(a, e)).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="nota">Cuenta el tema principal de cada pregunta. La raya vertical señala las que hay que responder. Solo aparecen los exámenes desde ${ACTUAL}, los del formato actual. Ten en cuenta que la prioridad ya se ha calculado con los exámenes del rango, así que al marcar por prioridad el resultado sale mejor de lo que cabe esperar en un examen nuevo.</p>`
      : `<p class="nota">Incluye algún año desde ${ACTUAL} en el rango para ver esta comparación.</p>`}`;
  $("#cobertura").onclick = (ev) => {
    const m = ev.target.closest("[data-marca]")?.dataset.marca;
    if (!m) return;
    if (m === "no") sabidos.clear();
    else for (const p of ["C", "E"]) pr[p]?.lista.forEach((x) => { if (x.nivel <= Number(m)) sabidos.add(x.t); });
    guardarSabidos();
    pintarCobertura(pr);
    document.querySelectorAll("#tabla [data-sabido]").forEach((i) => { i.checked = sabidos.has(i.dataset.sabido); });
    $(`[data-marca="${m === "no" ? 0 : m}"]`).focus();
  };
}

/* -------------------------------------------------------------------- tabla */
function pintarTabla(c, pr) {
  const ejs = ejsActivos(), orden = [...temario.keys()];
  const nivel = new Map(["C", "E"].flatMap((p) => pr[p]?.lista.map((x) => [x.t, x]) ?? []));
  $("#tabla").innerHTML = `<h2>Todos los temas y sus preguntas</h2>
    <div class="controles"><label>Buscar <input type="search" value="${esc(V.busca)}" placeholder="Tema, materia o pregunta"></label>
      <label>Ordenar por <select>${[["prioridad", "Prioridad"], ["total", "Más preguntados"], ["programa", "Orden del programa"]].map(([k, n]) => `<option value="${k}" ${V.orden === k ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <p id="nTemas" role="status"></p></div>
    <div class="fila titulos" aria-hidden="true"><span>Lo sé</span><span>Tema</span>${ejs.map((e) => `<span class="n">${EJ[e].corto}</span>`).join("")}<span class="n">Total</span><span>Último</span><span>Prioridad</span></div>
    <div id="filas"></div>`;
  const texto = new Map([...c].map(([t, x]) => [t, plano([corto(t), temario.get(t).texto, ...x.preguntas.map((q) => q.p.titulo)].join(" "))]));
  const filas = () => {
    const q = plano(V.busca.trim());
    const clave = { prioridad: ([t]) => -(nivel.get(t)?.peso ?? 0), total: ([, x]) => -x.total, programa: () => 0 }[V.orden];
    const l = [...c].filter(([t, x]) => (nivel.has(t) || x.total) && texto.get(t).includes(q))
      .sort((a, b) => clave(a) - clave(b) || orden.indexOf(a[0]) - orden.indexOf(b[0]));
    $("#nTemas").textContent = pl(l.length, "tema", "temas");
    $("#filas").innerHTML = l.slice(0, q ? l.length : V.filas).map(([t, x]) => fila(t, x, nivel.get(t), ejs)).join("") + (!q && l.length > V.filas ? `<p><button type="button" id="masFilas">Ver los ${l.length} temas</button></p>` : "") || `<p class="nota">Ningún tema contiene «${esc(V.busca)}».</p>`;
  };
  $("#tabla input[type=search]").oninput = (ev) => { V.busca = ev.target.value; filas(); };
  $("#tabla select").onchange = (ev) => { V.orden = ev.target.value; filas(); };
  $("#filas").onclick = (ev) => {
    if (ev.target.id !== "masFilas") return;
    const n = V.filas;
    V.filas = Infinity;
    filas();
    $(`#filas .fila:nth-child(${n + 1}) summary`).focus();
  };
  $("#filas").onchange = (ev) => {
    const t = ev.target.dataset.sabido;
    if (!t) return;
    if (ev.target.checked) sabidos.add(t); else sabidos.delete(t);
    guardarSabidos();
    pintarCobertura(pr);
  };
  filas();
}

function fila(t, x, pr, ejs) {
  const ultimo = Object.keys(x.anio).map(Number).sort().at(-1);
  const enlaces = ejs.filter((e) => x.ej[e]).map((e) =>
    `<a href="index.html?ej=${e}&amp;tema=${t}&amp;anios=${aniosRango().join(",")}">Practicar este tema, ${EJ[e].nombre.toLowerCase()}</a>`).join("");
  const lista = x.preguntas.map((q) => `<li>${q.e.anio}, ${EJ[q.e.ejercicio].corto.toLowerCase()}, n.º ${q.p.n}: ${esc(q.p.titulo)}${q.secundario ? " (tema secundario)" : ""}</li>`).join("");
  return `<div class="fila"><span>${t[0] === "X" ? "" : `<input type="checkbox" data-sabido="${t}" ${sabidos.has(t) ? "checked" : ""} aria-label="Domino el tema ${esc(corto(t))}">`}</span>
    <details><summary>${corto(t)}<small>${parteTxt(t)}</small></summary>
      <p class="oficial">${esc(temario.get(t).texto)}</p>
      ${x.total ? `<ul>${lista}</ul><p class="enlaces">${enlaces}</p>` : `<p>Sin preguntas en ${rango()}.</p>`}</details>
    ${ejs.map((e) => `<span class="n" data-r="${EJ[e].corto}">${x.ej[e] || "·"}</span>`).join("")}<span class="n" data-r="Total"><b>${x.total}</b></span>
    <span data-r="Último">${ultimo ?? "Nunca"}</span><span data-r="Prioridad">${pr ? `<em class="p${pr.nivel}">${NIVELES[pr.nivel]}</em>` : "No entra"}</span></div>`;
}

function pintarMetodo() {
  $("#metodo").innerHTML = `<h2>Cómo se calcula</h2>
    <ul>
      <li><strong>Clasificación.</strong> Es propia, no del INE. Cada pregunta tiene un tema principal y, si toca más materias, temas secundarios. Las de probabilidad básica, que el programa no nombra, están en el tema II.1. «Contar temas secundarios» cambia los recuentos, pero no las conclusiones.</li>
      <li><strong>Previsión.</strong> Parte del reparto por bloques de los últimos exámenes. Dentro de cada bloque, cada tema recibe la parte que ha tenido en los exámenes del rango. Cada año hacia atrás pesa un 15 % menos, y los temas sin preguntas conservan una probabilidad pequeña.</li>
      <li><strong>Prioridad.</strong> Alta: los temas con más peso hasta sumar la mitad de las preguntas esperadas. Media: hasta el 80 %. Baja: el resto.</li>
      <li><strong>Límites.</strong> Solo hay cuatro años con el formato actual y el tribunal cambia. Son orientaciones para ordenar el estudio, no una predicción del examen.</li>
    </ul>`;
}

/* ------------------------------------------------------------------- globos */
function globo(titulo, texto, x, y) {
  const g = $("#globo");
  g.hidden = !titulo;
  if (!titulo) return;
  g.replaceChildren(Object.assign(document.createElement("strong"), { textContent: titulo }), Object.assign(document.createElement("span"), { textContent: texto }));
  const r = g.getBoundingClientRect();
  g.style.left = `${Math.max(8, Math.min(innerWidth - r.width - 8, x - r.width / 2))}px`;
  g.style.top = `${y - r.height - 12 < 8 ? y + 18 : y - r.height - 12}px`;
}

function globos() {
  const marca = (ev) => ev.target.closest?.("[data-t]");
  app.addEventListener("pointermove", (ev) => {
    const m = marca(ev);
    if (m) globo(m.dataset.t, m.dataset.s, ev.clientX, ev.clientY);
    else if (!ev.target.closest("svg")) globo();
  });
  app.addEventListener("focusin", (ev) => {
    const m = marca(ev);
    if (!m || !m.matches(":focus-visible")) return;
    const r = m.getBoundingClientRect();
    globo(m.dataset.t, m.dataset.s, r.left + r.width / 2, r.top);
  });
  app.addEventListener("focusout", () => globo());
  addEventListener("scroll", () => globo(), { passive: true });
  addEventListener("keydown", (ev) => { if (ev.key === "Escape") globo(); });
  let ancho = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth === ancho) return;
    ancho = innerWidth;
    document.querySelectorAll("#conclusiones svg").forEach(curva);
  });
}

cargarIndice().then(() => {
  F.desde = ACTUAL;
  F.hasta = anios().at(-1);
  armazon();
  pintar();
}, () => { app.innerHTML = ERROR_CARGA; });

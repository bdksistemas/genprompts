---
name: BDK Creative Studio
description: Panel de producción de anuncios con IA, línea visual BDK Suite: menú oscuro, mesa clara, Lía en panel oscuro, un solo rojo de señal.
colors:
  signal-red: "#e30018"
  signal-red-deep: "#b80014"
  signal-red-wash: "#fdeaec"
  ink: "#14141b"
  ink-muted: "#5f6270"
  desk: "#f3f3f6"
  paper: "#ffffff"
  field: "#f7f7f9"
  hairline: "#e2e2e8"
  control-edge: "#d5d5dd"
  track: "#eceef2"
  night-nav: "#0d0d14"
  night-nav-ink: "#dcdde6"
  night-nav-muted: "#9a9dae"
  night-assistant: "#14141c"
  night-bubble: "#23232e"
  night-field: "#1d1d27"
  night-bubble-user: "#2f2f3d"
  night-output: "#101016"
  ok-green: "#1b7a3e"
  ok-wash: "#e3f4ea"
  sim-amber: "#ffd84a"
  sim-wash: "#fff6d6"
  sim-edge: "#ecd27a"
  sim-ink: "#5a4600"
  ok-edge: "#9fd3b3"
  fail-edge: "#f2a8b0"
typography:
  display:
    fontFamily: "Barlow Condensed, Arial Narrow, Bahnschrift, sans-serif"
    fontSize: "22px"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "0.01em"
  wordmark:
    fontFamily: "Barlow Condensed, Arial Narrow, Bahnschrift, sans-serif"
    fontSize: "26px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.02em"
  title:
    fontFamily: "Barlow Condensed, Arial Narrow, Bahnschrift, sans-serif"
    fontSize: "17px"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "0.01em"
  body:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0.04em"
  badge:
    fontFamily: "Inter, ui-sans-serif, system-ui, Segoe UI, sans-serif"
    fontSize: "10.5px"
    fontWeight: 800
    letterSpacing: "0.06em"
  mono:
    fontFamily: "Cascadia Mono, Consolas, Liberation Mono, monospace"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  xs: "6px"
  sm: "8px"
  md: "9px"
  ctl: "10px"
  tab: "11px"
  lg: "12px"
  xl: "14px"
  dialog: "16px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "14px"
  lg: "16px"
  xl: "22px"
  gutter: "30px"
components:
  button-default:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
    height: "38px"
  button-default-hover:
    textColor: "{colors.signal-red-deep}"
  button-primary:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
    height: "38px"
  button-primary-hover:
    backgroundColor: "{colors.signal-red-deep}"
  input-field:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "9px 12px"
    height: "40px"
  panel:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.xl}"
    padding: "22px"
  segmented-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.md}"
    height: "34px"
  nav-row-active:
    backgroundColor: "{colors.signal-red}"
    textColor: "{colors.paper}"
    rounded: "{rounded.ctl}"
    height: "36px"
  assistant-bubble:
    backgroundColor: "{colors.night-bubble}"
    textColor: "#ececf3"
    rounded: "12px"
    padding: "10px 13px"
  output-console:
    backgroundColor: "{colors.night-output}"
    textColor: "#f3f3f7"
    typography: "{typography.mono}"
    rounded: "{rounded.md}"
  chip:
    backgroundColor: "{colors.field}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
---

# Design System: BDK Creative Studio

## Overview

**Creative North Star: "La Sala de Control"**

Una sala de edición a media luz: el operador trabaja en una mesa clara y ordenada, flanqueada por dos paneles oscuros (el árbol de producción y Lía). Todo lo demás es neutro y quieto para que una sola cosa llame la atención a la vez: el rojo de señal marca dónde estás y qué puedes accionar. Densidad útil, sin ruido de marketing; es una herramienta de uso diario, no una página que convence.

La identidad viene de BDK Suite: titulares condensados en mayúsculas (Barlow Condensed 800) sobre texto Inter sobrio, el rojo #e30018 como único acento y superficies planas con borde fino en lugar de sombras. No hay logotipo ni guía de marca vinculante; el nombre se compone solo con tipografía (BDK en rojo, CREATIVE STUDIO en blanco).

Rechazos confirmados: nada de gradientes decorativos, tarjetas con sombra pesada, ni rojo como relleno ambiental. Rojo es señal, no decoración.

**Key Characteristics:**
- Tres zonas fijas: menú oscuro 280px, centro claro fluido, Lía oscura 340px.
- Un solo acento (rojo) con rol de contexto activo y acción primaria.
- Titulares condensados en mayúsculas; cuerpo y controles en Inter.
- Superficies planas: borde de 1px y sombra casi nula.
- Consola de prompt en bloque oscuro monoespaciado, siempre a la vista.

## Colors

Paleta de tinta y papel con una sola señal roja; los dos paneles laterales viven en negro azulado.

### Primary
- **Rojo Señal** (#e30018): fila activa del menú (contexto), la acción primaria (una por zona), el filete bajo la cabecera de Lía, el foco y la selección de texto. Úsalo en una fracción pequeña de cada pantalla; su escasez es lo que lo hace señal.
- **Rojo Profundo** (#b80014): hover del botón primario, texto de énfasis y errores sobre fondo claro (más contraste que el rojo señal).
- **Velo Rojo** (#fdeaec): fondo suave para estados de fallo o atención.

### Neutral
- **Tinta** (#14141b): texto principal.
- **Tinta Apagada** (#5f6270): etiquetas, textos de apoyo, migas inactivas.
- **Escritorio** (#f3f3f6): fondo de la zona central.
- **Papel** (#ffffff): paneles, barra superior, botones.
- **Campo** (#f7f7f9): fondo de inputs, tarjetas hijas, chips.
- **Filo** (#e2e2e8): bordes de paneles y separadores. **Borde de Control** (#d5d5dd) en botones e inputs. **Pista** (#eceef2) como riel de segmentados.
- **Noche Menú** (#0d0d14), **Noche Lía** (#14141c), **Burbuja Noche** (#23232e), **Burbuja Operador** (#2f2f3d), **Campo Noche** (#1d1d27), **Consola** (#101016): paneles oscuros y sus superficies internas. Texto sobre ellos #dcdde6 / #9a9dae.

### Estado
- **Verde Listo** (#1b7a3e) sobre **Velo Verde** (#e3f4ea, borde #9fd3b3): disponible / aprobado. Fallo: Velo Rojo con borde #f2a8b0.
- **Ámbar Simulado** (#ffd84a sobre #14141c; aviso #fff6d6 con borde #ecd27a y texto #5a4600): todo lo que NO es real todavía (proveedor simulado).

### Named Rules
**The One Signal Rule.** El rojo marca el contexto activo (fila del menú) o la acción principal de la zona; nunca decora. Pestañas y segmentados activos van en tinta (#14141b), no en rojo. Si dos cosas rojas compiten en una zona, una sobra.
**The Honest Simulation Rule.** Todo resultado simulado lleva ámbar visible (banner e insignia SIM). Nunca se ve igual que uno real.

## Typography

**Display Font:** Barlow Condensed 700/800 (Arial Narrow, Bahnschrift)
**Body Font:** Inter variable (system-ui)
**Mono Font:** Cascadia Mono (Consolas)

**Character:** Condensada de cartel industrial contra una sans neutra de interfaz. El contraste de anchura da jerarquía sin necesitar muchos tamaños.

### Hierarchy
- **Display / Headline** (800, 22px, 1.1, mayúsculas, +0.01em): títulos de panel y migas de la barra superior.
- **Wordmark** (800, 26px, mayúsculas): marca en el menú y nombre de Lía.
- **Title** (800, 17px, mayúsculas): grupos dentro de un panel (p. ej. Producción).
- **Body** (400–500, 14.5px, 1.45): todo el texto de trabajo. Párrafos de contexto a máx. 70ch.
- **Label** (600, 12px, +0.04em, mayúsculas, Tinta Apagada): etiquetas de campo y metadatos. 11.5px en listas de ajustes.
- **Mono** (13.5px, 1.6): solo la consola del prompt y bloques técnicos (12px).

### Named Rules
**The Caps Are Headlines Rule.** Mayúsculas solo en titulares condensados y etiquetas de campo. Los botones y el texto corrido van en caja normal.

## Layout

Shell de tres columnas a pantalla completa (100vh, sin scroll global): menú 280px, centro `minmax(0,1fr)`, Lía 340px. Cada zona scrollea por separado. Por debajo de 1180px el menú baja a 240px y Lía pasa debajo del centro (320px de alto). Solo escritorio; no hay diseño de celular.

El centro usa container queries: la Escena es una columna hasta ~800px y a partir de ahí dos (guion y ajustes a la izquierda, prompt fijo a la vista a la derecha, pegajoso). Padding lateral de 30px, paneles separados 16px, relleno interno de 22px, campos separados 14px (10px en listas de ajustes). Los ajustes son lista etiqueta (104px) + control, no cuadrícula de campos sueltos. Etapa Imágenes: dos columnas 1.25fr/1fr con cotización pegajosa, una columna bajo 1100px.

## Elevation & Depth

Plano por defecto: la profundidad la dan el contraste claro/oscuro entre zonas y el borde de 1px, no las sombras.

- **Reposo** (`box-shadow: 0 1px 2px rgba(20,20,27,0.06)`): solo paneles, casi imperceptible.
- **Diálogo** (`0 30px 80px rgba(13,13,20,0.35)` con velo `rgba(13,13,20,0.6)`): único elevado de verdad.
- **Aviso** (`0 18px 48px rgba(13,13,20,0.3)`): toast.

### Named Rules
**The Flat-By-Default Rule.** Un panel nunca tiene más sombra que la de reposo. Solo diálogos y avisos flotan.

## Shapes

Esquinas suaves y consistentes: 9px en controles (botones, inputs, tarjetas hijas), 10px en filas del menú, segmentados, avisos y trabajos, 11px en la barra de pestañas, 14px en paneles, 16px en diálogos, 12px en tarjetas de imagen y burbujas, 8px en miniaturas, 6px en insignias y chips pequeños, píldora completa en chips de estado. Bordes de 1px (#e2e2e8) como forma de contener; borde izquierdo de 4px en trabajos que requieren atención. Burbujas de Lía con esquina de cola de 4px.

## Components

### Buttons
- **Shape:** 9px, mínimo 38px de alto, relleno 8px 14px, peso 600.
- **Default:** papel con borde #d5d5dd; hover oscurece el borde a tinta.
- **Primary:** relleno rojo señal, texto blanco; hover a rojo profundo. Una por zona. En Imágenes, con cotización vigente solo Generar es primaria (lleva el total en el texto) y Cotizar vuelve a botón normal.
- **Segmentado / pestañas:** riel #eceef2 o papel, el activo se rellena de tinta (#14141b) con texto blanco. Es el patrón de "modo" (Detallado/Compacto, Guion exacto/Idea libre, Marca…Escena).
- **Deshabilitado:** 50% de opacidad, cursor not-allowed.

### Inputs / Fields
- **Style:** fondo Campo, borde #d5d5dd, 9px, mínimo 40px.
- **Focus:** fondo papel, borde rojo y halo `rgba(227,0,24,0.18)` de 2px.
- Etiqueta arriba en Label (mayúsculas 12px) o a la izquierda en listas de ajustes.

### Navigation (árbol de producción)
- Fila de 36px con icono lineal de 17px (trazo 1.8), chevron que rota 90° al abrir, hijos con guía vertical de 1px.
- Activa: relleno rojo, texto blanco. En el camino: texto blanco. Hover: velo blanco 6%. Botones "+ Escena / + Video / + Proyecto" apagados al final de cada nivel.
- Migas del centro replican la jerarquía Marca > Proyecto > Video > Escena en titular condensado.

### Panel
Papel, borde Filo, 14px, relleno 22px, sombra de reposo. Encabezado con título condensado; no se anidan paneles dentro de paneles (usar tarjeta hija en Campo).

### Lía (panel de asistente)
Cabecera en Noche Lía con nombre blanco en 26px, subtítulo y un filete rojo de 3px debajo; línea de contexto actual bajo la cabecera (siempre visible); burbujas de Lía en #23232e (cola arriba-izquierda) y del operador en #2f2f3d (cola arriba-derecha); acción "Usar prompt acordado" a ancho completo con contorno blanco al 28%; compositor en Campo Noche.

### Consola de prompt
Bloque #101016 con texto #f3f3f7 monoespaciado 13.5px; ocupa el alto restante en escritorio y no se redimensiona. Es el objeto central de la Escena.

### Chips e insignias
Chip de estado en píldora (disponible en verde, sin verificar/parcial/fallido en velo rojo). Insignia SIM en negro con ámbar; OK en verde sólido; 10.5px 800 con +0.06em.

### Tarjeta de imagen / trabajo
Borde Filo, 12px (trabajo 10px con borde izquierdo 4px, rojo si requiere atención). Variantes en cuadrícula de miniaturas cuadradas de 130px con insignias en esquinas; pendiente en caja punteada. Dialog de recorte sobre tablero de ajedrez gris con guía roja punteada.

### Diálogos y aviso
Diálogo nativo de 16px (también para confirmar gasto: p. ej. duplicar una generación muestra el costo en el botón; nunca confirm()/alert() del navegador) con ancho min(720px,92vw), cabecera con filete y relleno 22–24px. Toast negro de 10px abajo-centro que aparece con 10px de desplazamiento y 180ms.

## Do's and Don'ts

### Do:
- **Do** mostrar siempre el contexto (Marca > Proyecto > Video > Escena) en menú, migas y Lía.
- **Do** usar el rojo #e30018 solo para contexto activo en el menú, una acción primaria por zona, filete de Lía y foco.
- **Do** poner el monto en el botón que gasta ("Generar · 0.12 USD").
- **Do** marcar en ámbar todo lo simulado y mostrar el costo antes de generar.
- **Do** mantener movimiento de 160–180ms con `cubic-bezier(0.22, 1, 0.36, 1)` y respetar `prefers-reduced-motion`.
- **Do** dejar el foco visible: contorno rojo de 2px (blanco sobre el menú oscuro).

### Don't:
- **Don't** añadir sombras a los paneles ni gradientes decorativos.
- **Don't** usar mayúsculas en botones ni texto corrido.
- **Don't** meter un panel dentro de otro panel; usa tarjeta hija en Campo.
- **Don't** inventar logotipo ni identidad de marca: el nombre es solo tipografía.
- **Don't** diseñar para celular ni para multi-cliente; fuera de alcance por ahora.

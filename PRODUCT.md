# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Un solo operador de BDKSISTEMAS (uso interno, escritorio). Produce anuncios de imagen y video para marcas de clientes: baja el guion, lo divide en escenas, ajusta prompts, genera con APIMart, revisa costos y monta el resultado. Trabaja largas sesiones, repite el flujo por campaña y no debe perder trabajo.

## Product Purpose

BDK Creative Studio lleva un anuncio desde la idea hasta piezas terminadas: guion, escenas, prompts de imagen y video, generación con proveedores, costos y exportación. Éxito: repetir una campaña para otra marca sin empezar de cero y sin gasto sorpresa.

## Positioning

Estudio de producción con memoria: todo cuelga de Marca > Proyecto > Video > Escena, con historial por entrega y costos visibles antes de gastar. Lía, la asistente, trabaja sobre el contexto abierto, no en un chat aparte.

## Operating Context

Un solo usuario, navegador de escritorio, pantalla grande. Base MySQL en el servidor; frontend servido por el mismo Node (sin Vercel). Generación real con APIMart (imagen/video); Lía con la API de Claude. Español de México, trato de tú.

## Capabilities and Constraints

- Jerarquía de navegación confirmada: Marca > Proyecto > Video > Escena. (Hoy el código solo tiene Proyecto > Video > Escena; el nivel Marca es nuevo.)
- Panel de tres zonas: menú de navegación a la izquierda, contenido al centro, Lía en un panel a la derecha.
- Lía pasa de ChatGPT a la API de Claude (clave de Console, `ANTHROPIC_API_KEY`, solo en backend).
- Frontend JS puro sin build; se permiten dependencias npm solo con necesidad real.
- Solo escritorio: sin diseño específico para celular. Pantallas pequeñas pliegan menú y Lía.
- Licencias o multi-cliente: decidido para después; no diseñar nada para eso ahora.

## Brand Commitments

Nombre: BDK Creative Studio. Asistente: Lía. Sin identidad visual vinculante todavía.

## Evidence on Hand

`ESTRUCTURA-PROMPTS.txt` (estructura de prompts), `BDK-CREATIVE-STUDIO-MEJORADO.md` (requisitos y entregas 0 a 4), interfaz actual en `public/`. No hay logotipo ni guía de marca: no inventarlos.

## Product Principles

1. El contexto manda: siempre se ve en qué marca, proyecto, video y escena se está trabajando.
2. Nada se gasta ni se pierde por sorpresa: costo visible antes de generar, guardado confiable.
3. Lía asiste dentro del trabajo, no lo reemplaza: propone, el operador decide.
4. Densidad útil para un operador diario, sin ruido de marketing.

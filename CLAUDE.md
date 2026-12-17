# Mise by Rengo — Instrucciones del proyecto

> ⚠️ **IMPORTANTE — REGLAS DEL PROYECTO (OBLIGATORIAS)**
>
> 1. **No se escribe ninguna línea de código hasta que la documentación de [Docs/](Docs/) esté terminada y aprobada** por RENGO (ver estado en [Docs/README.md](Docs/README.md)).
> 2. **La documentación vive en `Docs/` en formato Markdown (`.md`) y se actualiza cada vez que se hace un cambio** (requisitos, diseño, decisiones o código). Ningún cambio se considera terminado si la documentación no lo refleja.
> 3. Cada cambio se registra en el **Control de cambios** de [Docs/README.md](Docs/README.md) con fecha, documento afectado y descripción.
> 4. Nada propio de un restaurante va fijo en el código: todo es configuración.
> 5. Si falta información, no se inventa: se marca `[SUPUESTO]` o `[PENDIENTE DE DEFINIR]` y se agrega a [Docs/16-preguntas-abiertas.md](Docs/16-preguntas-abiertas.md).

## Qué es
Mise by Rengo es un POS para restaurantes, estándar y configurable, que RENGO vende a varios clientes. Modelo multicliente: un solo código compilado una vez; por cliente, un proceso backend (pm2), una base PostgreSQL y un dominio, detrás de Caddy en un VPS Hetzner sin Docker.

## Sistema visual: paleta Botanical Graphite
Detalle, tabla de contraste y reglas por módulo en [Docs/18-sistema-de-diseno.md](Docs/18-sistema-de-diseno.md). Resumen obligatorio para cualquier trabajo de UI:

| Token | Hex | Uso |
|---|---|---|
| `primary` | `#243A35` | Identidad de la app: botones principales, navegación activa, encabezados destacados, selección, acciones prioritarias |
| `secondary` | `#526D61` | Botones secundarios, íconos activos, enlaces, elementos interactivos de menor jerarquía |
| `accent` | `#A5A58D` | Solo complemento: etiquetas, indicadores pequeños, detalles. Nunca dominante ni como texto sobre fondo claro |
| `surface` | `#E9E5D8` | Tarjetas suaves, contenedores, separadores, fondos de componentes |
| `background` | `#F8F7F2` | Fondo general |
| `success` / `warning` / `error` | `#38845B` / `#D69B3D` / `#C65353` | Solo funcionales. `warning` siempre con texto `primary`, nunca blanco |

- **Campos numéricos y contadores:** siempre `NumberInput` / `NumberStepper` de `core/ui` (dejan borrar y escribir; nunca `Number(e.target.value)` en cada tecla). Ver Docs/18 §6b.
- **Imágenes:** siempre `ImagePicker` de `core/ui`: se comprimen antes de subir y se pueden pegar del portapapeles o arrastrar (Docs/18 §6b).
- Fondos claros, jerarquía consistente, sin colores fuera de la paleta, colores solo por token (nunca hex sueltos), contraste WCAG 2.2 AA y el estado nunca se comunica solo con color.
- Implementar el sistema visual **no cambia la lógica ni la funcionalidad**.
- En color manda Botanical Graphite; la skill `claude` queda como referencia de tipografía, espaciado y estilo.
- Sin modo oscuro. El cliente solo puede cambiar `primary` (con validación de contraste). Los colores van por tema (`frontend/src/styles/themes/`), ver Docs/18 §8.

## Skills del proyecto (`.claude/skills/`)

| Skill | Origen | Uso en Mise |
|---|---|---|
| `design-taste-frontend` (Taste Skill 2.5) | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) | Pensada para sitios de marketing (landing pages). Úsala para páginas públicas de RENGO/Mise. En la app POS (mesero, caja, KDS) mandan los RNF de usabilidad de [Docs/02-requisitos.md](Docs/02-requisitos.md). Trae un hook `Stop` que solo actúa si existe una carpeta `.taste-skill/` |
| `web-design-guidelines` | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) | Revisión de UI contra las Web Interface Guidelines (descarga las reglas en cada revisión) |
| `emil-design-eng` | [emilkowalski/skills](https://github.com/emilkowalski/skills) | Pulido de UI y decisiones de animación |
| `playwright-cli` | [microsoft/playwright-cli](https://github.com/microsoft/playwright-cli) | Automatizar el navegador y probar la PWA. Requiere `npm install -g @playwright/cli@latest` |
| `claude` (carpeta `awesome-design-claude`) | [bergside/awesome-design-skills](https://github.com/bergside/awesome-design-skills) | Referencia de tipografía, espaciado y estilo editorial (WCAG 2.2 AA). **En color manda Botanical Graphite** ([Docs/18](Docs/18-sistema-de-diseno.md)); el cliente solo puede cambiar `primary` (PA-048) |

## Estructura y reparto del trabajo
- Las carpetas del repositorio están definidas en [Docs/19-estructura-del-proyecto.md](Docs/19-estructura-del-proyecto.md). **No se crean carpetas fuera de esa guía** sin agregarlas primero al documento.
- **Desde 2026-12-17 trabaja solo Deniscito** (PA-062): Pablito dejó el proyecto y todo lo pendiente y lo que venga es de Deniscito. El reparto anterior por módulos (Persona 1 = Pablito, Sala y caja; Persona 2 = Deniscito, Cocina y gestión) queda como historia en [Docs/17-plan-de-trabajo.md](Docs/17-plan-de-trabajo.md).
- **Marca comercial: DENGO** (PA-060). Precios y planes en [Docs/21-plan-de-precios.md](Docs/21-plan-de-precios.md); FEL en [Docs/22-facturacion-fel.md](Docs/22-facturacion-fel.md).
- **Reasignación (desde 2026-11-23):** si una tarea del otro es del **mismo hito**, se puede avanzar para no quedar bloqueado, dejando constancia en "Tareas reasignadas" ([Docs/17 §3.1](Docs/17-plan-de-trabajo.md#31-tareas-reasignadas)) y en el Control de cambios.
- **Cada quien trabaja en su rama** (desde 2026-11-23, tarde): Pablito en `dev-pablo`, Deniscito en `dev-denis`. `git pull` antes de empezar (y traer `main` a la rama si el otro ya integró); los cambios llegan a `main` por merge (pull request).
- **Commits:** Claude hace un commit **por cada cambio** (funcionalidad, corrección o documento) con el usuario de git configurado (quien trabaja) y **sin** la línea `Co-Authored-By` de Claude. Mensajes cortos, en inglés, con prefijo (`feat:`, `fix:`, `docs:`). Nada de lotes grandes. Después de cada commit importante, **push** a la rama de quien trabaja (`origin dev-pablo` o `origin dev-denis`), nunca directo a `main`.

## Dónde empezar
- Índice de la documentación: [Docs/README.md](Docs/README.md)
- Arquitectura y ADR: [Docs/06-arquitectura-adr.md](Docs/06-arquitectura-adr.md)
- Modelo de datos: [Docs/07-modelo-de-datos.md](Docs/07-modelo-de-datos.md)

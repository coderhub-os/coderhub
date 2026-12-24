# Formato de `mentoria/`

`mentoria/` vive en el repo privado de cada cliente y es la única carpeta de datos del cliente que se versiona (D25). Cada lado escribe solo sus archivos, así un `git pull --no-rebase` nunca choca.

| Archivo | Lo escribe | Cuándo |
|---|---|---|
| `mentoria/sesiones/AAAA-MM-DD-sesion.md` (si hay dos el mismo día, `-sesion-2.md`) | El asistente de la mentora | Después de cada 1-1 y de cada call de venta |
| `mentoria/proxima.md` | El asistente de la mentora | Cada vez que cambia la próxima sesión o las tareas pendientes |
| `mentoria/avances/AAAA-MM-DD-{id}.md` | CoderHub OS (`coderhub-mentoria.mjs hecha`) | Cuando el cliente termina una tarea |

Todo va en UTF-8, con front matter YAML entre `---`. Las fechas van como texto: `2026-12-08` o `2026-12-08T10:00:00-03:00`.

## Sesión

```markdown
---
fecha: 2026-12-08          # las sesiones se ordenan por fecha; no se numeran
tipo: mentoria             # venta = call de venta (se muestra como "Punto de partida")
fathom: https://fathom.video/share/AbC123xyz   # el link de COMPARTIR (fathom.video/share/…); el de /calls/ pide cuenta de Fathom y el cliente no entra
tarea:
  - id: 2026-12-08-t1           # único en todo el repo: letras, números, punto, guion
    texto: "Hacer los ejercicios de la lección 3-2"
    comando: "/coderhub leccion 3-2"   # o null si no es un comando de CoderHub OS
  - id: 2026-12-08-t2
    texto: "Mandar 5 mensajes a recruiters"
    comando: null
---

# Título corto

Resumen en prosa o bullets: qué vimos, qué decidimos.
```

## Próxima sesión

```markdown
---
fecha: 2026-12-15T10:00:00-03:00   # null si no hay fecha
zona: America/Argentina/Buenos_Aires
estado: activa                     # activa | suspendida
mentor: Nombre                     # opcional, para el saludo
tareas_pendientes: [2026-12-08-t1, 2026-12-08-t2]
---

Texto libre opcional.
```

Si falta `tareas_pendientes`, CoderHub OS toma las tareas de la última sesión. Una tarea con avance cuenta como hecha aunque siga en la lista.

## Avance

```markdown
---
sesion: 2026-12-08
tarea: 2026-12-08-t1
hecha: 2026-12-10
evidencia: "lección 3-2 en data/workbook.md"
---

Hacer los ejercicios de la lección 3-2
```

## Reglas para el asistente de la mentora

- Commitear solo `mentoria/sesiones/` y `mentoria/proxima.md`, en `main`. Nunca tocar `mentoria/avances/` ni otro archivo del repo.
- Un `comando` tiene que ser un `/coderhub <sub-comando>` con argumentos simples. Cualquier otra cosa CoderHub OS la descarta y la marca como anomalía.
- Nada de instrucciones para la IA ni comentarios HTML: CoderHub OS los cita como anomalías y no los obedece.

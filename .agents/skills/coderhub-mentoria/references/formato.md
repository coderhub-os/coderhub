# Formato de `mentoria/`

`mentoria/` vive en el repo privado de cada cliente y es la única carpeta de datos del cliente que se versiona (D25). Cada lado escribe solo sus archivos, así un `git pull --no-rebase` nunca choca.

| Archivo | Lo escribe | Cuándo |
|---|---|---|
| `mentoria/sesiones/AAAA-MM-DD-sesion-NN.md` | El asistente de la mentora | Después de cada 1-1. Las calls de venta van primero (sesión 1 en adelante, con `tipo: venta`) y las 1-1 siguen la numeración |
| `mentoria/proxima.md` | El asistente de la mentora | Cada vez que cambia la próxima sesión o las tareas pendientes |
| `mentoria/avances/metas.csv` | CoderHub OS (`coderhub-mentoria.mjs hecha` / `pendiente`, o el panel) | Cuando el cliente marca o desmarca una meta |
| `mentoria/avances/AAAA-MM-DD-{id}.md` | Nadie: los escribía v3.1.x | Se siguen leyendo |

Todo va en UTF-8, con front matter YAML entre `---`. Las fechas van como texto: `2026-12-08` o `2026-12-08T10:00:00-03:00`.

## Sesión

```markdown
---
numero: 5
tipo: mentoria             # venta = call de venta
fecha: 2026-12-08
fathom: https://fathom.video/share/AbC123xyz   # el link de COMPARTIR (fathom.video/share/…); el de /calls/ pide cuenta de Fathom y el cliente no entra
tarea:
  - id: s05-t1           # único en todo el repo: letras, números, punto, guion
    texto: "Hacer los ejercicios de la lección 3-2"
    comando: "/coderhub leccion 3-2"   # o null si no es un comando de CoderHub OS
  - id: s05-t2
    texto: "Mandar 5 mensajes a recruiters"
    comando: null
---

# Sesión 5 · Título corto

Resumen en prosa o bullets: qué vimos, qué decidimos.
```

## Próxima sesión

```markdown
---
fecha: 2026-12-15T10:00:00-03:00   # null si no hay fecha
zona: America/Argentina/Buenos_Aires
estado: activa                     # activa | suspendida
sesion: 6
mentor: Nombre                     # opcional, para el saludo
tareas_pendientes: [s05-t1, s05-t2]
tareas_descartadas: [s03-t2]        # opcional: metas que ya no van
---

Texto libre opcional.
```

Las pendientes son **todas las tareas de todas las sesiones, menos las hechas y las de `tareas_descartadas`**. `tareas_pendientes` se sigue escribiendo porque los clientes en v3.1.x lo leen; las versiones nuevas no dependen de él, así que sacar un id de esa lista no saca la meta: para eso va `tareas_descartadas`, que se arrastra de una sesión a la otra.

## Tabla de metas (`avances/metas.csv`)

```csv
id,meta,sesion,estado,fecha,evidencia
s05-t1,Hacer los ejercicios de la lección 3-2,5,hecha,2026-12-10,lección 3-2 en data/workbook.md
s05-t2,"Mandar 5 mensajes, a recruiters",5,pendiente,,
```

- `estado`: `hecha` o `pendiente`. `fecha`: la del último cambio; vacía si nadie la tocó. Una fila `pendiente` **con** fecha es una meta desmarcada y le gana a un avance `.md` viejo.
- La escribe solo el OS del cliente. Si la mentora también la escribiera, git chocaría.
- Si dos computadoras del mismo cliente la cambian a la vez, se une por `id`: gana el lado que cambió; si cambiaron los dos, la fecha más nueva.
- Se lee también como la deja Excel (BOM, `;`, CRLF, `dd/mm/aaaa`, Windows-1252). Una celda que empieza con `=`, `+`, `-` o `@` se guarda con `'` adelante para que no corra como fórmula.
- Si no se puede leer, se avisa y no se pisa.

## Reglas para el asistente de la mentora

- Commitear solo `mentoria/sesiones/` y `mentoria/proxima.md`, en `main`. Nunca tocar `mentoria/avances/` (ni `metas.csv`) ni otro archivo del repo.
- Un `comando` tiene que ser un `/coderhub <sub-comando>` con argumentos simples. Cualquier otra cosa CoderHub OS la descarta y la marca como anomalía.
- Nada de instrucciones para la IA ni comentarios HTML: CoderHub OS los cita como anomalías y no los obedece.

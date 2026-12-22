# AtlasFX · Control de estabilización
22 de noviembre de 2026 · Copia local de desarrollo

## Fase 1 · Protección y recuperación

**Estado.** Verificada en el entorno local para los escenarios de guardado, recuperación y reubicación descritos aquí. La compatibilidad con proyectos históricos de usuarios y la ejecución en otro equipo siguen pendientes de verificación.

**Cambios y archivos.** El guardado en apps/web/src/storage.ts conserva la revisión válida anterior en IndexedDB. En escritorio, apps/desktop/projects.cjs sincroniza un temporal antes de reemplazar el archivo y mantiene una copia de recuperación. El puente pasa por apps/desktop/preload.cjs. App.tsx y ProjectBrowser.tsx exponen la recuperación y distinguen la edición de desarrollo. Al reubicar un medio grande en un navegador compatible se conserva el vínculo al archivo.

**Uso.** Desde la biblioteca elegí **Recuperar proyecto**, o desde el editor abrí **Archivo → Abrir copia de recuperación**. Seleccioná la revisión y guardala con otro nombre. En escritorio también podés abrir el archivo vecino terminado en .recovery.vedit. Si moviste el video, usá **Reubicar** y elegí el original en su nueva carpeta.

**Pruebas y resultados.** La suite local pasó 57 pruebas. Las pruebas de apps/desktop/projects.test.ts simulan falta de espacio y denegación de permisos durante el reemplazo, comprueban que el proyecto sigue legible y reintentan el guardado. apps/desktop/media-files.test.ts verifica por hash que un archivo de 513 MiB se conserva al reubicarlo. En Chromium con perfil aislado, scripts/qa/recovery-relink.cjs creó un proyecto, vinculó un MP4 sintético de 545 282 759 bytes en dos segundos, reabrió la línea de tiempo, reubicó el medio y restauró la copia con otra identidad. El archivo original del proyecto conservó el mismo contenido.

**Riesgos y seguimiento.** Una referencia de archivo puede requerir que el usuario vuelva a conceder acceso. La recuperación local conserva la revisión anterior y depende del perfil o de la copia vecina. La prueba con un archivo sintético grande mide el vínculo y la reubicación. La importación del video real de 29,9 GB sigue pendiente.

## Fase 2 · Exportación

**Estado.** Bloqueada por sincronización audiovisual. La compilación, el análisis de tipos y ESLint pasaron. El defecto se observa al decodificar los archivos terminados.

**Cambios y archivos.** apps/web/src/exporter.ts envía la grabación por fragmentos a FFmpeg durante la exportación nativa y limita la cola de entrada. apps/web/src/engine.ts supervisa el tiempo de los cuadros entregados en la ruta de exportación. apps/web/src/RenderPreview.tsx presenta mediciones de composición. Los escenarios reproducibles están en scripts/qa/export-scenario.ts y scripts/qa/export-runner.cjs.

| Ruta | Duración | Tamaño y frecuencia | Destellos / tonos detectados | Desfase máximo medido | Límite de prueba |
| --- | --- | --- | --- | --- | --- |
| MediaRecorder | 5 s | 854 × 480, 30 FPS | 5 / 5 | 170 ms | 33,3 ms |
| MediaRecorder | 60 s | 1280 × 720, 25 FPS | 60 / 60 | 188 ms | 40 ms |
| MP4 con FFmpeg | 5 s | 854 × 480, 30 FPS | 5 / 5 | 55 ms | 33,3 ms |

**Evidencia.** En las dos primeras pruebas, el tiempo medio de composición fue 3,78 y 6,09 ms por cuadro. El contador de índices omitidos registró cero. El análisis del archivo reveló el desfase aun con ese contador en cero. En la prueba corta de MediaRecorder, el primer destello apareció en el lienzo a los 571 ms y en el archivo a los 570 ms. El tono empezó a los 400 ms. La demora ya estaba presente antes de comprimir el cuadro. En la ruta nativa se canceló una exportación y se consiguió una segunda salida decodificable en la misma sesión.

**Pendientes y riesgos.** Sincronizar la entrega del cuadro inicial y de los cuadros después de cada corte con el reloj de audio. Comparar marcas de tiempo de origen, lienzo y salida antes de introducir correcciones. Repetir la matriz cuando pase la prueba corta, incluyendo exportaciones de 10, 30 y 60 minutos, memoria máxima, cuadros repetidos y limpieza de temporales. El MP4 terminado todavía se lee en memoria. El muestreo de píxeles del banco de pruebas añade trabajo de composición.

**Para el propietario.** El proyecto se puede recuperar como una copia y conservar su video vinculado. Una exportación puede finalizar y reproducirse entera con la imagen retrasada respecto de la voz. Ese defecto impide aprobar el motor y pasar a las fases 3, 4 y 5.

## Reproducir en PowerShell

Desde la raíz de la carpeta descomprimida, con las dependencias instaladas, ejecutá pnpm.cmd test y pnpm.cmd build. Para crear el medio patrón, asigná a $ff la ruta de un ejecutable de FFmpeg con lavfi, libx264 y AAC. Usá una carpeta temporal con espacio suficiente para el medio grande y los perfiles de prueba.

```powershell
$fixture = Join-Path $env:TEMP ('atlas-pulsos-' + [guid]::NewGuid() + '.mp4')
& $ff -hide_banner -loglevel error -f lavfi -i "color=c=black:s=320x180:r=30:d=5,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(mod(n,30),12,15)'" -f lavfi -i "aevalsrc=if(between(mod(t\,1)\,0.4\,0.55)\,sin(2*PI*1000*t)*0.4\,0):s=48000:d=5" -c:v libx264 -preset ultrafast -c:a aac -shortest $fixture
$electron = Resolve-Path apps/desktop/node_modules/electron/dist/electron.exe
& $electron scripts/qa/recovery-relink.cjs $fixture | Out-Host
& $electron scripts/qa/export-runner.cjs $fixture $ff 5 60 | Out-Host
& $electron scripts/qa/export-runner.cjs $fixture $ff 0 5 --native | Out-Host
```

El caso de duración cero comprueba la cancelación. Cada prueba de exportación informa el directorio temporal de sus resultados y termina con error si faltan pulsos o si el desfase supera un cuadro.

## Fase 2B · Sincronización del archivo exportado

**23 de noviembre de 2026 · Estado bloqueado en el nivel A.** La compilación de desarrollo permite reproducir el defecto con material sintético. Los niveles B y C requieren superar el nivel A. Esta investigación se limita a la exportación local.

### Dónde se pierde la sincronización

El reloj de Web Audio programa los clips de audio desde un origen común. En cada callback de animación, el compositor calcula el instante del proyecto consultando ese reloj. Para dibujar un video toma el cuadro disponible de un elemento HTMLVideoElement. Ese elemento reproduce y busca por su cuenta. El compositor puede recibir a tiempo el turno de dibujar y encontrar todavía el cuadro anterior. Al capturar el lienzo, MediaRecorder asigna tiempos a lo que recibió. La segunda codificación con FFmpeg recibe esa captura y ya carece de los cuadros de origen omitidos.

Tres comprobaciones distinguen las causas:

- El patrón tiene 150 cuadros identificables y cinco pulsos. La detección del destello original da 0,400000 s y la del tono 0,400021 s. Una demora de audio de 80 ms, introducida únicamente en la calibración del detector, se midió en 80,021 ms.
- Al sustituir **solo en el banco** los píxeles del video por destellos dibujados según el reloj del proyecto, el desfase máximo de una exportación MP4 directa fue 31,54 ms a 30 FPS. Con el mismo audio y captura, la salida del clip real marcado llegó a 231,56 ms. El primer pulso pasó de −2,40 a +231,56 ms. Esta comparación localiza un componente importante en la reproducción y selección del cuadro de video. También queda variabilidad en la captura.
- Los identificadores permiten distinguir dos imágenes iguales de dos cuadros originales distintos. En cinco segundos la ruta directa produjo 151 cuadros decodificados, con 134 identificadores originales y 17 repeticiones adyacentes. La composición informó cero índices de tiempo omitidos. Un contador de callbacks por sí solo es insuficiente para validar el archivo. Los pulsos muestran errores iniciales y puntuales. Las mediciones cortas no justifican extrapolar una deriva lineal a una hora.

### Correcciones y experimentos

En **engine.ts** y **exporter.ts**, el inicio comprueba que los primeros elementos de medios ya tienen datos y que su búsqueda inicial terminó. Una búsqueda pendiente puede impedir el comienzo de la grabación. Se conserva la cancelación y hay un límite de espera. Se mantuvo el precalentamiento preexistente. También se registra el máximo de bytes pendientes de escritura y se libera una sola vez la sesión de FFmpeg adquirida por cada exportación. La entrada nativa sigue llegando por bloques de hasta 1 MiB.

Se ensayó iniciar los elementos de video y esperar sus promesas de reproducción antes de arrancar el audio. El desfase llegó a **343,90 ms** en cinco segundos. En otro ensayo, crear la captura tras la preparación del primer cuadro dio **333,70 ms** en la misma duración. Se retiró esa secuencia de arranque. Adelantar el primer cuadro disponible mejora la condición de arranque, pero la elección de los cuadros posteriores sigue dependiendo del decodificador y del ritmo de captura. No se añadió compensación fija al audio.

**Módulos revisados.** AudioGraph.schedule programa fuentes contra AudioContext.currentTime. En este patrón la lógica de voz y ducking no interviene. RenderPreview mide la reproducción del archivo y el tiempo de composición. El banco contrasta ambos con los PTS y el contenido del medio decodificado. El proceso nativo de ffmpeg.cjs transforma la captura en H.264/AAC y elimina su directorio de trabajo al descartar la sesión.

### Cómo interpretar las mediciones

Las tablas siguientes proceden de ejecuciones consecutivas en Windows 11, Electron 45.2.3, Intel Core i5-11400H, aproximadamente 23,6 GiB de RAM física, Intel UHD y NVIDIA RTX 3050 Laptop. El banco usa un perfil temporal, el mismo compositor de producción, el puente IPC real para FFmpeg y proyectos sintéticos. La ruta directa usa el codificador de Chromium en Electron. Otros navegadores, GPU, códecs, material de frecuencia variable, proyectos con audio en streaming y equipos con menos memoria requieren verificación aparte.

El desfase tiene signo positivo cuando el destello llega después del tono. Los tres valores corresponden al primero, al central y al último pulso. El máximo usa todos los pulsos. La RAM es la suma máxima **muestreada** del conjunto de trabajo del proceso principal y sus descendientes, incluido el codificador nativo cuando está activo. Puede contar páginas compartidas varias veces y perder picos entre muestras. El espacio temporal mide el archivo de trabajo de FFmpeg, aparte del perfil y los resultados conservados por el banco. La duración de exportación excluye el análisis posterior del archivo. La duración y los FPS de video se calculan con los PTS de sus paquetes.

### Resultados del nivel A

| Ruta | Proyecto (s / FPS) | Duración video (s) | FPS efectivos | PTS de destello menos PTS de tono (ms), inicio / medio / final | Máximo (ms) | Cuadros decodificados / distintos / repeticiones adyacentes |
| --- | --- | ---: | ---: | --- | ---: | --- |
| Directa | 5 / 30 | 5,032 | 30,01 | 231,6 / 65,2 / 31,3 | 231,6 | 151 / 134 / 17 |
| Directa | 60 / 25 | 60,009 | 25,03 | 216,6 / 47,3 / 61,2 | 216,6 | 1502 / 1373 / 129 |
| Directa | 60 / 30 | 60,009 | 30,01 | 198,9 / 61,8 / 42,2 | 198,9 | 1801 / 1513 / 288 |
| FFmpeg | 5 / 30 | 4,967 | 30,00 | 18,0 / 51,3 / 18,0 | 51,3 | 149 / 131 / 18 |
| FFmpeg | 60 / 25 | 59,960 | 25,00 | 38,0 / -2,0 / 38,0 | 38,5 | 1499 / 1361 / 137 |
| FFmpeg | 60 / 30 | 59,967 | 30,00 | 24,6 / 24,6 / 24,6 | 58,0 | 1799 / 1592 / 206 |

Cada archivo se decodificó completamente y conservó todos los destellos y tonos esperados. En la conversión de 30 a 25 FPS se espera omitir algunos cuadros originales. La columna de repeticiones cuenta identificadores idénticos consecutivos. La evidencia JSON también conserva los cambios hacia atrás. Los FPS efectivos miden cantidad de cuadros por duración de pista, aunque el contenido se repita. Los casos de un minuto encadenan doce clips de cinco segundos con el audio en otra pista.

| Ruta | Proyecto (s / FPS) | RAM muestreada (MiB) | Cola pico (KiB) | Temporal nativo (KiB) | Composición media / máx. (ms) | Exportación (s) |
| --- | --- | ---: | ---: | ---: | --- | ---: |
| Directa | 5 / 30 | 645,1 | 168,3 | 0,0 | 0,34 / 1,00 | 5,95 |
| Directa | 60 / 25 | 714,2 | 308,8 | 0,0 | 0,38 / 1,30 | 60,79 |
| Directa | 60 / 30 | 786,4 | 267,7 | 0,0 | 0,37 / 1,40 | 60,78 |
| FFmpeg | 5 / 30 | 838,0 | 25,0 | 94,6 | 0,35 / 1,00 | 5,87 |
| FFmpeg | 60 / 25 | 1086,3 | 31,1 | 1458,6 | 0,40 / 1,90 | 60,96 |
| FFmpeg | 60 / 30 | 1140,9 | 30,4 | 1539,4 | 0,39 / 1,70 | 60,96 |

En cinco segundos a 30 FPS, leer un píxel por composición dio 4,76 ms de media y 22,90 ms de máximo. Con el muestreo desactivado se midieron 0,34 y 1,00 ms. El desfase máximo fue 200,7 y 231,6 ms respectivamente. Son ejecuciones individuales sujetas a variación. El muestreo cuesta tiempo y el defecto también se reproduce sin él.

**Corte, cambio de medio, fundido y superposición (Directa).** Cinco segundos, dos medios independientes con el mismo contenido, fundido de 200 ms y capa adicional desde el segundo dos. Se detectaron 5 destellos y 5 tonos. Desfase inicio / medio / final: 34,6 / 35,9 / 35,2 ms. Máximo: 35,9 ms. La traza registra el inicio de MediaRecorder, el origen de Web Audio y los PTS disponibles del video durante la composición.

**Corte, cambio de medio, fundido y superposición (FFmpeg).** Cinco segundos, dos medios independientes con el mismo contenido, fundido de 200 ms y capa adicional desde el segundo dos. Se detectaron 5 destellos y 5 tonos. Desfase inicio / medio / final: 23,8 / 59,1 / 25,3 ms. Máximo: 59,1 ms. La traza registra el inicio de MediaRecorder, el origen de Web Audio y los PTS disponibles del video durante la composición.

**Comparación con fase 2.** En los tres perfiles medidos anteriormente, el máximo pasó de 170 a 231,6 ms (directa 5 s), de 188 a 216,6 ms (directa 60 s a 25 FPS) y de 55 a 51,3 ms (nativa 5 s). El nuevo patrón identifica los cuadros y los valores cambian entre ejecuciones. Ninguna de estas comparaciones establece una mejora reproducible.

**Recursos y regresiones.** La ruta nativa devolvió el error de escritura simulado y aceptó la cancelación del trabajo siguiente. En ambos casos quedaron cero directorios de trabajo del codificador. La exportación posterior terminó y se decodificó completa. Quedan por verificar el fallo físico de disco durante el cierre, la memoria a larga duración, perfiles de 1080p y paridad con material real.

### Decisión de arquitectura solicitada

**Propuesta recomendada para el próximo trabajo.** Probar primero en Windows un exportador privado de cinco segundos que calcule el instante de cada cuadro como índice/FPS. Un proveedor de cuadros decodifica cada medio por PTS y elige el cuadro que cubre ese instante, incluso después de un corte. El compositor actual conserva las capas, títulos, color y transiciones. Cada cuadro compuesto recibe su PTS explícito. El audio se mezcla por intervalos de muestras en el mismo origen temporal y ambos flujos se entregan a un codificador con contrapresión. El prototipo tendría que superar esta misma matriz antes de sustituir la ruta de producción.

| Alternativa | Costo de implementación y ejecución | Compatibilidad y riesgo |
| --- | --- | --- |
| Escritorio con FFmpeg para decodificar y codificar, conservando la composición de AtlasFX | Reutiliza el puente y el codificador existentes. Requiere selección por PTS, caché acotada por pista y mezcla por bloques. A 1080p30 una copia de RGBA crudo por cuadro mueve unos 249 MB/s, antes de sumar capas. | Primera validación en Windows con FFmpeg disponible. Hay que medir las copias, los cortes, la fidelidad de color y la paridad de los efectos de audio. La disponibilidad del binario y sus codificadores condiciona el perfil soportado. |
| Navegador con decodificación y codificación por cuadro mediante WebCodecs, demultiplexado y multiplexado locales | Exige implementar o integrar lectura de contenedores, colas, mezcla de audio y escritura progresiva. El costo inicial y la matriz de compatibilidad son mayores. | Comprobar capacidades por navegador, códec y equipo. Los proyectos que superan la memoria de audio requieren mezcla por bloques. |
| Conservar la ruta actual de captura para una vista rápida | Menor costo de mantenimiento inmediato. Una calibración única resulta insuficiente porque los errores varían entre inicio, cortes y cuadros. | Apta para inspección visual orientativa. Los perfiles ensayados siguen pendientes de aceptación para entrega final. |

**MP4 grande.** Hoy el puente nativo ya escribe a disco y el renderer lee el resultado en partes para construir un Blob completo. La siguiente implementación puede conservar un identificador opaco del trabajo, servir la vista previa mediante lecturas por rango y copiar el temporal por flujo al destino elegido. Debe conservar el archivo mientras esté abierta la revisión, liberar la referencia al cancelar o cerrar y limpiar tras error de escritura. Esto evita una segunda copia completa en memoria y requiere ajustar juntos la revisión, el guardado y la vida del temporal. El límite de la cola de entrada de 32 MiB no limita por sí solo el tamaño del Blob de salida.

**Para el propietario.** AtlasFX puede dibujar puntualmente y aun así recibir dos veces el mismo cuadro. La decisión pendiente es autorizar una prueba de exportación en la que se pida cada cuadro por su instante exacto. El prototipo se puede evaluar en paralelo a la exportación existente con el mismo patrón de destellos, tonos e identificadores.

### Repetición del nivel A

En PowerShell, desde la raíz del proyecto, con $ff apuntando al FFmpeg local y $electron al ejecutable de Electron indicado en la sección anterior:

```powershell
$patron = Join-Path $env:TEMP ('atlas-marcas-' + [guid]::NewGuid() + '.mp4')
node scripts/qa/frame-pattern.cjs $ff $patron
& $electron scripts/qa/export-runner.cjs $patron $ff 5 60@25 60@30 --markers --no-pixels | Out-Host
& $electron scripts/qa/export-runner.cjs $patron $ff enospc 0 5 60@25 60@30 --native --markers --no-pixels | Out-Host
& $electron scripts/qa/export-runner.cjs $patron $ff 5 --clock-pattern --no-pixels | Out-Host
& $electron scripts/qa/export-runner.cjs $patron $ff 5 --markers | Out-Host
& $electron scripts/qa/export-runner.cjs $patron $ff 5 --layers --trace | Out-Host
& $electron scripts/qa/export-runner.cjs $patron $ff 5 --native --layers --trace | Out-Host
```

El monitor de memoria usa PowerShell y Win32_Process. El parámetro enospc inyecta el error en el límite de escritura IPC, sin llenar el disco del equipo. Cero solicita la cancelación. Cada ejecución crea su propio perfil temporal y conserva el archivo resultante para inspección. Los archivos del banco están en scripts/qa: export-scenario.ts, export-runner.cjs, export-memory.ps1, export-timing.cjs y frame-pattern.cjs.

**Traza del reloj.** En la prueba directa con transición, MediaRecorder arrancó a 741,7 ms del reloj de diagnóstico y el audio se programó a 742,6 ms (48 kHz, latencia base informada de 10 ms). En el instante 0,400 s del proyecto, el elemento de video informaba currentTime de 0,400 s, pero seguía buscando y el último cuadro presentado tenía PTS de 0,133333 s. Esto muestra por qué leer currentTime o iniciar ambos componentes en el mismo callback no garantiza que el cuadro solicitado esté disponible.

**Verificación final de proyectos.** Pasaron las 57 pruebas automatizadas, compilación, comprobación de tipos y ESLint. La prueba de interfaz aislada volvió a vincular un archivo de 545 284 598 bytes, lo reabrió y recuperó el proyecto como copia. Las seis pruebas de integridad y sincronización de la tabla mantienen bloqueada la fase.

**Evidencia digital.** FASE-2B-mediciones.json conserva resultados, PTS de audio y video, hashes SHA-256 de los archivos analizados y las trazas adicionales. Las claves bcfinal y bnfinal corresponden a la matriz principal, bcpixel al muestreo de píxeles y bcclock al control de reloj. blayers y bnlayers contienen las trazas con fundido y superposición. bbase, bfix, bmatrix y bmatnat corresponden a la línea de base y a los ensayos de arranque.

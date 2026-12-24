# Cuerpo sonoro

Visuales en vivo que nacen de la silueta de quien está frente a la cámara y siguen el sonido (voz o música).

La idea: **el sonido viaja**. Cada línea a cierta distancia del cuerpo muestra lo que sonó hace ese tiempo. Un golpe de bombo sale de la silueta como una onda de color; los graves van hacia los pies y los agudos hacia la cabeza.

Ábrela en Chrome, Edge, Firefox o Safari recientes (necesita WebGL2), permite cámara y micrófono, y canta o pon música. También puedes elegir un video o una canción. Sin cámara, una figura baila en tu lugar.

- Toque: mostrar u ocultar controles · Doble toque: cambiar escena
- Escenas: Isolíneas, Horizonte, Radial, Geometría, Cronos, Corriente (Auto cambia con el compás)
- Teclado: 1–6 escenas, ← → anterior y siguiente, H controles, A auto, V video, F pantalla completa
- En la dirección: `?escena=3` abre en esa escena · `?calidad=0.7` fija la resolución (0.3 a 1; sin esto se ajusta sola)

## Cómo está hecho

| Archivo | Qué hace |
| --- | --- |
| `src/audio.js` | 32 bandas con ganancia automática, golpes, tempo y fase, altura de la voz, historia de 4 s |
| `src/body-core.js` | Máscara a campo de distancia, rasgos del cuerpo y color de la ropa |
| `src/body.worker.js`, `src/body.js` | Segmentación fuera del hilo principal, con respaldo si el navegador no puede |
| `src/shaders.js` | Las escenas, la estela y la imagen final |
| `src/renderer.js` | WebGL2 y resolución adaptativa |
| `src/main.js` | Une todo: entradas, movimiento, color e interfaz |

Para probar en local: `python3 -m http.server` y abrir `http://localhost:8000`. Pruebas: `node --test tests/*.test.mjs`.

Usa MediaPipe Image Segmenter (selfie segmenter), incluido en el repositorio. El video y el audio se procesan en el dispositivo.

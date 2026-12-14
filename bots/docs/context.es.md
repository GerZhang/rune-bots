# Cómo gestiona Bots el contexto

[English](context.md)

Bots mantiene un chat persistente por bot, así que una conversación puede durar meses sin que el
usuario tenga que empezar de cero. Mantener ese chat vivo es justo la ventaja — y también el coste. El
modelo no recuerda nada por su cuenta: en cada paso se reenvía toda la sesión, no solo el mensaje más
reciente. Un chat largo de bot puede llegar a 600k tokens, y sin un poco de limpieza cada turno paga
otra vez por todo ello.

## Por qué el contexto es el gasto

- **Nada se conserva gratis entre pasos.** Lo que un bot "sabe" dentro de su chat es solo la
  transcripción que el host envía con cada petición. En el lado del modelo no hay memoria a la que
  volver, así que una transcripción mayor significa una petición mayor, siempre.
- **En el plan OpenCode Go, repetir gasta cuota.** Reenviar la misma historia turno tras turno no es un
  detalle menor: una sesión de 600k tokens vuelve a pagar casi todo ese historial en cada mensaje, y
  el gasto crece con el chat en lugar de con el trabajo hecho.
- **La caché del prompt es el descuento por lo que no cambia.** Si el comienzo del prompt se mantiene
  igual de una petición a la siguiente, el proveedor puede reutilizarlo en lugar de procesarlo desde
  cero. La mayoría de las reglas siguientes existen para proteger ese descuento: reducir la
  transcripción antes de que crezca sin límite y mantener estable la parte estable del prompt.

La compactación (resumir los turnos antiguos) es la herramienta principal; el resto de esta página
describe cuándo se ejecuta, qué pasa cuando falla y cómo evita Bots que el trabajo auxiliar entre en
el chat persistente.

## Compactación

Compactar pide al host que resuma la parte antigua de una sesión para que el bot conserve espacio
para trabajar sin perder el hilo. Al compactar no se borran los archivos de memoria del bot; lo que
se reduce es la transcripción.

### Cuándo se ejecuta

El umbral de tamaño es el menor de dos números: `umbral = min(tope fijo, 50 % de la ventana del modelo)`.

- **El tope fijo** es un ajuste: **200k tokens por defecto**, configurable a 100k, 150k o 300k. También
  existe el ajuste **«ventana del modelo»**, que deja el propio tope en el 50 % de la ventana: la
  misma mitad que tomaría el umbral de todos modos, sin una cifra fija por encima.
- **La mitad de la ventana** es un techo para las ventanas conocidas: con una ventana de 256k el
  umbral es 128k aunque el tope permita 200k, porque la mitad superior queda libre como espacio de
  trabajo.
- **Con la ventana desconocida** manda el tope fijo por sí solo. Bots no inventa un tamaño de ventana
  para rellenar el hueco; el panel muestra el tamaño como desconocido en lugar de adivinar (ver el
  registro de cambios).

Junto al umbral hay dos disparos más:

- **Un chat inactivo se compacta antes.** Un chat que descansa 50 minutos con 100k tokens o más se
  compacta antes de que caduque la caché del prompt, para que la propia petición de compactación
  pueda reutilizar el prefijo en caché en lugar de pagar el precio completo solo por reducir la
  sesión.
- **Solo se ejecuta una compactación a la vez.** Un segundo disparo no inicia una compactación en
  paralelo; los resúmenes no se acumulan ni en coste ni en carreras sobre la misma sesión.

### Si la compactación falla

Una compactación fallida nunca es silenciosa:

- **Reintentos.** Bots lo intenta de nuevo a los 60 segundos, luego a los 5 minutos y después a los
  15 minutos.
- **Un error visible.** Los fallos aparecen en el panel del bot, para que el usuario sepa que el chat
  no se está compactando y por qué.
- **Una salida.** Si la sesión no baja de tamaño tras compactar, o la compactación falla tres veces,
  el panel sugiere empezar una conversación nueva con traspaso: el trabajo abierto, los datos recientes
  y tus tres últimas peticiones (literales) se conservan, y la sesión nueva empieza pequeña en lugar de dar vueltas sobre una
  transcripción que no se reduce.

## Prompt estable: lo aprendido espera su turno

Lo que un bot aprende durante un chat ya está en la transcripción de ese chat, así que el bot puede
verlo en el paso siguiente sin ayuda extra. Pasar un hecho recién aprendido al prompt de sistema al
momento no añadiría nada que la sesión no tenga ya, pero sí cambiaría el prefijo estable y haría
perder la caché del prompt en el turno siguiente.

Por eso lo aprendido espera a un momento en el que el prompt cambia de todos modos: cuando la sesión
ha descansado 10 minutos, o justo después de una compactación (donde la transcripción resumida puede
haber perdido la redacción exacta y el hecho aprendido ahora sí pertenece al prompt).

Los cambios que hace el usuario son otra cosa: las instrucciones, el modelo y los permisos se aplican
**al momento**, a mitad de conversación si hace falta. El usuario los ha pedido ahora mismo —un cambio
de permisos, en particular, no puede esperar diez minutos—, así que Bots paga el único turno sin
caché que cuesta cambiar el prefijo.

## Conversaciones entre bots

Cuando un bot pregunta a otro (`bots_ask`), la pregunta se envía pidiendo una respuesta breve, y la
respuesta que vuelve se recorta a **4.000 caracteres** por defecto (preferencia `context.teamReplyMax`, de 500 a 20.000).

El recorte está a la vuelta, y por una razón: una respuesta larga acaba en el chat persistente del bot
que preguntó y se reenvía en cada turno posterior, así que su coste se acumula. Recortar la vuelta
evita que una respuesta útil se convierta en un impuesto permanente sobre la transcripción del que
pregunta, mientras que el ajuste deja sitio para preguntas que de verdad necesitan una respuesta más
larga.

## Las rutinas corren fuera del chat

Las rutinas nuevas corren por defecto en un subagente: una sesión efímera fuera del chat del bot, en
lugar de publicar sus turnos en la transcripción persistente. El trabajo programado genera registros,
salida de herramientas y tareas de seguimiento que el bot rara vez necesita volver a leer; mantenerlo
fuera significa que el chat solo lleva la conversación, y el ruido de la rutina no se reenvía (ni se
vuelve a pagar) en cada turno posterior. Una rutina puede seguir ajustándose para correr en el chat
del bot cuando su trabajo realmente pertenece a la conversación, y las rutinas creadas antes de esta
opción siguen corriendo donde corrían siempre.

## Detectar las compactaciones del host

El host puede compactar una sesión por su cuenta, fuera de Bots. Bots se da cuenta siguiendo el
tamaño de la sesión: registra el pico de uso, y una caída **por debajo del 60 % de ese pico** se
interpreta como una compactación del host, con el pico reiniciado al tamaño actual. Así, las
comprobaciones posteriores de umbral e inactividad parten del tamaño que la sesión tiene de verdad, y
una compactación del host no parece una compactación de Bots que haya fallado al reducir nada. Es una
lectura heurística a partir de las cifras de uso, no un evento que el host anuncie.

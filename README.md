# Registro de migraña

App web para el móvil (PWA) que lleva la cuenta de la medicación para la migraña:

- **Cuántas tomas quedan** de cada medicamento en el periodo (p. ej. 6 de 10 triptanes).
- **Cuándo se puede tomar la siguiente** si se ha llegado al límite, o si hay que esperar unas horas entre tomas.
- **Historial** en calendario, con intensidad del dolor y notas opcionales; se puede corregir o borrar cualquier toma.
- **Estado del día** como en el papel: dolor sin dolor / 1 / X / XX, vómitos (V), mareo (M) y T automática al tomar un triptán.
- **Historial** por mes (igual que siempre) o por año (12 meses × 31 días), con filtros: medicación, todo, dolor, vómitos/mareo.
- **Ritmo máximo**: con límite mensual, cada tarjeta dice para cuántos días son las tomas que quedan y el ritmo para no quedarse sin ellas
  (p. ej. «6 de 10 tomas para 23 días · 1 cada 4 días como máximo»), contando todas las fechas en que se recuperan tomas. No es una pauta de tratamiento.
- **Un solo medicamento**: dentro del filtro Medicación, tanto en mes como en año, se elige un medicamento y se colorean solo sus días, con sus tomas, días y límite.
- **Medicamentos**: en Ajustes se ordenan con las flechas ↑↓ o con «Ordenar por uso (últimos 30 días)»; el orden se comparte con la familia.
  Un medicamento con tomas no se borra: se archiva (sale de Hoy, pero sus tomas siguen en el historial y en el informe) y se puede recuperar.
- **Impacto diario (MIDAS)** (opcional, se activa en Ajustes): en «Estado de hoy», «¿Te ha afectado hoy el dolor de cabeza?» (clase o trabajo, casa, planes y «Hoy no me ha afectado»);
  tarjeta «Impacto (MIDAS)» en el historial con la puntuación de los últimos 90 días calculada con lo apuntado (y cuántos días están apuntados), cuestionario MIDAS manual aparte,
  y página «Impacto en la vida diaria (MIDAS)» en el informe. Orientativo: la valoración corresponde al neurólogo. Los cuestionarios manuales se guardan en `config/midas-ID`.
- **Regla** (opcional, se activa en Ajustes): botón R en el estado del día, raya roja y ventana de −2 a +3 días en los calendarios,
  tarjeta «Regla y dolor» en el historial y página «Migraña y regla» en el informe (dolor dentro y fuera de la ventana, ciclos y gráfica por día del ciclo).
- **Informe PDF para el neurólogo**: calendario como el papel, medicación, solo dolor, vómitos y mareo, y resumen mensual con límites y notas.
- **Compartido con la familia** (opcional, con Firebase): cada uno entra con su email; lo que apunta uno lo ven los demás y queda registrado quién lo apuntó.
- Funciona **sin conexión**. Sin Firebase configurado, los datos se quedan solo en el móvil.

## Qué se puede configurar por medicamento

| Ajuste | Opciones |
|---|---|
| Límite | número máximo (p. ej. 10) |
| Qué se cuenta | cada toma, o días con toma (varias el mismo día cuentan como 1) |
| Periodo | últimos 30 días (móvil) o mes natural (se reinicia el día 1) |
| Máx. en 24 h | opcional |
| Horas mínimas entre tomas | opcional |

Cada familia (o cada móvil sin cuenta) empieza sin medicamentos y los añade desde **Ajustes**.
Los periodos de «30 días móviles» son la opción más prudente frente al mes natural.

## Publicarla en GitHub Pages (dirección antigua)

1. Crea un repositorio en GitHub (por ejemplo `registro-migrana`) y sube estos archivos a la rama `main`.
   El repositorio puede ser público: solo contiene el código, los datos de las tomas nunca salen del móvil.
2. En el repositorio: **Settings → Pages → Build and deployment → Source: Deploy from a branch**,
   rama `main`, carpeta `/ (root)` → **Save**.
3. En un par de minutos estará en `https://TU-USUARIO.github.io/registro-migrana/`.

## Instalarla en el móvil

- **Android (Chrome):** abre la dirección → menú ⋮ → **Instalar aplicación** (o «Añadir a pantalla de inicio»).
- **iPhone (Safari):** abre la dirección → botón Compartir → **Añadir a pantalla de inicio**.
  Usa siempre el icono de la pantalla de inicio: en iPhone, los datos de la app instalada son distintos de los de Safari.

Después funciona sin internet.

## Compartir con la familia (Firebase)

- Cada persona entra con su cuenta de Google y **crea una familia** (pasa a ser administradora) o **pide entrar** con el
  código de 6 caracteres de otra familia. Un administrador acepta o rechaza las solicitudes, puede quitar miembros,
  nombrar otros administradores y cambiar el código.
- Antes de subir datos se pide **consentimiento explícito** (datos de salud). Política: `privacidad.html`; aviso legal: `aviso-legal.html`.
- Las reglas de acceso (`firestore.rules`) son fijas y no contienen emails: solo los miembros de una familia leen y escriben sus datos.
- Sin cuenta, la app funciona igual y los datos se quedan en el móvil.

Dirección oficial: **https://registro-migrana.firebaseapp.com** (Firebase Hosting; así el acceso con Google funciona
también en iPhone con la app instalada). La copia de GitHub Pages muestra un aviso con la nueva dirección.

Publicar cambios (con Firebase CLI y sesión iniciada con `firebase login`):

```
firebase deploy --only firestore:rules,hosting --project registro-migrana
```

Se sincronizan el año actual y el anterior. Firebase guarda una copia en el móvil, así que se puede apuntar sin cobertura.

## Copias de seguridad

Los datos viven en el almacenamiento del navegador del móvil. Si se borran los datos del navegador,
se desinstala la app o se cambia de teléfono, se pierden. En **Ajustes → Guardar copia de seguridad**
se descarga un archivo `.json`; para recuperarlo: **Ajustes → Restaurar una copia**.
La app avisa en «Hoy» si pasan más de 30 días sin copia.

## Desarrollo

- `logic.js`: cálculos (límites, estado del día, resúmenes), sin DOM. `app.js`: interfaz. `sync.js`: Firebase (familias). `pdf.js`: informe.
- `firestore.rules`, `firebase.json`, `.firebaserc`: reglas de acceso y alojamiento en Firebase.
  `index.html`: estructura y estilos. `sw.js`: funcionamiento sin conexión. `vendor/`: Firebase y jsPDF.
- Probar en local: `python -m http.server 8000` y abrir `http://localhost:8000`.
- Pruebas de la lógica: `node --test tests/logic.test.js`
- Al publicar cambios, el móvil los recibe la segunda vez que abre la app con conexión.
  Si cambias la lista de archivos, sube también la versión de `CACHE` en `sw.js`.

## Aviso

La app solo lleva la cuenta de lo que se registra. No sustituye las indicaciones del médico:
los límites y la pauta los decide su neurólogo.

# Riffbase

Espacio de trabajo para bandas y artistas en solitario: canciones, **partituras** (MusicXML + Guitar Pro vía AlphaTab), **TAB**, grabaciones, calendario, setlists y herramientas de ensayo (metrónomo, loops por sección, teleprompter de letras, modo escenario).

- **Backend:** Flask (Python 3.11) + SQLite
- **Frontend:** Vite + TypeScript
- **Login:** propio (email + contraseña), o apúntalo a tu propio SSO/reverse-proxy (Authelia, Authentik, oauth2-proxy, Tailscale Serve, Cloudflare Access...)
- **Código:** [github.com/AndreaOsma/Riffbase](https://github.com/AndreaOsma/Riffbase)
- **Docker Hub:** [andreaosma/riffbase](https://hub.docker.com/r/andreaosma/riffbase)

UI disponible en **inglés** y **español**. 🇬🇧 [Read in English](README.md)

Las partituras se renderizan con [OpenSheetMusicDisplay](https://opensheetmusicdisplay.github.io/) para MusicXML y [AlphaTab](https://alphatab.net/) para archivos Guitar Pro (notación + TAB a la vez). El audio de referencia usa [WaveSurfer.js](https://wavesurfer-js.org/). El editor de TAB adapta partes de [Escala](https://github.com/gallegretti/escala) (MIT); ver [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## 📥 Descarga rápida

| | Plataforma | |
|:---:|---|---|
| 🐳 | **Docker / self-host** | `docker run --rm -p 8080:8080 -v riffbase_data:/data andreaosma/riffbase:latest` |
| 🪟 | **Windows** | [**Descargar instalador**](https://github.com/AndreaOsma/Riffbase/releases/latest) — `RiffbaseSetup-x.y.z.exe` |

Detalle de cada camino (datos, actualizaciones, requisitos) más abajo ↓

---

## Elige cómo usarlo

| Camino | Para quién | Datos |
|---|---|---|
| [🐳 Docker / self-host](#-self-hosted-docker) | Servidor para una banda o artista en solitario, siempre encendido, compartido por todos | SQLite en un volumen Docker |
| [🪟 Windows (instalador)](#-windows-escritorio) | Uso diario en solitario, sin servidor que mantener | SQLite en `%LOCALAPPDATA%\Riffbase\` |
| [🛠️ Desarrollo](#️-desarrollo) | Cambiar código | SQLite local de desarrollo |

---

<a id="-self-hosted-docker"></a>
## 🐳 Self-hosted (Docker)

Imagen ya construida: [andreaosma/riffbase](https://hub.docker.com/r/andreaosma/riffbase) en Docker Hub — SPA + API en un solo contenedor, puerto **8080**.

```bash
docker pull andreaosma/riffbase:latest
docker run --rm -p 8080:8080 -v riffbase_data:/data andreaosma/riffbase:latest
```

O compilando desde el código con Compose:

```bash
git clone https://github.com/AndreaOsma/Riffbase.git
cd Riffbase/deploy

cp .env.example .env
# Edita .env solo si quieres un puerto o nombre de banda distintos.
# Por defecto: puerto 8080, nombre "Band", UI en inglés, login nativo activado.

docker compose up -d --build
```

Abre `http://localhost:8080/`. En la primera carga, una **pantalla de configuración** te pide crear la cuenta de administrador (email + contraseña, mínimo 8 caracteres) y elegir modo **banda o artista en solitario**. Eso es todo.

**Valores por defecto útiles (no hace falta tocar `.env` para empezar):**

| Ajuste | Por defecto |
|---|---|
| Puerto | 8080 |
| Nombre de banda | Band |
| Login | Nativo (email + contraseña) |
| Datos | SQLite en un volumen Docker con nombre |

Para parar: `docker compose down`. Los datos persisten en el volumen entre reinicios. Para hacer copia de seguridad de la base de datos:

```bash
docker compose cp riffbase:/data/riffbase.db ./riffbase-backup.db
```

Ver [docs/DOCKER.md](docs/DOCKER.md) para rebuilds de marca, health checks y restauración; [docs/RUNBOOK.md](docs/RUNBOOK.md) para copias de seguridad programadas.

---

<a id="-windows-escritorio"></a>
## 🪟 Windows (escritorio)

Instalador: **[Releases → última versión](https://github.com/AndreaOsma/Riffbase/releases/latest)** (tag `v*`, p. ej. `v1.1.1`)

1. Descarga `RiffbaseSetup-x.y.z.exe`.
2. Instala y abre **Riffbase** — se abre tu navegador en `http://127.0.0.1:17891`.
3. Misma pantalla de configuración que en Docker. Datos en `%LOCALAPPDATA%\Riffbase\data\` — no hace falta internet para el día a día.

Sin actualizador automático — revisa [Releases](https://github.com/AndreaOsma/Riffbase/releases) cuando quieras un instalador más reciente; tu carpeta de datos sobrevive a la reinstalación.

Guía completa (backup, clave de sesión, ejecutar desde el código): **[docs/desktop-windows.md](docs/desktop-windows.md)**

---

<a id="️-desarrollo"></a>
## 🛠️ Desarrollo

**Requisitos:** Node.js 20+, Python 3.11+.

```bash
# Frontend
cp .env.example .env
npm install
npm run dev        # http://localhost:5173

# Backend (otra terminal)
cd backend
pip install -r requirements.txt
RIFFBASE_DB_PATH=./dev.db flask run --port 8080
```

El servidor de desarrollo de Vite hace proxy de `/api/` y `/auth/` a `:8080`. Las variables de configuración están documentadas en `.env.example` y se consumen en `src/config.ts`.

### Validar antes de subir cambios

```bash
# Frontend — el type-check va incluido en el build de producción
npm run build

# Backend
cd backend
.venv/bin/python -m pytest -q
```

**Tests:** `npm test` ejecuta los tests unitarios del editor e import/export (vitest). El control de accesibilidad
(axe-core, WCAG 2.2 AA, modo día y noche, reflujo a 320px) se ejecuta contra una instancia limpia — el CI lo hace
en cada despliegue y bloquea ante cualquier violación:

```bash
npm i --no-save playwright@1.63.0 @axe-core/playwright@4.13.0 && npx playwright install chromium
BASE_URL=http://127.0.0.1:8080 node e2e/a11y.mjs
```

**Móvil (opcional, Capacitor):** ni `ios/` ni `android/` están en el repo. Tras `npm run build`, genéralos en local con `npx cap sync ios` / `npx cap sync android` — ver [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md). `CAP_REMOTE_URL` controla contra qué servidor habla el shell nativo (por defecto, la misma API base con la que se compiló el bundle).

---

## Funcionalidades

| Área | Qué hay |
|---|---|
| **Canciones** | Título, tipo (original/versión), tonalidad, BPM, letra por secciones, grabaciones, imágenes |
| **Partituras** | Editor y visor de MusicXML (OSMD). Archivos Guitar Pro (`.gp`–`.gp7`) se suben y renderizan con notación + TAB vía AlphaTab |
| **Editor de TAB** | Editor estilo Guitar Pro / TuxGuitar para pistas de guitarra y bajo, sobre AlphaTab: pulsa o escribe trastes, figuras, técnicas (hammer-on, slides, bends, vibrato, palm mute, armónicos…), acordes, repeticiones, marcadores de sección, afinaciones, cejilla, varias pistas, deshacer/rehacer y teclado de trastes en el móvil. Se guarda por pista como Guitar Pro 7 con historial completo (ver, restaurar, versiones con nombre). Importa GP3–7, GPX, MusicXML, CapXML y TuxGuitar; exporta GP7, MIDI, WAV, PDF y AlphaTex. Reproductor con velocidad, loop de la selección, metrónomo, cuenta previa y mezclador de pistas |
| **Setlists** | Listas ordenadas de canciones, notas de transición, exportación a PDF (tracklist + letras), modo escenario |
| **Ensayo** | Metrónomo, loops por sección, teleprompter de letras, sincronización del cursor con la partitura |
| **Calendario y sesiones** | Eventos, sesiones de ensayo, fotos |
| **Miembros** | Roles (admin / manager / member / viewer), instrumentos, avatar, login nativo o tu propio SSO. Funciona igual de bien para un artista en solitario con manager o colaboradores que para una banda completa |
| **Banda o artista en solitario** | Elige el tipo de espacio de trabajo durante la configuración (o después, en Ajustes) — adapta los textos en toda la app: "Nombre de la banda" vs. "Nombre artístico", "Miembros de la banda" vs. "Equipo" |
| **Álbumes y relaciones** | Agrupa canciones, enlaza recursos externos |

---

## Autenticación

Por defecto, el login nativo (email + contraseña) está activado. En una instalación nueva, la primera petición lleva a la pantalla de configuración para crear la cuenta de administrador inicial.

**¿Has olvidado tu contraseña?** Pulsa "¿Has olvidado tu contraseña?" en la pantalla de login — envía un enlace de restablecimiento por email si [tienes el email configurado](#email-opcional--restablecer-contraseña). ¿No tienes email configurado, o estás bloqueado del todo? Restablécela directamente desde el contenedor, sin necesidad de SMTP:

```bash
docker compose exec riffbase flask list-members       # encontrar el email correcto
docker compose exec riffbase flask reset-password tu@email.com contraseñanueva123
```

(¿Usas la imagen independiente en vez de Compose? `docker exec -it <container> flask reset-password ...`.)

Cada miembro puede gestionar también su **propio** nombre, instrumentos, avatar (visible para toda la banda), emails alternativos y contraseña/email desde su página de perfil — sin necesitar a un admin para eso.

<a id="email-opcional--restablecer-contraseña"></a>
### Email (opcional — restablecer contraseña)

Configura estas variables en el entorno de la `api` para enviar emails de restablecimiento de verdad vía [Resend](https://resend.com):

| Variable | Para qué |
|---|---|
| `RIFFBASE_RESEND_API_KEY` | Tu API key de Resend. Sin definir = las solicitudes de restablecimiento se aceptan pero no se envía ningún email (usa el reset por CLI de arriba en su lugar). |
| `RIFFBASE_RESEND_FROM` | Remitente, p. ej. `Tu Banda <hola@tudominio.com>`. Por defecto usa una dirección de riffbase.org. |

### Autenticación externa vía SSO / reverse-proxy

¿Ya tienes Authelia, Authentik, oauth2-proxy, Tailscale Serve o Cloudflare Access delante de Riffbase? Apunta estas variables a la cabecera que tu proxy inyecta con el email del usuario autenticado — Riffbase confía en ella tal cual, así que pon Riffbase solo detrás de un proxy que garantice que el cliente no puede fijar esa cabecera directamente:

| Variable | Por defecto | Para qué |
|---|---|---|
| `RIFFBASE_TRUSTED_AUTH_HEADER` | `Cf-Access-Authenticated-User-Email` | Cabecera que lleva el email autenticado. |
| `RIFFBASE_TRUSTED_AUTH_NAME_HEADER` | `Cf-Access-Authenticated-User-Name` | Opcional: cabecera con el nombre a mostrar. |
| `RIFFBASE_TRUSTED_AUTH_ID_HEADER` | `Cf-Access-Authenticated-User-Id` | Opcional: cabecera con un id de usuario estable. |

La primera persona que aparece así (o mediante la configuración nativa) se convierte en admin automáticamente; cualquiera después empieza como miembro normal. Normalmente se combina con `RIFFBASE_NATIVE_AUTH_ENABLED=0` para ocultar del todo el formulario de login nativo, pero el login nativo puede convivir con el SSO también — gana quien complete el proceso primero.

---

## Documentación

| Recurso | Contenido |
|---|---|
| [docs/DOCKER.md](docs/DOCKER.md) | Docker Compose self-hosted — marca, rebuild, backup, restauración. |
| [docs/desktop-windows.md](docs/desktop-windows.md) | Instalador Windows — ruta de datos, backup, actualizaciones, ejecutar desde el código. |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Operaciones — health checks, backup y restauración de SQLite. |
| [docs/STACK.md](docs/STACK.md) | Resumen del stack de frontend. |
| [docs/PRIVACY.md](docs/PRIVACY.md) | Política de privacidad self-hosted — dónde viven tus datos. |
| [docs/saas/TERMS.md](docs/saas/TERMS.md) / [saas/PRIVACY.md](docs/saas/PRIVACY.md) | Borradores legales del servicio alojado (oferta gestionada, no self-host). |

---

## Licencia

**Source-available** bajo [PolyForm Noncommercial License 1.0.0](LICENSE). Puedes estudiar, self-hostear y modificar para uso no comercial.

## Comunidad

| | |
|---|---|
| Seguridad | [SECURITY.md](SECURITY.md) |
| Contribuir | [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) |
| Código de conducta | [docs/CODE_OF_CONDUCT.md](docs/CODE_OF_CONDUCT.md) |

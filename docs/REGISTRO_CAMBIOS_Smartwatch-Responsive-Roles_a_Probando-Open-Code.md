# Registro de cambios: `Smartwatch-Responsive-Roles` → `Probando-Open-Code`

**Repositorio:** [ivandavidtrobajo-a11y/Meditrust](https://github.com/ivandavidtrobajo-a11y/Meditrust)  
**Rama de origen:** `Smartwatch-Responsive-Roles`  
**Rama de destino revisada:** `Probando-Open-Code`  
**Fecha de revisión:** 1 de diciembre de 2026  
**Tipo de documento:** registro comparativo; no representa una aprobación funcional ni una prueba de despliegue.

## 1. Resultado de la comparación

La comparación realizada entre ambas ramas en GitHub informa:

| Indicador | Resultado |
|---|---:|
| Estado de comparación | `ahead` |
| Commits adicionales en `Probando-Open-Code` | **8** |
| Commits de `Smartwatch-Responsive-Roles` que faltan en destino | **0** |
| Archivos con diferencias | **44** |
| Inserciones reportadas | **2224** |
| Eliminaciones reportadas | **962** |

La rama de destino contiene como ancestro común el commit de origen `18794882426aab0bed453bc313137370b352baa8`. Por tanto, el diff representa los cambios acumulados después de ese punto hasta `Probando-Open-Code`. No se detecta divergencia adicional de la rama de origen que falte en destino.

- [Comparación de ramas en GitHub](https://github.com/ivandavidtrobajo-a11y/Meditrust/compare/Smartwatch-Responsive-Roles...Probando-Open-Code)
- [Commit base de la comparación](https://github.com/ivandavidtrobajo-a11y/Meditrust/commit/18794882426aab0bed453bc313137370b352baa8)

## 2. Resumen funcional de los cambios

### 2.1 Backend y persistencia
- Se amplía `backend/main.py` para incorporar lógica relacionada con la gestión de archivos, procesos de captura y persistencia.
- En el flujo de documentos se observan referencias a cálculo SHA-256 e índices únicos dispersos para identificar contenido repetido en MongoDB.
- Se incorporan/organizan operaciones relacionadas con análisis de capturas y ejecución de tareas en segundo plano.
- El backend mantiene integraciones con MongoDB, GridFS y Neo4j; este registro describe diferencias de código, no confirma el estado de los servicios remotos.

### 2.2 Autenticación y navegación
- Se modifica el enrutamiento principal de `App.jsx`, junto con los componentes de autenticación.
- Se ajustan login, registro, recuperación y restablecimiento de contraseña.
- Se modifica el layout visual de autenticación y la navegación superior/lateral.
- El menú lateral incorpora filtrado de opciones según los roles disponibles en el contexto de autenticación y comportamiento adaptado a pantallas pequeñas.

### 2.3 Panel médico y seguimiento de pacientes
- Se amplía el panel del médico para consultar pacientes y gestionar datos relacionados con el embarazo.
- Se incluyen operaciones para generar códigos de vinculación médico-paciente.
- Se añade visualización del historial de capturas, estados de análisis, lecturas y acceso ampliado a imágenes.

### 2.4 Capturas de la paciente
- Se amplía el flujo de carga de imágenes.
- Se observan validaciones de cantidad, formato y tamaño de archivo.
- Se comprueba que exista una relación médica activa antes de permitir nuevas cargas.
- Se incorpora consulta del historial y visualización de capturas.

### 2.5 Componentes reutilizables
Se añaden componentes para:
- mostrar lecturas de capturas;
- presentar una línea de tiempo de capturas;
- ampliar imágenes mediante un diálogo con controles de zoom;
- mantener encabezados de página consistentes.

### 2.6 Chat y experiencia de uso
- Se ajusta la pantalla de Meditrust, incluyendo el uso del token de autenticación en las peticiones.
- Se contempla la carga de modelos y la persistencia de la preferencia de modelo por usuario/conversación.
- Se modifican elementos de dashboard, perfil, breadcrumbs, configurador y barras de navegación.

### 2.7 Identidad visual
- Se agregan tres recursos gráficos de fondo relacionados con la pantalla de acceso: dos JPG y un SVG.
- Se ajustan colores y componentes de los temas claro y oscuro, especialmente botones, tarjetas, formularios y celdas de tabla.
- El archivo `frontend/src/auth/login/index.jsx` importa `assets/images/login-bg-meditrust.jpg` como fondo del login en la versión revisada.
- El SVG `bg-sign-in-meditrust.svg` también se encuentra añadido al repositorio, pero no aparece importado por ese componente de login en el código inspeccionado.

## 3. Inventario completo de archivos modificados

Las cifras de inserciones y eliminaciones son las reportadas por el comparador de GitHub. En archivos binarios de imagen, GitHub no proporciona un conteo de líneas comparable.

| Archivo | + | − | Descripción del cambio |
|---|---:|---:|---|
| `backend/main.py` | 86 | 7 | Backend: carga de archivos, persistencia y flujo de captura; verificación de SHA-256 e índices dispersos. |
| `frontend/src/App.jsx` | 2 | 29 | Rutas de autenticación, rutas protegidas y estructura de la aplicación. |
| `frontend/src/assets/images/bg-sign-in-meditrust.jpg` | 0 | 0 | Nuevo recurso gráfico de fondo de acceso. |
| `frontend/src/assets/images/bg-sign-in-meditrust.svg` | 155 | 0 | Nuevo fondo SVG sanitario abstracto, con zona central despejada. |
| `frontend/src/assets/images/login-bg-meditrust.jpg` | 0 | 0 | Nuevo recurso gráfico de fondo utilizado por el login. |
| `frontend/src/assets/theme-dark/base/colors.js` | 15 | 2 | Ajustes de paleta del tema oscuro. |
| `frontend/src/assets/theme-dark/base/globals.js` | 2 | 2 | Ajustes globales del tema oscuro. |
| `frontend/src/assets/theme-dark/components/button/contained.js` | 82 | 2 | Rediseño/ajustes de botones contenidos en tema oscuro. |
| `frontend/src/assets/theme-dark/components/button/index.js` | 6 | 0 | Ajustes del componente botón en tema oscuro. |
| `frontend/src/assets/theme-dark/components/card/index.js` | 9 | 6 | Ajustes visuales de tarjetas en tema oscuro. |
| `frontend/src/assets/theme-dark/components/form/autocomplete.js` | 2 | 2 | Ajustes de autocomplete en tema oscuro. |
| `frontend/src/assets/theme-dark/components/form/input.js` | 2 | 2 | Ajustes de campos de entrada en tema oscuro. |
| `frontend/src/assets/theme-dark/components/form/inputOutlined.js` | 1 | 1 | Ajuste de campos outlined en tema oscuro. |
| `frontend/src/assets/theme-dark/components/table/tableCell.js` | 2 | 2 | Ajuste de celdas de tabla en tema oscuro. |
| `frontend/src/assets/theme/components/card/index.js` | 9 | 6 | Ajustes visuales de tarjetas del tema claro. |
| `frontend/src/auth/forgot-password/index.jsx` | 6 | 6 | Ajustes en recuperación de contraseña. |
| `frontend/src/auth/login/index.jsx` | 26 | 52 | Rediseño del formulario de acceso e integración del fondo MediTrust. |
| `frontend/src/auth/register/index.jsx` | 10 | 10 | Ajustes del formulario de registro. |
| `frontend/src/auth/reset-password/index.jsx` | 10 | 10 | Ajustes del formulario de restablecimiento. |
| `frontend/src/components/CaptureReadings/index.jsx` | 54 | 0 | Nuevo componente reutilizable para presentar lecturas de capturas. |
| `frontend/src/components/CaptureTimeline/index.jsx` | 153 | 0 | Nuevo componente de línea de tiempo e historial de capturas. |
| `frontend/src/components/ImageZoomDialog/index.jsx` | 166 | 0 | Nuevo visor de imágenes con zoom. |
| `frontend/src/components/PageHeader/index.jsx` | 92 | 0 | Nuevo encabezado reutilizable de páginas. |
| `frontend/src/context/index.jsx` | 14 | 0 | Extensión del contexto de aplicación/autenticación. |
| `frontend/src/examples/Breadcrumbs/index.jsx` | 23 | 33 | Ajustes de navegación y migas de pan. |
| `frontend/src/examples/Configurator/index.jsx` | 7 | 4 | Ajustes del configurador visual. |
| `frontend/src/examples/LayoutContainers/DashboardLayout/index.jsx` | 1 | 1 | Ajuste menor del contenedor de dashboard. |
| `frontend/src/examples/Navbars/DashboardNavbar/index.jsx` | 59 | 10 | Ajustes de barra superior, marca, perfil y navegación. |
| `frontend/src/examples/Navbars/DashboardNavbar/styles.js` | 8 | 3 | Ajustes de estilos de la barra superior. |
| `frontend/src/examples/Sidenav/SidenavRoot.js` | 3 | 3 | Ajustes del contenedor del menú lateral. |
| `frontend/src/examples/Sidenav/index.jsx` | 91 | 2 | Filtrado de rutas por rol, navegación y comportamiento responsive del menú. |
| `frontend/src/examples/Sidenav/styles/sidenav.js` | 1 | 1 | Ajuste de estilo del menú lateral. |
| `frontend/src/examples/Sidenav/styles/sidenavCollapse.js` | 2 | 2 | Ajuste de estilo de elementos del menú lateral. |
| `frontend/src/layouts/Medistrust/index.jsx` | 73 | 39 | Ajustes del chat, autenticación de peticiones, selección de modelos y carga de documentos. |
| `frontend/src/layouts/authentication/components/BasicLayoutLanding/index.jsx` | 37 | 85 | Rediseño del layout de autenticación/landing. |
| `frontend/src/layouts/authentication/components/CoverLayout/index.jsx` | 0 | 10 | Retirada de código/elementos del layout Cover. |
| `frontend/src/layouts/authentication/sign-in/index.jsx` | 5 | 5 | Ajustes de la vista de inicio de sesión heredada. |
| `frontend/src/layouts/dashboard/index.jsx` | 5 | 0 | Ajustes del layout general de dashboard. |
| `frontend/src/layouts/doctor-dashboard/index.jsx` | 233 | 108 | Ampliación del panel médico: pacientes, vínculo, datos de embarazo e historial/análisis de capturas. |
| `frontend/src/layouts/patient-capture/index.jsx` | 221 | 75 | Flujo de captura de la paciente: validación, carga, historial y visualización de imágenes. |
| `frontend/src/layouts/patient-dashboard/index.jsx` | 5 | 2 | Ajustes del panel de paciente. |
| `frontend/src/layouts/user-management/index.jsx` | 349 | 73 | Ampliación de gestión administrativa de usuarios. |
| `frontend/src/layouts/user-profile/Header/index.jsx` | 36 | 104 | Rediseño del encabezado del perfil. |
| `frontend/src/layouts/user-profile/index.jsx` | 161 | 263 | Rediseño/reestructuración de la página de perfil. |

## 4. Consideraciones y límites de esta revisión

1. Este documento registra el **diff entre las dos ramas**; no afirma que cada funcionalidad esté validada en ejecución.
2. La comparación identifica 8 commits adicionales, pero el resumen de comparación consultado no expone aquí el detalle individual de los mensajes de esos commits. Por ello, el documento organiza los cambios por archivos y áreas funcionales.
3. No se ejecutaron pruebas automatizadas, compilación del frontend, pruebas E2E ni validaciones contra MongoDB/Neo4j reales durante esta revisión.
4. La presencia de un archivo o de una ruta en el diff no demuestra que esté siendo utilizada en producción.
5. No se modificó código fuente, configuración de despliegue, datos, ramas de origen ni rama principal como parte de esta revisión. La única escritura prevista es este documento en `Probando-Open-Code`.

## 5. Referencias

- [Rama de origen: Smartwatch-Responsive-Roles](https://github.com/ivandavidtrobajo-a11y/Meditrust/tree/Smartwatch-Responsive-Roles)
- [Rama de destino: Probando-Open-Code](https://github.com/ivandavidtrobajo-a11y/Meditrust/tree/Probando-Open-Code)
- [Diff completo entre ramas](https://github.com/ivandavidtrobajo-a11y/Meditrust/compare/Smartwatch-Responsive-Roles...Probando-Open-Code)

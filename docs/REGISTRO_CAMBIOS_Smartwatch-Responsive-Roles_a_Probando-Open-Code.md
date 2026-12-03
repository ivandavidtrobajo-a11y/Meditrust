# MediTrust — Registro histórico y ancla de contexto

> **INSTRUCCIÓN OBLIGATORIA PARA CADA SESIÓN:** antes de leer, analizar, editar o escribir cualquier archivo de esta rama, consulta la versión más reciente de este documento en GitHub. Después de cada revisión o modificación, actualiza este mismo archivo en la rama `Probando-Open-Code`. No trabajes basándote únicamente en memoria de conversaciones anteriores. Contrasta el estado con GitHub. Mantén el registro del proyecto general, no solo el de esta rama. No afirmes que una función está probada o desplegada si solo existe código.

## 1. Identificación y estado revisado

- Repositorio: [ivandavidtrobajo-a11y/Meditrust](https://github.com/ivandavidtrobajo-a11y/Meditrust)
- Rama de trabajo: [`Probando-Open-Code`](https://github.com/ivandavidtrobajo-a11y/Meditrust/tree/Probando-Open-Code)
- Nombre real de GitHub: `Probando-Open-Code` (los espacios se representan con guiones).
- HEAD revisado: `43ac95df9bc412baafa8d2cc5c99ee0cb5ace17e`
- Fecha del HEAD: 2026-12-03.
- Revisión realizada: 2026-12-03.
- Historial consultado: **173 commits** (paginación de 100 + 73), desde 2026-06-28 hasta 2026-12-03.
- Árbol consultado: 534 entradas; respuesta no truncada.
- La rama tiene carpetas principales `backend/`, `frontend/`, `docs/` y archivos de despliegue/configuración en raíz.

## 2. Reglas permanentes de trabajo y actualización de contexto

1. Antes de cualquier tarea en esta rama, leer el documento completo desde la versión actual de GitHub.
2. Consultar commits y estado actual de la rama; no asumir que HEAD sigue siendo el mismo.
3. Inspeccionar los archivos concretos que sustentan la tarea y sus cambios. Los mensajes de commit sirven como índice, no sustituyen la lectura del código.
4. Distinguir explícitamente entre: implementado en código, verificado mediante pruebas, comprobado en ejecución y desplegado.
5. Después de cada lectura/revisión o escritura, actualizar este documento con fecha, HEAD, commits nuevos, archivos revisados/modificados, conclusiones, pruebas ejecutadas y pendientes.
6. Registrar cambios relevantes del proyecto general aunque hayan nacido en otra rama, cuando estén integrados o afecten a la rama de trabajo. Identificar su rama/commit de origen.
7. No borrar el historial previo. Añadir nuevas entradas cronológicas y corregir únicamente errores factuales indicando la corrección.
8. No modificar `main`, ramas ajenas ni producción salvo petición expresa.
9. Cuando se trabaje con Claude u otro agente, incluir estas mismas reglas en el prompt y pedirle que actualice este ancla después de cada cambio que realice en el repositorio.

## 3. Contexto funcional y arquitectura conocida

MediTrust es una plataforma sanitaria; la captura mediante smartwatch es una funcionalidad del sistema, no su único propósito.

Arquitectura observada/documentada:
- Frontend: React 18, Vite 5, Material UI 5 y React Router 6.
- Backend: FastAPI y Pydantic.
- Autenticación: JWT y controles de acceso por roles `embarazada`, `medico` y `admin`.
- Persistencia documental/operativa: MongoDB y GridFS.
- Grafo de información médica: Neo4j Aura.
- Procesamiento de hojas de cálculo: `backend/services/parser.py`, `backend/database/datasets_db.py`, `backend/database/neo4j.py` y rutas de `backend/main.py`.
- Módulos de captura/análisis y flujo clínico: revisar siempre el código actual antes de describir su comportamiento.

Criterio de arquitectura:
- MongoDB almacena documentos y registros operativos flexibles.
- Neo4j representa entidades y relaciones médicas/conceptuales.
- No toda operación requiere consultar ambas bases.
- No atribuir al chatbot acceso indiscriminado a datos clínicos ni asumir que usa Neo4j para cada pregunta.

## 4. Resumen acumulado de evolución del proyecto

### 4.1 Base del producto y despliegue (junio-julio de 2026)
- Commit inicial: FastAPI + React para analítica médica y LLM (Hugging Face API/Ollama).
- Configuración Docker/HF Spaces, dependencias multipart/bcrypt, CORS, manejo de preflight y servicio de estáticos del frontend.

### 4.2 Integración del grafo Neo4j (septiembre-octubre de 2026)
- Conexión Neo4j, creación de restricciones/esquema e inserción del grafo médico.
- Estructura de nodos/relaciones para policlínicos, CMF, conceptos y registros.
- Consultas por CMF/concepto, selector de datos médicos y generación de contexto desde resultados de Neo4j para el LLM.
- Ajustes del parser, manejo de errores, dependencias XLS y documentación HL7/FHIR.
- Se añadió endpoint de prueba Neo4j y CI de sintaxis/build.

### 4.3 Chatbot, documentos y modelos IA (octubre-noviembre de 2026)
- Historial de capturas de pacientes y recuperación autenticada de imágenes, con respuestas GridFS en bloques.
- Integración del proveedor Gemini, reintentos ante errores transitorios, compatibilidad del modelo por defecto y selección/persistencia de modelo por usuario/conversación.
- El 2 de diciembre se añadió soporte PDF al chatbot y luego se revirtió en el commit `a706c17088fecdbd643f60cc25bdd6acdff3739b`. **Estado actual de la rama: carga del chatbot limitada a Excel `.xls/.xlsx`**, según el commit posterior que retira PDF; verificar código actual antes de cambiar esta afirmación.

### 4.4 Roles, sesiones y flujo clínico (noviembre de 2026)
- Controles de acceso por roles en backend y frontend.
- Centralización de identidad/autorización, normalización de roles, manejo de identificadores Mongo inválidos y pruebas de autorización.
- CI para tests de permisos; se reportaron 27/27 tests de autorización en una revisión previa, pero no equivalen a E2E.
- Sesiones aisladas por pestaña mediante `sessionStorage`, cliente autenticado compartido e interceptores; manejo de 401/403 y rutas protegidas.
- Vinculación médico-paciente, exigencia de vínculo activo para cargas de pacientes y dashboards diferenciados.
- Flujo de captura autenticado, análisis multimodal, consulta de historial, visor ampliado y panel de revisión médica.

### 4.5 Carga de datos y deduplicación
- Carga Excel con validación de formato, progreso y resultado del servidor.
- Identificación por SHA-256, índices únicos/sparse en MongoDB para documentos/datasets y tratamiento de duplicados.
- Diferenciación en UI entre carga, procesamiento, éxito, duplicado y error/no confirmado.
- Limpieza administrativa limitada de archivos/registros asociados; no asumir que elimina datasets históricos o nodos Neo4j.
- Límites conocidos de revisiones previas: no se confirmó la limpieza real en Render ni pruebas integrales con servicios remotos; concurrencia y unicidad Neo4j deben comprobarse en código/servicios antes de prometer garantías.

### 4.6 Interfaz y accesibilidad responsive (finales de noviembre-diciembre)
- Rediseño de login y navegación, paletas clara/oscura, controles móviles, historial de capturas plegable, zoom de imágenes y gestión de usuarios.
- Ajustes de tabla administrativa, perfil, historial, iconos móviles y tarjetas.
- Imagen de fondo del login y refinamiento de posición del formulario.
- En el commit del 3 de diciembre se incorpora un centro de incidencias escalable, con registro de plugins y acciones de recuperación manual de imágenes. El diff consultado muestra:
  - endpoints y modelos para crear/listar/consultar incidencias y cambiar estado;
  - índices MongoDB para estado/fecha, plugin/tipo/estado, usuario/fecha y actualización;
  - plugin inicial `patient_capture` con tipos `upload_failed` y `analysis_failed`;
  - acciones `manual_upload` (recargar archivos originales y reencolar análisis) y `reprocess_analysis`;
  - badge de incidencias abiertas en navegación admin.
  - Límites configurados en el módulo: hasta 5 archivos por acción y 8 MiB por archivo; formatos de imagen admitidos JPEG, PNG y WEBP. No se ha confirmado ejecución ni pruebas de este módulo en esta revisión.

## 5. Estado funcional y límites conocidos que deben conservarse

- No confundir código presente con comportamiento validado en producción.
- Tests de autorización históricos: 27/27 OK en CI; no implica pruebas E2E.
- No se ha confirmado en el historial de esta revisión un E2E completo contra MongoDB y Neo4j reales.
- El flujo físico con un smartwatch concreto/modelo concreto no queda probado solo por existir endpoints de captura.
- El chatbot debe respetar roles y permisos clínicos.
- Para datos agregados de hojas clínicas, no inventar nombres de pacientes, identificadores individuales, signos vitales ni relaciones no presentes en el archivo.
- Para preguntas de negocio, evitar sumar consolidado y hojas CMF si eso duplica las mismas observaciones.

## 6. Últimos cambios inspeccionados en detalle

### Commit `43ac95df9bc412baafa8d2cc5c99ee0cb5ace17e` — 2026-12-03
Mensaje: “Añade centro de incidencias escalable con recuperacion manual de imagenes”.
Archivos nuevos/modificados relevantes:
- `backend/main.py`
- `backend/services/incident_plugins.py`
- `backend/services/incidents.py`
- `frontend/src/examples/Sidenav/index.jsx`
- `frontend/src/examples/Sidenav/SidenavCollapse.jsx`
El diff muestra un módulo genérico de incidencias con registro de plugins y recuperación manual de capturas.

### Commit `a706c17088fecdbd643f60cc25bdd6acdff3739b` — 2026-12-02
Mensaje: “Revierte soporte PDF y acelera importacion de Excel a Neo4j”.
Revierte soporte PDF del chatbot y optimiza importación Excel/Neo4j. El formato PDF no debe presentarse como admitido en el estado actual sin una nueva verificación.

### Commit `f7bed7ab91429bccf110b96f9ced7ff23e8ba09c` — 2026-12-02
Mensaje: “Ajusta login, tabla admin, historial y soporte PDF en chatbot”.
Incluyó soporte PDF, posteriormente revertido por el commit siguiente, además de ajustes de interfaz.

### Commit `270eaf26a42d38322863818cb712996f6e149059` — 2026-12-02
Añadió este documento de comparación entre `Smartwatch-Responsive-Roles` y `Probando-Open-Code`. El registro original comparaba 8 commits adicionales, 44 archivos, 2224 inserciones y 962 eliminaciones respecto a la base de la rama Smartwatch; esa comparación era una instantánea del 1 de diciembre y no representa el historial completo actual.

## 7. Historial completo de commits de Probando-Open-Code consultado el 2026-12-03

Se consultaron 173 commits en dos páginas. Los mensajes son metadatos de Git; no implican que cada cambio haya sido probado.

- `43ac95df9bc412baafa8d2cc5c99ee0cb5ace17e` — 2026-12-03 — Añade centro de incidencias escalable con recuperacion manual de imagenes
- `a706c17088fecdbd643f60cc25bdd6acdff3739b` — 2026-12-02 — Revierte soporte PDF y acelera importacion de Excel a Neo4j
- `f7bed7ab91429bccf110b96f9ced7ff23e8ba09c` — 2026-12-02 — Ajusta login, tabla admin, historial y soporte PDF en chatbot
- `270eaf26a42d38322863818cb712996f6e149059` — 2026-12-02 — docs: registrar cambios entre ramas Smartwatch y Probando Open Code
- `7fae95f3b50b6cfb3e4bc37e33d794e534f1e6c2` — 2026-12-01 — Ajusta posicion vertical del panel de login sobre la imagen
- `de0ab1e2b72aa7854d35c303c74d2913be6b27b4` — 2026-12-01 — Conecta contorno de tarjetas al acento lateral, usa imagen de login y muestra vinculos de usuarios
- `f7324364426babbe8b74cd259720e3b064e9c9af` — 2026-11-30 — Mejora zoom de capturas, historial plegable, gestion de usuarios, iconos moviles y contorno de tarjetas
- `c08ded45bc8983c4e58148cae2a8cef4318e212a` — 2026-11-29 — Improve login, capture tools, dark buttons and mobile headers
- `275e6171fd852557614a94762c8a0445d4d74b6f` — 2026-11-29 — Handle captures without extracted readings
- `9ddc65da15a3b71da608228ea1dbff826e1421c7` — 2026-11-29 — Fix dark mode palette and redesign capture history
- `e3b9fe0be15902d19f4313852e8b9f7d610ed74d` — 2026-11-29 — Improve mobile navigation and reorganize user profile
- `440733e688e2497cda954db278eafbbfa1c37d39` — 2026-11-28 — Redesign login and remove redundant auth navigation
- `18794882426aab0bed453bc313137370b352baa8` — 2026-11-27 — Show confirmed Excel ingestion and duplicate upload states
- `948ce88355f18f728754cf63b8b15892fe88ca6e` — 2026-11-27 — Add safe upload cleanup and SHA-256 uniqueness indexes
- `6bdab54a7bef64dccaed3d126dd3890bd2823d6a` — 2026-11-27 — Prevent duplicate Excel uploads and require successful ingestion
- `1c8ecac29f340340add97b777f78b6dc26ea8d78` — 2026-11-27 — Prevent duplicate Excel uploads and require successful ingestion
- `8a8139fdbcd6ceb8c909bb4e9fc9e9116353d728` — 2026-11-27 — Prevent duplicate Excel uploads and require successful ingestion
- `30cc8fa67697fa3ab6fc67c3ce49a31bc2d8e6c4` — 2026-11-27 — Prevent duplicate Excel uploads and require successful ingestion
- `6c17161ccdd69d256aa8c7b376465a4b9b5f650b` — 2026-11-27 — Fix Medistrust auth token source
- `531d728a2956dad7ba360dafd53297bfeab7aaea` — 2026-11-27 — Test unauthenticated and unassigned clinical API access
- `b42b24db2a0a5c7a85326834036f5fd2013ff438` — 2026-11-27 — Add CI workflow for backend authorization tests
- `90457f0bcd6778c397376d1df4e923076aa48e1e` — 2026-11-27 — Add API-level role permission tests for clinical routes
- `5629a54a2821e84c9dae220fbb893ae7e851d9b9` — 2026-11-27 — Do not treat inactive legacy assignments as active
- `0f98e21e9fae2b3b53e78d7526848e1f6fd72aea` — 2026-11-27 — Expand authorization and identity validation tests
- `976c7c0452a2e2e9678a1dec8d181a6ea3954eab` — 2026-11-27 — Return no user for malformed MongoDB identifiers
- `a724ee157edb099b957e5425641bd3f0d0d1d297` — 2026-11-27 — Harden authenticated identity and role validation
- `d825428500d97a7bdf05de4e269677e6d83c73e3` — 2026-11-27 — Remove unused import from authorization tests
- `cbcf6e414d53a94028291db4233d2c068d466452` — 2026-11-27 — Add unit tests for role and patient access authorization
- `8b6098ec211cb62352054d56408dc7591e607dc9` — 2026-11-27 — Fix auth session effect redirecting on route changes
- `559c495536fb3b1ba910f6f4103733112a1fe6c4` — 2026-11-27 — Route sidebar items through React Router links
- `5c677ec3ebb1c94fd181e39663f4a5897e0a0b85` — 2026-11-27 — Fix sidebar navigation element structure
- `c9cd0846e3a5e1dac9f8bd2c8d0117d7a757e55c` — 2026-11-27 — fix(auth): normalize frontend role values consistently
- `10c3aab32c4f9b43042fc750642cac707026d960` — 2026-11-27 — fix(auth): canonicalize role fields in all user payloads
- `29763a8eb36798e61e020927cc0d2e31b4b630db` — 2026-11-27 — fix(auth): normalize role values in auth responses
- `36e06c992f00f47ebdc4e545f72ac93857cf3557` — 2026-11-27 — refactor(auth): unify clinical workflow role checks
- `fd2de42267edc4944bf2c6ff4177a4513772a477` — 2026-11-27 — refactor(auth): use shared backend authentication dependency
- `06b205caf68a5d2a27b8a23e9cac04d367446de4` — 2026-11-27 — refactor(auth): centralize backend identity and role normalization
- `6e77150facb41ae77c2f6b71284a569c3e6be3d1` — 2026-11-27 — style(auth): simplify authenticated capture requests
- `e93d719e3bdc7e4d5b35de4762652478df91aab6` — 2026-11-27 — fix(auth): restore authenticated patient image fetch
- `c6279f24d123b13b45e3432e5da08cfe6d921f26` — 2026-11-27 — fix(auth): use tab-scoped credentials in user management
- `34285056a204a664818bacbb3dede95bcac293c6` — 2026-11-27 — fix(auth): use tab-scoped credentials for capture analysis
- `250dfd878ee5aa9fe4b864a792b733a36492094d` — 2026-11-27 — fix(auth): authenticate patient capture requests per tab
- `070af8c12484f5c6fdbb7f9373ae56517d787395` — 2026-11-27 — fix(auth): use tab-scoped credentials in patient dashboard
- `46e614b2d8f9608c5a4942dc0fbd9a0a351176b7` — 2026-11-27 — fix(auth): use tab-scoped credentials in doctor dashboard
- `15673c79742c35533bc4243ad394e2e0c84508f6` — 2026-11-27 — refactor(auth): share tab-scoped token accessor
- `ec1d28ed9cdf9b7e950fca99c41989bcf1b16b9f` — 2026-11-27 — fix(auth): add shared authenticated fetch client
- `cb4da29a244dadeb37cfe9e47fe72524990691c5` — 2026-11-26 — fix(auth): remove cross-tab shared session listener
- `7354a37dc96bc8ac255d648b45b9bc0605de5f7c` — 2026-11-26 — fix(auth): isolate sessions per browser tab
- `625f5b575a0b17fbba5204e3e0f5cbfbca415e0c` — 2026-11-26 — fix(auth): isolate sessions per browser tab
- `01a14c83136a009e3bd4ace59e625cecdf19f6c1` — 2026-11-26 — fix(auth): isolate sessions per browser tab
- `6bba34bddb7dd689156b3396bed277a939711f64` — 2026-11-26 — fix(auth): require login on every fresh app load
- `4e82f3d6b5624d08605932a810575a6b831bc4c5` — 2026-11-26 — fix(auth): preserve public routes without an active session
- `d6d6be0c724c5c5af747b7ab0f6628151d3b8ef3` — 2026-11-26 — fix(auth): remount protected views when account changes
- `81f255d2aa9cd962e976975cba0cee152aaf21c9` — 2026-11-26 — fix(auth): initialize HTTP interceptors before session restore
- `687f0cba8fb19be73563d59d42b11bbe50b62086` — 2026-11-26 — fix(http): return interceptor ids for cleanup
- `be6cce51b78553404c0ce059298d2f8e68635aef` — 2026-11-26 — fix(auth): distinguish unauthorized from forbidden responses
- `ecca61e66b02b302918dcf2787d75d71f943fca8` — 2026-11-26 — fix(auth): synchronize identity across browser tabs
- `61805f1659f7f3fee41491fed4ad5e12054ea7fc` — 2026-11-26 — style(backend): format authorization imports
- `50f13318041d63dd366d528efd849a0e2b63d148` — 2026-11-26 — fix(ui): allow refreshing patient doctor-link status
- `64d55862363e0182a1907ba8bfc7cf1ca174e8a5` — 2026-11-26 — feat(ui): disable patient capture uploads without active doctor link
- `5420d335ad21d1a3bc260635847a63988d8aafbd` — 2026-11-26 — feat(captures): enforce active doctor assignment before upload
- `4406c5be83c198c8600c782f2436b0cd2b93047e` — 2026-11-26 — feat(auth): require active doctor link for patient uploads
- `391c096c506db1629117c88d176235805868668c` — 2026-11-21 — fix(mobile): refresh only review history after saving
- `48c003dd14efc04282ac915e0164ccbaa639c9e7` — 2026-11-21 — fix(review): separate save confirmation from history refresh
- `fe02156ec9b7fad938989203dbdd54bab4d8a962` — 2026-11-21 — fix(mobile): prevent doctor navbar title overlap
- `fa05c83b541f678d441ee70f1965139d4131850d` — 2026-11-17 — fix(documents): serialize MongoDB document identifiers
- `b9dc8e825150dc9f2991476ef9ffd6b29c375d21` — 2026-11-17 — fix(chatbot): finalize Excel uploads reliably
- `51da0b8da188da0791a73df04195d99c5acbc4a4` — 2026-11-15 — fix(chatbot): preserve measured upload percentage on server errors
- `fe073cceaa87825a62ffca0be9872743a4c96ebd` — 2026-11-15 — feat(chatbot): show Excel upload progress and server result
- `fbb7d3c180a335a957b9efc034c77a616734a21f` — 2026-11-15 — fix(ui): improve text button contrast
- `529ab51930e2b840c0740452f1c24e2b0d820026` — 2026-11-15 — fix(ui): improve outlined button contrast
- `dfde41d17bd3663934909184144d2c31783a64f6` — 2026-11-15 — feat(smartwatch): add expanded original capture viewer
- `77549ee942fee44ff1e68c0f4b5608021c350f01` — 2026-11-15 — feat(smartwatch): structure doctor capture history and review UI
- `188bcf220530e85bf170ae0d2875dc13a5e1b096` — 2026-11-15 — fix(api): register clinical routes before SPA fallback
- `84b874c46166d5903f611be6e77fa240a54f7b61` — 2026-11-15 — fix(smartwatch): poll pending capture analyses and sync status
- `599e9ac4c3fd5406c9994baef0560f2681d3e065` — 2026-11-15 — fix(doctor): synchronize capture status from analysis polling
- `28df527310cea40db6852de55ca8b3a9ea63f979` — 2026-11-15 — fix(patient): refresh pregnancy data when dashboard regains focus
- `c4a3031250b19c0ada713efee6fe4df44b6d07de` — 2026-11-14 — fix(smartwatch): use active Gemini default in model catalog
- `087ad1fabc97524c187e1e084da2a0ff4bad1739` — 2026-11-14 — docs(config): set Gemini as default capture provider
- `b4514b9fec51485cfec96e22d4a85dfd0cb73f15` — 2026-11-14 — feat(smartwatch): make default capture provider configurable
- `bbe2336cf30297a146d191b46ee32cd111b69fbd` — 2026-11-14 — fix(patient): remove duplicate capture entry from pregnancy dashboard
- `921a0d73671fb40919491bcc92b22258c15eaa78` — 2026-11-14 — fix(auth): normalize email addresses consistently
- `c8bc26adc7ab15812d4fa2c7657df73f84173b17` — 2026-11-13 — feat(smartwatch): complete automatic multimodal capture analysis workflow
- `535fce4f0b02d797f88c02b665e76dd88630c837` — 2026-11-13 — fix(smartwatch): preserve loaded capture previews
- `981adccaf4f978824f915281e81b474fad3a7cbd` — 2026-11-13 — feat(smartwatch): integrate authenticated patient capture flow
- `7ba482c0c62fa2e63e2ab8708c4dc9395900fa92` — 2026-11-13 — feat(admin): complete user account management
- `7d16ceaa77de63dfe6e4cb71c3d639d7bf7791b8` — 2026-11-12 — feat(auth): add admin doctor provisioning and restore clinician tools
- `c96ad728ec82c6bf773aeb9f161f264c2ed649ae` — 2026-11-12 — fix(auth): prevent footer overlap and surface login errors
- `8b9e533c8e3900ea74bbf94c59045598e87d2071` — 2026-11-12 — fix(backend): enforce unique active doctor patient assignments
- `b68e0ead8be194e72882472bfedfe4a41771fac3` — 2026-11-12 — feat(frontend): expose assigned patient capture history to doctors
- `d280165faf0d64c9ee444280fe1534ad297f57bb` — 2026-11-12 — fix(backend): handle MongoDB UTC timestamps in link rate limit
- `74a2520da3db178070a3d4f0eebde5365cb28ad3` — 2026-11-12 — feat(frontend): add doctor and patient clinical dashboards
- `8016ca090b6528ae3b9f275f60d84ec6229312fc` — 2026-11-12 — feat(backend): add doctor patient linking and pregnancy workflow
- `a2b648bd7d6c66500e241e292ef6b397cc1cc589` — 2026-11-10 — fix(frontend): hide empty navigation groups by role
- `ea8cabfc157069495a0e711999010965b2cefce6` — 2026-11-10 — fix(capture): clarify account-bound patient history
- `69446af9c924c15be4b8394a07d22b985faa1780` — 2026-11-10 — fix(auth): remove duplicate profile route
- `846569a2df06b74ecc739bfdcc66dbfe496479b1` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `a64b801a26f9da213b723da4acdc9968bb1473cf` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `989c05f9de48ddbce647958caac893184548efb5` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `3434b795ab00f0fdae7409735aeaa528754d0108` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `d36692384400ceb0482789544b52c7ad40a6698a` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `4c3e8b9fb1484d146b663a1abed43ffe081b5b30` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `04f487d278bb43f771c890f4ded73d862c332ee4` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `30beb2dcf3ba5faf7ac70f4313cc712c6b75bf33` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `c9b1507acc8187024edd91bae4f1ac37090b79e6` — 2026-11-10 — feat(auth): phase 5 role-based access controls
- `540011879ae59ef737c9abadd77e99288971d35e` — 2026-11-10 — feat(auth): add reusable authorization guards
- `49f2aff6a17e3f6f37e7a5dbdab2b89d1cf08dc8` — 2026-11-10 — fix(frontend): preserve theme notices and responsive rendering
- `08d13aa192e8baea0f8634baa8fb03abba30a5e3` — 2026-11-10 — fix(frontend): refine responsive navigation controls
- `21d33bdb21904e72f86cf4a8d054bf2d5c7a2150` — 2026-11-10 — feat(frontend): implement responsive application shell
- `8ca5053d611da9223bc7ddb0e8b028ddf03a64d2` — 2026-11-03 — Add Gemini transient error retries and update fallback model
- `6668f2cd3f52c854897962231c5e6e2a781b986b` — 2026-11-03 — Skip medical lookup for simple chat greetings
- `9393114ec6f4bd07c249f011dfdfb3ed8b79b549` — 2026-11-01 — docs(ai): describe LLM providers in backend README
- `cb266bb527b8850e6873fdcca3ad9dec16adb7f2` — 2026-11-01 — docs(ai): document Gemini API configuration and privacy
- `8db4719f264625f12c2a5badc88a96e530aa8c13` — 2026-11-01 — fix(chat): enforce unique per-user conversation preferences
- `73d36746991c0601be85c99caece1f8efb1a9dc8` — 2026-11-01 — fix(ai): preserve configured default model compatibility
- `1b6b422e95d7ccb7c8ef04879827b8f9f9a839f1` — 2026-11-01 — feat(chat): add per-conversation model selection and Gemini option
- `59fd687fb2a8b32e2dd99cf39ce6ed56cfe10aa4` — 2026-11-01 — feat(chat): persist model per user and conversation
- `60640c605d5507f40087f5e22bcb5596b2ac0a15` — 2026-11-01 — feat(ai): add Gemini API provider
- `2b5a166ee30e6eba0bf74c0a433e0bc5c7733c38` — 2026-10-29 — Expose Hugging Face chat API error details
- `d35fb38665b5144562448a05e3d33af5a486f66a` — 2026-10-29 — Refresh patient capture history after upload
- `c7162296fc0f5ee8b86184e529c4f9d92853e4b3` — 2026-10-29 — Stream GridFS image responses in bounded chunks
- `67892b28cbed01b49fe79fb4f7b9782983baec58` — 2026-10-29 — Add patient capture history and authenticated image viewer
- `ecc28c86f82e91c425466df10eb378dd3d50b41e` — 2026-10-29 — Add authenticated patient capture image retrieval
- `aca1e8f20d81e1260adc41f6fcdea9467aa04116` — 2026-10-27 — Add CI checks for backend syntax and frontend production build
- `85369b7617642cf475d23ca0d222d70453907e8c` — 2026-10-27 — Add patient capture and HL7/FHIR docs on Neo4j integration base
- `514664bde3789e5a3777195d8ca9b8e2e3c921ba` — 2026-10-16 — Update neo4j_queries.py
- `19a6f07c6342aa32759d7fccb80c4220b88ef676` — 2026-10-16 — Fix CORS origin URL in main.py
- `f43db726cefbab65cfbde66b738b11dde2648c9f` — 2026-10-01 — Update neo4j.py
- `67375108ea3fa07658b37830d0af8c173f037dc5` — 2026-09-28 — Implement context generation from Neo4j results /  / Added a function to generate a compact context from Neo4j results for LLM processing.
- `78ea7508d07519a158501fe310f68c2b137ce06c` — 2026-09-27 — Refactor CMF search to include concept filtering
- `14ae9d78901a39e1bd5ad17c213e837aec7e736c` — 2026-09-27 — Implement search_by_cmf_and_concept function /  / Adds a new function to search records by CMF and concept, allowing for partial matches and case insensitivity.
- `97e55492a3fc5e280cd993956e06e26bba4fd145` — 2026-09-25 — Update neo4j.py
- `3db622adfc2c347dd87e67a8c5c54fa738b23bb7` — 2026-09-25 — Update neo4j.py
- `3114610e035ca495aef0c52e642b564d3a7e0fde` — 2026-09-25 — Update neo4j.py
- `a87a0305ec2f9115605c7063c748d623078cf456` — 2026-09-25 — Update parser.py
- `9d38a8fed7ebfc89404f54b8a064b820078b4e61` — 2026-09-25 — Add xlrd dependency with version constraint
- `d22a71b20f8b13033cc1c038dc1e9e2ca289a8b8` — 2026-09-25 — Fix indentation for error handling in parser.py
- `ba4c7e3b1134291bad2f7adb2e9e3b4361af3324` — 2026-09-25 — Improve error logging in parser.py /  / Enhanced error handling in the parser by adding detailed error messages and stack trace.
- `f1811268518081ed65868aeb874797d9ed2e74aa` — 2026-09-18 — Add ignorar.py to backend/database
- `b4767322967a8bc70f9b1045c06758ef25bbda20` — 2026-09-17 — Add neo4j_selector.py for medical data selection /  / This file contains functions to extract CMF and medical concepts from user questions, and to select relevant medical data from Neo4j based on these extractions.
- `430e04e39d693be132877ddf7564f047a305da93` — 2026-09-17 — Implement /neo4j-test endpoint /  / Add a new endpoint for testing Neo4j queries.
- `2c9bdc063c4f4537690d3c3a933a8d7169307075` — 2026-09-17 — Add neo4j_selector.py for medical data extraction
- `1fbd61c478038041428ac4a989da7c0e68875e9c` — 2026-09-17 — Create neo4j_queries.py
- `de8ed062f9abbd04b644eff307ea34ca98826dc4` — 2026-09-17 — Add logic to create registros in Neo4j
- `3e58d60dcc9714b72fffb984b590d12fea0efe2d` — 2026-09-17 — Fix indentation issue in neo4j.py
- `8895eefd4aa6af87af7946a90124fcd1a540544d` — 2026-09-17 — Refactor query execution for filename handling
- `2d0f8fd3769f46a1f174e4a6e077f430b807e9ad` — 2026-09-17 — Fix indentation for return statement
- `6b27eeea33f55cd2fb18382531ccd411ef9d40ff` — 2026-09-17 — Update neo4j.py
- `a1cb233dc5a88b51a45d43e12860c2784a941844` — 2026-09-17 — Refactor CMF and concepto processing in neo4j.py
- `90da543bb9c8a5284edb4422caf20e73d4dd7435` — 2026-09-17 — Refactor insert_medical_graph method for clarity
- `487e39b048fc4dda82b872bcce1f1386cbe051fc` — 2026-09-17 — Fix indentation for return statement
- `92ca03595484e71f32aa7fd492562173263b47fd` — 2026-09-17 — Fix indentation issue in neo4j.py
- `9b25b61fc053bb1fd7b37882450a194f8f5807a8` — 2026-09-17 — Update neo4j.py
- `e25c2a6f0cf8cf6e1122eb32e48bca63e9a4340e` — 2026-09-17 — Fix indentation for queries_executed variable
- `a6d12af55fdde452d26154f1721c49e4abc5cb23` — 2026-09-15 — Integrate Neo4j for medical graph insertion /  / Added Neo4j connection to insert medical graph data.
- `90aba8d8c88f332592b4cb8077eda78d5f3d86ed` — 2026-09-15 — Add method to insert medical graph into Neo4j /  / This method inserts a medical graph into the Neo4j database, creating nodes for policlinicos, CMFs, conceptos, and registros, and establishing their relationships. It also optionally handles the insertion of a document related to the policlinico.
- `f7239cf8fbbf3d06f19038d23dafee6e55592052` — 2026-09-15 — Add Neo4j schema constraints creation function
- `4e2720c6a9e53f27a039ff026caca21c537f1a56` — 2026-09-15 — Update requirements.txt
- `6591bd25e81a2270d8bfdb133609d820ffec8313` — 2026-09-15 — Add execute_query method to Neo4jConnection /  / Added a method to execute queries with parameters in the Neo4jConnection class.
- `a9571f5b11017c0754e2780ba967ef2c4a583b3a` — 2026-09-15 — Update main.py
- `ce6dbab3f261a095e008075e68dd2859915c0858` — 2026-09-15 — Implement Neo4jConnection class for database access /  / Add Neo4jConnection class to manage database connections.
- `0bded569998c317b0f304932daaeb9a0bff8cfaa` — 2026-09-15 — Add initial Neo4j database connection setup
- `548ac86465150f173daa485d9a5f76a19684b553` — 2026-07-04 — Refactor frontend static files serving logic /  / Moved frontend static files serving logic to a conditional block for production.
- `d73de76519310170e00345d7029de79e68787cf7` — 2026-07-02 — Refactor CORS handling and static file serving /  / Removed OPTIONS handler and adjusted CORS middleware settings. Added logic to serve frontend static files if the build exists.
- `105578949be79bf9320b8eed31f0a6560b0b9cce` — 2026-07-02 — Disable automatic options in CORS settings
- `3879841062ec8110a4efe0f9fedf5e4151246d97` — 2026-07-02 — Implement CORS OPTIONS handler in main.py /  / Added an OPTIONS handler for CORS support with appropriate headers.
- `5b29b10a3de09de4592cbb14cb594a1dad757698` — 2026-07-02 — Implement OPTIONS handler in main.py /  / Add OPTIONS handler to respond with 200 status code
- `59eb7333ab71189be44f853c33d2041e78312379` — 2026-07-02 — To put the CORSmiddlewere as the first
- `b3d373742053abd0fff972726735605a5e3be77d` — 2026-06-30 — Add allowed origin for production frontend
- `a0ea6453018e82b9b0aaad4aefc5ca33fc52955e` — 2026-06-29 — Add python-multipart dependency
- `854a74c87e4cf4249c1958d74d6b5083d6ba0448` — 2026-06-29 — "Fix bcrypt version
- `3c47bae3664d96466f3dcbe8153441aba4dd75d5` — 2026-06-28 — Add Dockerfile for HF Spaces deployment + conditional static serving
- `3cdeb2dff928a66d9f88e41daac42ce605954131` — 2026-06-28 — Initial commit: FastAPI + React medical analytics with LLM (HF API / Ollama)

## 8. Nueva tarea académica: registro de experiencia de usuario

**Solicitud del profesor:** crear un Excel que almacene pruebas de usuario y sus comentarios para mantener un registro organizado y escalable.

**Usuarios indicados:** Carlos, Alejandra y Peter.

**Condición explícita del encargo:** la primera versión será artificial/simulada porque no se llevó un registro real de pruebas. Cualquier dato creado para completar el Excel debe identificarse claramente como **SIMULADO / RECONSTRUIDO**, nunca como evidencia real, ni atribuirse a pruebas reales que no ocurrieron.

**Distribución solicitada:** asignar de forma variada los aspectos revisados a los tres usuarios, con mayor cantidad de registros para Carlos. La distribución es una simulación de organización, no evidencia de que esas personas hayan realizado realmente las pruebas.

**Funcionalidades de MediTrust que pueden usarse como escenarios de evaluación, siempre indicando que se derivan del historial de código:**
- Inicio de sesión, cierre/aislamiento de sesión y navegación por rol.
- Paneles de paciente, médico y administrador.
- Vinculación médico-paciente y restricciones de carga.
- Carga Excel en chatbot, progreso, duplicados y resultado de importación.
- Consulta del chatbot sobre información agregada indexada y límites de respuesta.
- Historial de capturas, visor/zoom y panel de revisión.
- Gestión de usuarios y tabla administrativa responsive.
- Centro de incidencias, estados y recuperación manual de imágenes.
- Apariencia clara/oscura, navegación móvil y formularios.
No afirmar que los escenarios se ejecutaron realmente ni inventar resultados de pruebas automatizadas.

## 9. Registro de esta revisión

- Fecha: 2026-12-03.
- HEAD inspeccionado: `43ac95df9bc412baafa8d2cc5c99ee0cb5ace17e`.
- Alcance: lectura de 173 commits, árbol recursivo (534 entradas), documento histórico existente y diffs de los commits recientes `43ac95d`, `a706c17`, `f7bed7a` y `270eaf2`.
- No se modificó código fuente ni se ejecutaron pruebas de software.
- Actualización de este documento: incorporar contexto general, historial de commits y reglas permanentes para futuras sesiones.
- Próximo paso: diseñar prompt de Claude para generar el libro Excel simulado, sin falsificar evidencia real y con carga a Google Drive > `claude docs`.

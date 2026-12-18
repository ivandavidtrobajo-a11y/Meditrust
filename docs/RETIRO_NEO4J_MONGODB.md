# Retiro de Neo4j: Meditrust solo con MongoDB

**Rama:** `Meditrust-post-Cienes` (Git no admite espacios en el nombre)  
**Respaldo:** la rama `Probando-Open-Code` conserva la integración Neo4j original.

## Qué cambió

- **Chat:** las respuestas numéricas salen de `services/analytics.py` y del
  dataset estructurado guardado en MongoDB. Se eliminó la consulta a Neo4j y la
  función que construía el contexto del LLM desde el grafo.
- **Carga del Excel:** `services/parser.py` valida el libro y guarda el dataset
  v2 en MongoDB; ya no escribe el grafo. La respuesta de `/upload/` mantiene
  `mongo_saved: true` y dejó de devolver `neo4j_saved`.
- **Flujo clínico:** `services/clinical_workflow.py` conserva las asignaciones
  médico–paciente y el embarazo en MongoDB; se quitaron las sincronizaciones
  `SUPERVISES` y `HAS_PREGNANCY` hacia Neo4j.
- **Arranque:** `main.py` ya no crea restricciones del esquema Neo4j.
- **Endpoints:** se retiró `GET /neo4j-test`. `GET /version` reemplazó los
  campos `neo4j_*` por `storage_backend: "mongodb"`.
- **Dependencias y archivos:** se quitó `neo4j` de `requirements.txt` y se
  eliminaron `database/neo4j.py`, `database/neo4j_queries.py`,
  `database/neo4j_schema.py`, `services/neo4j_selector.py` y el obsoleto
  `database/ignorar.py`.
- **Textos:** se actualizaron `SETUP_LOCAL.txt`, `install-dependencies.ps1`,
  `backend/GEMINI_SETUP.md`, `docs/HL7_FHIR_Meditrust.md` y dos mensajes del
  frontend que mencionaban Neo4j.

## Cómo se verificó

- `python -m compileall backend` sin errores.
- `python -m unittest discover -s tests -v`: 27 pruebas OK, incluidas las de
  autorización y permisos de rutas clínicas.
- Prueba de humo del parser v2 sin Neo4j con un libro de dos hojas `CMF 6` y
  `CMF 9` más `CONSOLIDADO`: total, consultorio, terreno, ranking y concepto se
  calcularon desde las hojas GBT.
- Prueba E2E con `mongomock` y `TestClient`: login, `/version`, subida del
  Excel, `/dashboard` y dos preguntas de `/ask/` (total general y GBT 9)
  respondidas por analítica, sin paquete `neo4j` instalado.
- `GET /neo4j-test` devuelve 404.

## Comportamiento esperado del contrato

- `/version` → `{"service": "meditrust-api", "commit": "...", "dataset_loaded": true, "dataset_schema": 2, "storage_backend": "mongodb"}`.
- `/dashboard` mantiene la misma forma: `Total general`, `Consulta`, `Terreno`,
  `CMF` y los conceptos del dashboard, cada uno como lista de `{mes, anio, valor}`.
- `/ask/` sigue respondiendo de forma determinista los totales, distribuciones,
  GBT, CMF, rankings y conceptos; el LLM solo redacta cuando la analítica no
  cubre la pregunta.

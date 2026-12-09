import os
from neo4j import GraphDatabase


class Neo4jConnection:
    def __init__(self):
        self.uri = os.getenv("NEO4J_URI")
        self.username = os.getenv("NEO4J_USERNAME")
        self.password = os.getenv("NEO4J_PASSWORD")
        self.database = os.getenv("NEO4J_DATABASE", "neo4j")

        if not self.uri:
            raise ValueError("NEO4J_URI no está configurado")

        if not self.username:
            raise ValueError("NEO4J_USERNAME no está configurado")

        if not self.password:
            raise ValueError("NEO4J_PASSWORD no está configurado")

        self.driver = GraphDatabase.driver(
            self.uri,
            auth=(self.username, self.password),
            connection_timeout=15,
            max_transaction_retry_time=30,
        )

    def verify_connection(self):
        self.driver.verify_connectivity()
        return True

    def execute_query(self, query, parameters=None):
        result = self.driver.execute_query(
            query,
            parameters or {},
            database_=self.database
        )

        return result
    def insert_medical_graph(
        self,
        policlinico,
        cmfs,
        conceptos,
        filename=None,
        sha256=None
    ):
        """
        Inserta el dataset médico en Neo4j de forma idempotente.

        Estructura:

        Policlínico
            |
            └── CMF
                  |
                  └── Registro
                        |
                        └── Concepto
        """

        # ---------------------------------------------------------
        # 1. Policlínico
        # ---------------------------------------------------------

        self.execute_query(
            """
            MERGE (p:Policlinico {nombre: $policlinico})
            """,
            {
                "policlinico": policlinico
            }
        )

        # ---------------------------------------------------------
        # 2. Documento
        # ---------------------------------------------------------

        if filename:
            self.execute_query(
                """
                MERGE (d:Documento {nombre: $filename})
                SET d.policlinico = $policlinico,
                    d.sha256 = $sha256
                """,
                {
                    "filename": filename,
                    "policlinico": policlinico,
                    "sha256": sha256
                }
            )

            self.execute_query(
                """
                MATCH (d:Documento {nombre: $filename})
                MATCH (p:Policlinico {nombre: $policlinico})
                MERGE (d)-[:PERTENECE_A]->(p)
                """,
                {
                    "filename": filename,
                    "policlinico": policlinico
                }
            )

        # ---------------------------------------------------------
        # 3. CMF (una sola consulta por lote)
        # ---------------------------------------------------------

        cmf_names = []

        for cmf in cmfs:
            # Nuestro parser actual produce strings:
            # "CMF 1", "CMF 2", etc.
            if isinstance(cmf, dict):
                cmf_nombre = cmf.get("nombre")
            else:
                cmf_nombre = str(cmf).strip()

            if cmf_nombre and cmf_nombre not in cmf_names:
                cmf_names.append(cmf_nombre)

        if cmf_names:
            self.execute_query(
                """
                UNWIND $cmfs AS cmf_nombre

                MERGE (c:CMF {
                    nombre: cmf_nombre,
                    policlinico: $policlinico
                })

                WITH c

                MATCH (p:Policlinico {
                    nombre: $policlinico
                })

                MERGE (c)-[:PERTENECE_A]->(p)
                """,
                {
                    "cmfs": cmf_names,
                    "policlinico": policlinico
                }
            )

        # ---------------------------------------------------------
        # 4. Conceptos y registros (lotes con UNWIND)
        # ---------------------------------------------------------

        conceptos_unicos = {}
        registros_unicos = {}

        for concepto in conceptos:
            nombre = concepto.get("nombre")

            if not nombre:
                continue

            conceptos_unicos[nombre] = {
                "nombre": nombre,
                "total_general": concepto.get("total_general"),
                "tipo": concepto.get("tipo", "Concepto"),
            }

            for cmf_nombre, valor in (concepto.get("registros") or {}).items():
                if valor is None:
                    continue

                try:
                    valor_float = float(valor)
                except (TypeError, ValueError):
                    continue

                registros_unicos[(cmf_nombre, nombre, valor_float)] = {
                    "cmf": cmf_nombre,
                    "concepto": nombre,
                    "valor": valor_float,
                }

        concept_rows = list(conceptos_unicos.values())

        if concept_rows:
            if filename:
                self.execute_query(
                    """
                    UNWIND $conceptos AS row

                    MERGE (con:Concepto {
                        nombre: row.nombre,
                        policlinico: $policlinico
                    })

                    SET con.total_general = row.total_general,
                        con.tipo = row.tipo

                    WITH con

                    MATCH (d:Documento {nombre: $filename})

                    MERGE (d)-[:CONTIENE]->(con)
                    """,
                    {
                        "conceptos": concept_rows,
                        "policlinico": policlinico,
                        "filename": filename
                    }
                )
            else:
                self.execute_query(
                    """
                    UNWIND $conceptos AS row

                    MERGE (con:Concepto {
                        nombre: row.nombre,
                        policlinico: $policlinico
                    })

                    SET con.total_general = row.total_general,
                        con.tipo = row.tipo
                    """,
                    {
                        "conceptos": concept_rows,
                        "policlinico": policlinico
                    }
                )

        registro_rows = list(registros_unicos.values())
        batch_size = 500

        for start in range(0, len(registro_rows), batch_size):
            batch = registro_rows[start:start + batch_size]

            self.execute_query(
                """
                UNWIND $registros AS row

                MATCH (c:CMF {
                    nombre: row.cmf,
                    policlinico: $policlinico
                })

                MATCH (con:Concepto {
                    nombre: row.concepto,
                    policlinico: $policlinico
                })

                MERGE (r:Registro {
                    policlinico: $policlinico,
                    cmf: row.cmf,
                    concepto: row.concepto,
                    valor: row.valor
                })

                MERGE (r)-[:REGISTRADO_EN]->(c)
                MERGE (r)-[:CORRESPONDE_A]->(con)
                """,
                {
                    "registros": batch,
                    "policlinico": policlinico
                }
            )

        print(
            f"Grafo insertado correctamente: "
            f"{len(cmf_names)} CMF, "
            f"{len(concept_rows)} conceptos, "
            f"{len(registro_rows)} registros"
        )

    def insert_dataset_v2(
        self,
        policlinico,
        periodo,
        gbts,
        conceptos,
        filename=None,
        sha256=None,
    ):
        """Grafo fiel al consolidado: Policlínico -> GBT -> CMF y GBT -> Concepto.

        No usa el nombre del concepto como única clave: conserva la fila de
        origen para que dos indicadores homónimos (por ejemplo, dos filas
        'RIESGO PRECONCEPCIONAL') no se pisen entre sí.
        """
        self.execute_query(
            """
            MERGE (p:Policlinico {nombre: $policlinico})
            MERGE (per:Periodo {texto: $periodo})
            MERGE (p)-[:REGISTRA_EN]->(per)
            """,
            {"policlinico": policlinico, "periodo": periodo},
        )

        filas_gbt = [
            {
                "numero": int(g["numero"]),
                "hoja": g.get("hoja", ""),
                "total": g.get("total"),
                "cons": g.get("cons"),
                "terr": g.get("terr"),
            }
            for g in gbts
        ]
        if filas_gbt:
            self.execute_query(
                """
                UNWIND $gbts AS row
                MATCH (p:Policlinico {nombre: $policlinico})
                MERGE (g:GBT {policlinico: $policlinico, numero: row.numero})
                SET g.hoja = row.hoja,
                    g.total = row.total,
                    g.cons = row.cons,
                    g.terr = row.terr
                MERGE (p)-[:TIENE_GBT]->(g)
                """,
                {"policlinico": policlinico, "gbts": filas_gbt},
            )

        filas_cmf = [
            {
                "gbt": int(g["numero"]),
                "nombre": f"CMF {numero}",
                "total": valor,
            }
            for g in gbts
            for numero, valor in (g.get("cmf_totales") or {}).items()
        ]
        if filas_cmf:
            self.execute_query(
                """
                UNWIND $cmfs AS row
                MATCH (g:GBT {policlinico: $policlinico, numero: row.gbt})
                MERGE (c:CMF {
                    policlinico: $policlinico,
                    gbt: row.gbt,
                    nombre: row.nombre
                })
                SET c.total = row.total
                MERGE (g)-[:TIENE_CMF]->(c)
                """,
                {"policlinico": policlinico, "cmfs": filas_cmf},
            )

        filas_concepto = []
        for concepto in conceptos:
            filas_concepto.append({
                "nombre": concepto.get("nombre"),
                "fila": int(concepto.get("fila", 0)),
                "total_general": concepto.get("total_general"),
                "valores": [
                    {"gbt": int(gbt), "valor": valor}
                    for gbt, valor in (concepto.get("gbt_valores") or {}).items()
                ],
            })

        if filas_concepto:
            self.execute_query(
                """
                UNWIND $conceptos AS row
                MERGE (con:Concepto {
                    policlinico: $policlinico,
                    nombre: row.nombre,
                    fila: row.fila
                })
                SET con.total_general = row.total_general
                WITH con, row
                UNWIND row.valores AS v
                MATCH (g:GBT {policlinico: $policlinico, numero: v.gbt})
                MERGE (g)-[r:REGISTRA]->(con)
                SET r.valor = v.valor
                """,
                {"policlinico": policlinico, "conceptos": filas_concepto},
            )

        if filename:
            self.execute_query(
                """
                MERGE (d:Documento {nombre: $filename})
                SET d.sha256 = $sha256
                WITH d
                MATCH (p:Policlinico {nombre: $policlinico})
                MATCH (per:Periodo {texto: $periodo})
                MERGE (d)-[:PERTENECE_A]->(p)
                MERGE (d)-[:REGISTRA_EN]->(per)
                WITH d
                MATCH (con:Concepto {policlinico: $policlinico})
                MERGE (d)-[:CONTIENE]->(con)
                """,
                {
                    "policlinico": policlinico,
                    "periodo": periodo,
                    "filename": filename,
                    "sha256": sha256,
                },
            )

        print(
            f"Grafo v2 insertado: {len(filas_gbt)} GBT, "
            f"{len(filas_cmf)} CMF, {len(filas_concepto)} conceptos"
        )


neo4j_connection = Neo4jConnection()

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

neo4j_connection = Neo4jConnection()

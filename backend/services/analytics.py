import re
import unicodedata

from database.datasets_db import get_latest_dataset


def normalizar(texto):
    """Minúsculas, sin acentos y sin puntuación, para comparar preguntas."""
    texto = unicodedata.normalize("NFKD", texto or "")
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    texto = re.sub(r"[^a-z0-9ñ\s]", " ", texto.lower())
    return " ".join(texto.split())


def formatear(valor):
    if valor is None:
        return "S/D"
    if abs(valor - round(valor)) < 0.001:
        return f"{int(round(valor)):,}".replace(",", ".")
    return f"{valor:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def porcentaje(parte, total):
    if not total:
        return "S/D"
    return f"{parte / total * 100:.2f}".replace(".", ",")


def _periodo(ds):
    return (ds.get("periodo") or {}).get("texto") or "el periodo cargado"


def _prefijo(ds):
    return f"En {_periodo(ds)}, "


def _buscar_gbt(ds, numero):
    for gbt in ds.get("gbts", []):
        if int(gbt.get("numero")) == int(numero):
            return gbt
    return None


# Filas de cierre del consolidado (totales, metas, porcentajes) que no son
# conceptos clínicos y no deben responder preguntas.
_RESUMEN = re.compile(
    r"^(total|en consulta|faltan|meta|%|grafico|indicador|dr\.?\b)",
    re.IGNORECASE,
)


def _conceptos_candidatos(ds):
    vistos = {}
    for concepto in ds.get("conceptos", []):
        if concepto.get("es_subfila"):
            continue
        nombre = (concepto.get("nombre") or "").strip()
        if not nombre:
            continue
        clave = normalizar(nombre)
        if len(clave) < 3 or len(nombre) > 90:
            continue
        if _RESUMEN.match(nombre):
            continue
        vistos.setdefault(clave, nombre)
    return vistos


SINONIMOS = [
    ("mujeres en edad fertil", "MUJER EDAD FERTIL"),
    ("mujer en edad fertil", "MUJER EDAD FERTIL"),
    ("edad fertil", "MUJER EDAD FERTIL"),
    ("riesgo preconcepcional", "RIESGO PRECONCEPCIONAL"),
    ("riesgo pre concepcional", "RIESGO PRECONCEPCIONAL"),
    ("captacion de riesgo preconcepcional", "RIESGO PRECONCEPCIONAL"),
    ("sindrome febril", "SÍNDROME FEBRIL"),
    ("fiebre", "SÍNDROME FEBRIL"),
    ("hipertension arterial", "HIPERTENSION  ARTERIAL"),
    ("hipertension", "HIPERTENSION  ARTERIAL"),
    ("diabetes mellitus", "DIABETES MELLITUS"),
    ("diabetes", "DIABETES MELLITUS"),
    ("dm", "DM"),
    ("embarazadas", "1RA CONS  EMBARAZADAS"),
    ("captacion puerpera", "CAPTACION PUERPERA"),
    ("consulta de medicina", "CONSULTA MEDICINA"),
    ("consultas de medicina", "CONSULTA MEDICINA"),
    ("consulta medica", "CONSULTA MEDICINA"),
    ("terreno de medicina", "TERRENO MEDICINA"),
    ("terreno medicina", "TERRENO MEDICINA"),
    ("pacientes vistos en el hogar", "INGRESO HOGAR"),
    ("pacientes se vieron en el hogar", "INGRESO HOGAR"),
    ("pacientes vistos", "PACIENTES  VISTO MNT"),
    ("pacientes se vieron", "PACIENTES  VISTO MNT"),
    ("ingreso en el hogar", "INGRESO HOGAR"),
    ("ingresos en el hogar", "INGRESO HOGAR"),
    ("alta ingreso hogar", "ALTA INGRESO  HOGAR"),
    ("altas de ingreso en el hogar", "ALTA INGRESO  HOGAR"),
    ("alta de ingreso en el hogar", "ALTA INGRESO  HOGAR"),
    ("altas ingreso hogar", "ALTA INGRESO  HOGAR"),
    ("parejas infertiles", "PAREJAS INFERTILES"),
    ("captacion de cnt", "CAPTACION DE CNT"),
    ("captaciones de cnt", "CAPTACION DE CNT"),
    ("captacion cnt", "CAPTACION DE CNT"),
]


def _detectar_conceptos(ds, pregunta_normalizada):
    """Devuelve los nombres de concepto del consolidado mencionados en la pregunta."""
    candidatos = _conceptos_candidatos(ds)
    disponibles = set(candidatos.values())
    hallazgos = []

    def agregar(inicio, fin, nombre):
        if nombre in disponibles:
            hallazgos.append((inicio, fin, nombre))

    for clave, nombre in candidatos.items():
        if len(clave) <= 5:
            for coincidencia in re.finditer(
                rf"\b{re.escape(clave)}\b", pregunta_normalizada
            ):
                agregar(coincidencia.start(), coincidencia.end(), nombre)
        else:
            inicio = pregunta_normalizada.find(clave)
            while inicio >= 0:
                agregar(inicio, inicio + len(clave), nombre)
                inicio = pregunta_normalizada.find(clave, inicio + 1)

    for frase, nombre in SINONIMOS:
        inicio = pregunta_normalizada.find(frase)
        while inicio >= 0:
            agregar(inicio, inicio + len(frase), nombre)
            inicio = pregunta_normalizada.find(frase, inicio + 1)

    # La coincidencia más larga gana: "pacientes vistos en el hogar" no debe
    # quedar como "pacientes vistos" ni "altas de ingreso en el hogar" como
    # "ingreso en el hogar". Los fragmentos solapados se descartan.
    hallazgos.sort(key=lambda h: (h[0], -(h[1] - h[0])))
    elegidos = []
    for inicio, fin, nombre in hallazgos:
        if any(inicio < f and s < fin for s, f, _ in elegidos):
            continue
        if any(n == nombre for _, _, n in elegidos):
            continue
        elegidos.append((inicio, fin, nombre))

    elegidos.sort(key=lambda h: h[0])
    return [nombre for _, _, nombre in elegidos][:4]


def _respuesta_conceptos(ds, nombres):
    partes = []
    for nombre in nombres:
        hits = [
            c for c in ds.get("conceptos", [])
            if normalizar(c.get("nombre")) == normalizar(nombre)
            and not c.get("es_subfila")
        ]
        if not hits:
            continue
        principal = max(hits, key=lambda c: c.get("total_general") or 0)
        texto = f"{principal['nombre']}: {formatear(principal.get('total_general'))}"
        otros = [c for c in hits if c is not principal]
        if otros:
            valores = ", ".join(formatear(c.get("total_general")) for c in otros)
            texto += (
                " (el mismo nombre aparece en otra sección del consolidado con "
                f"{valores}; se muestra el valor principal)"
            )
        partes.append(texto)

    if not partes:
        return None
    return _prefijo(ds) + "; ".join(partes) + "."


def _respuesta_conceptos_en_gbt(ds, nombres, gbt_numero):
    """Responde un concepto dentro de un GBT concreto usando gbt_valores."""
    gbt = _buscar_gbt(ds, gbt_numero)
    if not gbt:
        return None

    partes = []
    for nombre in nombres:
        hits = [
            c for c in ds.get("conceptos", [])
            if normalizar(c.get("nombre")) == normalizar(nombre)
            and not c.get("es_subfila")
        ]
        if not hits:
            continue
        principal = max(hits, key=lambda c: c.get("total_general") or 0)
        valor = (principal.get("gbt_valores") or {}).get(str(gbt_numero))
        if valor is None:
            texto = (
                f"{principal['nombre']}: sin registro en el GBT {gbt_numero} "
                f"(total general {formatear(principal.get('total_general'))})"
            )
        else:
            texto = (
                f"{principal['nombre']}: {formatear(valor)} en el GBT "
                f"{gbt_numero} (total general "
                f"{formatear(principal.get('total_general'))})"
            )
        partes.append(texto)

    if not partes:
        return None
    return _prefijo(ds) + "; ".join(partes) + "."


def _respuesta_total(ds):
    total = ds.get("total_general")
    cons = ds.get("total_cons") or 0
    terr = ds.get("total_terr") or 0
    texto = (
        f"{_prefijo(ds)}el total general registrado fue de {formatear(total)} actividades: "
        f"{formatear(cons)} de consultorio ({porcentaje(cons, total)}%) y "
        f"{formatear(terr)} de terreno ({porcentaje(terr, total)}%)."
    )
    resto = total - cons - terr
    if resto and abs(resto) > 0.5:
        texto += f" El resto ({formatear(resto)}) corresponde a otras actividades."
    return texto


def _respuesta_distribucion(ds):
    total = ds.get("total_general")
    cons = ds.get("total_cons") or 0
    terr = ds.get("total_terr") or 0
    return (
        f"Distribución sobre el total general de {formatear(total)} actividades en "
        f"{_periodo(ds)}: consultorio {formatear(cons)} "
        f"({porcentaje(cons, total)}%) y terreno {formatear(terr)} "
        f"({porcentaje(terr, total)}%)."
    )


def _respuesta_periodo(ds):
    return (
        f"Los datos corresponden a {_periodo(ds)} y al policlínico "
        f"{ds.get('policlinico', 'S/D')}. Hay {len(ds.get('gbts', []))} GBT y "
        f"{len(ds.get('ranking_cmf', []))} CMF registrados."
    )


def _respuesta_gbt(ds, numero):
    gbt = _buscar_gbt(ds, numero)
    if not gbt:
        return None

    total = gbt.get("total") or 0
    cons = gbt.get("cons") or 0
    terr = gbt.get("terr") or 0
    texto = (
        f"El GBT {numero} registró {formatear(total)} actividades en "
        f"{_periodo(ds)}: {formatear(cons)} de consultorio "
        f"({porcentaje(cons, total)}%) y {formatear(terr)} de terreno "
        f"({porcentaje(terr, total)}%)."
    )

    cmfs = sorted(
        (
            {"cmf": int(cmf), "total": valor}
            for cmf, valor in (gbt.get("cmf_totales") or {}).items()
        ),
        key=lambda item: item["total"],
        reverse=True,
    )
    if cmfs:
        texto += (
            f" Su CMF con más actividades fue el CMF {cmfs[0]['cmf']} "
            f"con {formatear(cmfs[0]['total'])}."
        )
        if len(cmfs) > 1:
            texto += " Le siguen: " + "; ".join(
                f"CMF {item['cmf']} con {formatear(item['total'])}"
                for item in cmfs[1:4]
            ) + "."
    return texto


def _respuesta_ranking_gbt(ds):
    gbts = sorted(
        ds.get("gbts", []),
        key=lambda g: g.get("total") or 0,
        reverse=True,
    )
    if not gbts:
        return None
    principal = gbts[0]
    texto = (
        f"El GBT con más actividades fue el GBT {principal['numero']}, con "
        f"{formatear(principal.get('total'))} actividades en {_periodo(ds)}: "
        f"{formatear(principal.get('cons'))} de consultorio y "
        f"{formatear(principal.get('terr'))} de terreno."
    )
    if len(gbts) > 1:
        texto += " Le siguen: " + "; ".join(
            f"GBT {g['numero']} con {formatear(g.get('total'))}"
            for g in gbts[1:4]
        ) + "."
    return texto


def _top_conceptos(ds, limite=5):
    """Conceptos con mayor total, sin contar subfilas ni filas de cierre."""
    vistos = {}
    for concepto in ds.get("conceptos", []):
        if concepto.get("es_subfila"):
            continue
        nombre = (concepto.get("nombre") or "").strip()
        if not nombre or len(nombre) > 90 or _RESUMEN.match(nombre):
            continue
        total = concepto.get("total_general") or 0
        if total <= 0:
            continue
        clave = normalizar(nombre)
        actual = vistos.get(clave)
        if actual is None or total > (actual.get("total_general") or 0):
            vistos[clave] = concepto
    return sorted(
        vistos.values(),
        key=lambda c: c.get("total_general") or 0,
        reverse=True,
    )[:limite]


def _respuesta_top_conceptos(ds, limite=5):
    tops = _top_conceptos(ds, limite)
    if not tops:
        return None
    return _prefijo(ds) + "los conceptos con más casos fueron: " + "; ".join(
        f"{c['nombre']} ({formatear(c.get('total_general'))})" for c in tops
    ) + "."


def _respuesta_resumen(ds):
    total = ds.get("total_general")
    cons = ds.get("total_cons") or 0
    terr = ds.get("total_terr") or 0
    lineas = [
        f"Resumen de {_periodo(ds)} ({ds.get('policlinico', 'S/D')}):",
        (
            f"- Total general: {formatear(total)} actividades "
            f"({formatear(cons)} de consultorio y {formatear(terr)} de terreno)."
        ),
    ]

    gbts = sorted(
        ds.get("gbts", []), key=lambda g: g.get("total") or 0, reverse=True
    )
    if gbts:
        lineas.append(
            f"- GBT con más actividades: GBT {gbts[0]['numero']} "
            f"con {formatear(gbts[0].get('total'))}."
        )

    ranking = ds.get("ranking_cmf") or []
    if ranking:
        principal = ranking[0]
        lineas.append(
            f"- CMF con más actividades: CMF {principal['cmf']} del GBT "
            f"{principal['gbt']} con {formatear(principal['total'])}."
        )

    tops = _top_conceptos(ds, 5)
    if tops:
        lineas.append(
            "- Conceptos con más casos: " + "; ".join(
                f"{c['nombre']} ({formatear(c.get('total_general'))})"
                for c in tops
            ) + "."
        )
    return "\n".join(lineas)


def _respuesta_ranking_cmf(ds, limite=5):
    ranking = ds.get("ranking_cmf") or []
    if not ranking:
        return None

    principal = ranking[0]
    gbt = _buscar_gbt(ds, principal["gbt"]) or {}
    total_gbt = gbt.get("total")
    cons = gbt.get("cons") or 0
    terr = gbt.get("terr") or 0

    texto = (
        f"El CMF con más actividades fue el CMF {principal['cmf']} del GBT "
        f"{principal['gbt']}, con {formatear(principal['total'])} actividades en "
        f"{_periodo(ds)}."
    )
    if total_gbt:
        texto += (
            f" Ese GBT registró {formatear(total_gbt)} actividades: "
            f"{formatear(cons)} de consultorio ({porcentaje(cons, total_gbt)}%) y "
            f"{formatear(terr)} de terreno ({porcentaje(terr, total_gbt)}%)."
        )
    texto += (
        " El archivo desglosa consultorio y terreno por GBT, no por CMF individual."
    )

    siguientes = [
        item for item in ranking[1:limite]
        if item["total"] != principal["total"]
    ]
    if siguientes:
        texto += " Le siguen: " + "; ".join(
            f"GBT {item['gbt']} / CMF {item['cmf']} con {formatear(item['total'])}"
            for item in siguientes
        ) + "."
    return texto


def _respuesta_paciente():
    return (
        "El archivo no contiene datos por paciente: es un registro agregado por "
        "CMF y concepto, sin nombres ni diagnósticos individuales. Por eso no "
        "puedo identificar al paciente con más consultas. Sí puedo indicarte el "
        "CMF con más actividades, los totales por concepto o la distribución "
        "entre consultorio y terreno."
    )


def _respuesta_medico(ds, pregunta_normalizada):
    """Aclara que el registro no vincula pacientes con médicos concretos."""
    base = (
        "El archivo no contiene datos por médico ni por paciente: es un "
        "registro agregado por GBT, CMF y concepto, sin nombres ni historia "
        "clínica. Por eso no puedo decir qué pacientes fueron vistos por un "
        "médico concreto."
    )

    conceptos = _detectar_conceptos(ds, pregunta_normalizada)
    gbt_mencionado = re.search(r"\bgbt\s*(\d+)\b", pregunta_normalizada)
    if conceptos and gbt_mencionado:
        numero = int(gbt_mencionado.group(1))
        partes = []
        for nombre in conceptos:
            hits = [
                c for c in ds.get("conceptos", [])
                if normalizar(c.get("nombre")) == normalizar(nombre)
                and not c.get("es_subfila")
            ]
            if not hits:
                continue
            principal = max(hits, key=lambda c: c.get("total_general") or 0)
            valor = (principal.get("gbt_valores") or {}).get(str(numero))
            if valor is not None:
                partes.append(
                    f"{principal['nombre']} en el GBT {numero}: "
                    f"{formatear(valor)}"
                )
        if partes:
            base += (
                " Lo que sí está en los datos: " + "; ".join(partes) +
                f" (total general del concepto: "
                f"{formatear(max(h['total_general'] or 0 for h in hits))})."
            )

    return base


_PACIENTE_INDIVIDUAL = (
    re.compile(r"\b(nombre|identidad|quien|quien fue)\b.{0,30}\bpaciente\b"),
    re.compile(r"\bpaciente\b.{0,30}\b(nombre|diagnostico|diagnosticos)\b"),
    re.compile(r"\bdiagnostico\b.{0,30}\bpaciente\b"),
)

_MEDICO_PACIENTE = (
    re.compile(r"\b(medico|médico|doctor|dr\.?)\b.{0,80}\bpacientes?\b"),
    re.compile(r"\bpacientes?\b.{0,80}\b(medico|médico|doctor|dr\.?)\b"),
    re.compile(r"\b(vistos?|atendidos?|consultados?)\s+por\s+(el\s+)?(medico|médico|doctor|dr\.?)"),
)


def _es_pregunta_por_paciente(pregunta_normalizada):
    return any(patron.search(pregunta_normalizada) for patron in _PACIENTE_INDIVIDUAL)


def _es_pregunta_por_medico(pregunta_normalizada):
    return any(patron.search(pregunta_normalizada) for patron in _MEDICO_PACIENTE)


def responder_pregunta(pregunta, dataset=None):
    """Intenta responder con cálculo determinista sobre el dataset v2.

    Devuelve {"answer": ..., "intent": ...} o None cuando la pregunta no
    coincide con un cálculo conocido (en ese caso se usa el LLM).
    """
    ds = dataset if dataset is not None else get_latest_dataset()
    if not ds or ds.get("schema_version") != 2:
        return None

    p = normalizar(pregunta)
    if not p:
        return None

    if _es_pregunta_por_paciente(p):
        return {"answer": _respuesta_paciente(), "intent": "paciente_individual"}

    if _es_pregunta_por_medico(p):
        return {
            "answer": _respuesta_medico(ds, p),
            "intent": "medico_paciente",
        }

    tiene_cmf = re.search(r"\bcmf\b", p) is not None
    tiene_gbt = re.search(r"\bgbt\b", p) is not None
    superlativo = re.search(
        r"\b(mayor|mas|maximo|top|ranking|principal|mayoria)\b", p
    ) is not None

    gbt_mencionado = re.search(r"\bgbt\s*(\d+)\b", p)
    conceptos_mencionados = _detectar_conceptos(ds, p)
    if gbt_mencionado and conceptos_mencionados:
        respuesta = _respuesta_conceptos_en_gbt(
            ds, conceptos_mencionados, int(gbt_mencionado.group(1))
        )
        if respuesta:
            return {"answer": respuesta, "intent": "concepto_en_gbt"}

    if gbt_mencionado:
        respuesta = _respuesta_gbt(ds, int(gbt_mencionado.group(1)))
        if respuesta:
            return {"answer": respuesta, "intent": "gbt"}

    if tiene_cmf and superlativo:
        respuesta = _respuesta_ranking_cmf(ds)
        if respuesta:
            return {"answer": respuesta, "intent": "ranking_cmf"}

    if tiene_gbt and superlativo:
        respuesta = _respuesta_ranking_gbt(ds)
        if respuesta:
            return {"answer": respuesta, "intent": "ranking_gbt"}

    menciona_consulta = ("consulta" in p) or ("consultorio" in p)
    if menciona_consulta and "terreno" in p:
        return {"answer": _respuesta_distribucion(ds), "intent": "distribucion_cons_terr"}

    if re.search(r"\btotal\b", p) and re.search(
        r"\b(general|global|registrad|actividades|atenciones|mes|periodo)\b", p
    ):
        return {"answer": _respuesta_total(ds), "intent": "total_general"}

    if re.search(r"\b(mes|periodo|fecha|ano)\b", p) and not _detectar_conceptos(ds, p):
        return {"answer": _respuesta_periodo(ds), "intent": "periodo"}

    if "policlinico" in p:
        return {"answer": _respuesta_periodo(ds), "intent": "policlinico"}

    if re.search(r"\b(resumen|resumir|panorama|vision general)\b", p):
        return {"answer": _respuesta_resumen(ds), "intent": "resumen"}

    if re.search(
        r"\b(top|principales|mas (frecuentes|comunes|casos|altos))\b", p
    ) and re.search(r"\b(conceptos?|indicadores?|enfermedades?|diagnosticos?)\b", p):
        respuesta = _respuesta_top_conceptos(ds)
        if respuesta:
            return {"answer": respuesta, "intent": "top_conceptos"}

    conceptos = _detectar_conceptos(ds, p)
    if conceptos:
        respuesta = _respuesta_conceptos(ds, conceptos)
        if respuesta:
            return {"answer": respuesta, "intent": "concepto"}

    if re.search(r"\b(cuantas|cuantos)\b\s+(actividades|atenciones)\b", p):
        return {"answer": _respuesta_total(ds), "intent": "total_general"}

    if re.search(r"\bconsultas?\b", p) and re.search(
        r"\b(total|cuantas|cuantos|numero)\b", p
    ):
        cons = ds.get("total_cons") or 0
        total = ds.get("total_general")
        return {
            "answer": (
                f"En {_periodo(ds)} se registraron {formatear(cons)} consultas de "
                f"consultorio. El total general de actividades (consultorio más "
                f"terreno) fue de {formatear(total)}."
            ),
            "intent": "consultas_total",
        }

    if tiene_cmf and re.search(r"\b(cuantos|cuantas|numero|total)\b", p):
        total_cmf = len(ds.get("cmfs", [])) or 31
        total_gbt = len(ds.get("gbts", []))
        return {
            "answer": (
                f"Hay {total_cmf} CMF (numerados del 1 al {total_cmf}) en cada "
                f"uno de los {total_gbt} GBT, es decir, {total_cmf * total_gbt} "
                f"combinaciones GBT/CMF en {_periodo(ds)}."
            ),
            "intent": "conteo_cmf",
        }

    return None


def construir_contexto_dataset(ds, pregunta=""):
    """Contexto enriquecido para el LLM cuando la pregunta no es determinista."""
    if not ds or ds.get("schema_version") != 2:
        return ""

    lineas = [ds.get("contexto", "")]
    p = normalizar(pregunta)
    nombres = _detectar_conceptos(ds, p)
    if nombres:
        lineas.append("")
        lineas.append("Coincidencias directas para la pregunta:")
        for nombre in nombres:
            hits = [
                c for c in ds.get("conceptos", [])
                if normalizar(c.get("nombre")) == normalizar(nombre)
                and not c.get("es_subfila")
            ]
            for c in hits:
                valores = ", ".join(
                    f"GBT {gbt} = {formatear(valor)}"
                    for gbt, valor in (c.get("gbt_valores") or {}).items()
                )
                lineas.append(
                    f"- {c['nombre']} (fila {c.get('fila')}): "
                    f"total {formatear(c.get('total_general'))}"
                    + (f" | por GBT: {valores}" if valores else "")
                )

    lineas.append("")
    lineas.append(
        "Nota: los datos son agregados por CMF y concepto; no existe nivel de "
        "paciente individual (nombres, diagnósticos por persona)."
    )
    return "\n".join(lineas)

import re

MESES = {
    "enero": ("Ene", "enero"),
    "febrero": ("Feb", "febrero"),
    "marzo": ("Mar", "marzo"),
    "abril": ("Abr", "abril"),
    "mayo": ("May", "mayo"),
    "junio": ("Jun", "junio"),
    "julio": ("Jul", "julio"),
    "agosto": ("Ago", "agosto"),
    "septiembre": ("Sep", "septiembre"),
    "setiembre": ("Sep", "septiembre"),
    "octubre": ("Oct", "octubre"),
    "noviembre": ("Nov", "noviembre"),
    "diciembre": ("Dic", "diciembre"),
}

_ABREVIADOS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun",
               "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]
_NOMBRES = ["enero", "febrero", "marzo", "abril", "mayo", "junio",
            "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]


def extraer_mes_anio_del_nombre(filename: str):
    """Devuelve (mes_abreviado, anio) a partir del nombre del archivo.

    Mantiene el comportamiento histórico: si no se reconoce el mes devuelve
    "Consolidado"; si no se reconoce el año devuelve "Actual".
    """
    filename = filename or ""
    filename_lower = filename.lower()

    mes_detectado = "Consolidado"
    for mes_es, (mes_abr, _) in MESES.items():
        if re.search(rf"\b{re.escape(mes_es)}\b", filename_lower):
            mes_detectado = mes_abr
            break

    if mes_detectado == "Consolidado":
        numeros_mes = re.findall(r"\b\d{2}\b", filename)
        if numeros_mes:
            num = int(numeros_mes[0])
            if 1 <= num <= 12:
                mes_detectado = _ABREVIADOS[num - 1]

    anio_match = re.search(r"20\d{2}", filename)
    anio_detectado = anio_match.group(0) if anio_match else "Actual"
    return mes_detectado, anio_detectado


def describir_periodo(mes: str, anio: str) -> str:
    """Texto legible del periodo, por ejemplo 'enero de 2024'."""
    if mes in _ABREVIADOS:
        nombre = _NOMBRES[_ABREVIADOS.index(mes)]
        return f"{nombre} de {anio}" if anio and anio != "Actual" else nombre
    return "periodo consolidado" if anio in ("", None, "Actual") else f"año {anio}"

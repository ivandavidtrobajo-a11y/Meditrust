import base64, json, logging, os, re, threading, time
from datetime import datetime, timedelta, timezone
import requests
from bson import ObjectId
from gridfs import GridFSBucket
from pymongo import ReturnDocument
from database.mongodb import get_db

logger = logging.getLogger(__name__)
PROMPT_VERSION = "capture-extraction-v1"
SYSTEM_PROMPT = """Extrae exclusivamente datos visibles de la imagen. No diagnostiques ni infieras enfermedades. Devuelve JSON válido: {"readings":{"systolic_bp":null,"diastolic_bp":null,"heart_rate":null,"spo2":null,"measurement_time":null,"units":{}},"image_quality":"readable|unreadable|partial","uncertainties":[],"notes":""}. Valores numéricos como números; ausentes como null. No emitas recomendaciones clínicas."""

RETRYABLE_HTTP_STATUS = {429, 500, 502, 503, 504}
TRANSIENT_ERROR_CODES = {
    "provider_rate_limited",
    "provider_server_error",
    "provider_timeout",
    "provider_connection_error",
}


def now():
    return datetime.now(timezone.utc)


def _env_int(name, default, minimum=1, maximum=None):
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    value = max(minimum, value)
    if maximum is not None:
        value = min(value, maximum)
    return value


def _env_float(name, default, minimum=0.0, maximum=None):
    try:
        value = float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    value = max(minimum, value)
    if maximum is not None:
        value = min(value, maximum)
    return value


def _provider_http_attempts():
    return _env_int("CAPTURE_PROVIDER_HTTP_ATTEMPTS", 3, 1, 5)


def _provider_retry_seconds():
    return _env_float("CAPTURE_PROVIDER_RETRY_SECONDS", 1.5, 0.0, 10.0)


def _max_attempts():
    return _env_int("CAPTURE_ANALYSIS_MAX_ATTEMPTS", 6, 1, 10)


def _retry_delay_seconds(attempts):
    """Espera entre reintentos del trabajo de análisis (15s, 30s, 60s, 120s...)."""
    base = _env_float("CAPTURE_ANALYSIS_RETRY_BASE_SECONDS", 15.0, 0.0, 600.0)
    cap = _env_float("CAPTURE_ANALYSIS_RETRY_MAX_SECONDS", 120.0, 0.0, 3600.0)
    exponent = min(max(int(attempts or 1) - 1, 0), 10)
    return min(cap, base * (2 ** exponent))


def _retry_after_seconds(response):
    if response is None:
        return None
    value = getattr(response, "headers", {}).get("Retry-After")
    try:
        return max(0.0, min(float(value), 10.0))
    except (TypeError, ValueError):
        return None


def _is_quota_exhausted(response):
    """Distingue el 429 por cuota agotada (no se recupera en segundos)."""
    if response is None or getattr(response, "status_code", None) != 429:
        return False
    text = str(getattr(response, "text", "") or "").lower()
    markers = (
        "exceeded your current quota",
        "quota exceeded",
        "check your plan and billing",
        "billing details",
    )
    return any(marker in text for marker in markers)


def _long_retry_max_hours():
    return _env_float("CAPTURE_ANALYSIS_LONG_RETRY_HOURS", 24.0, 0.0, 168.0)


def _long_retry_max_attempts():
    return _env_int("CAPTURE_ANALYSIS_LONG_RETRY_ATTEMPTS", 60, 0, 1000)


def _long_retry_delay_seconds(long_attempt, quota=False):
    """Espera larga tras agotar los intentos rápidos por un fallo transitorio.

    Si el proveedor agotó la cuota, la primera espera es mayor (15 minutos por
    defecto) para no seguir gastando peticiones mientras siga agotada.
    """
    name = "CAPTURE_ANALYSIS_QUOTA_RETRY_SECONDS" if quota else "CAPTURE_ANALYSIS_LONG_RETRY_BASE_SECONDS"
    default = 900.0 if quota else 300.0
    base = _env_float(name, default, 0.0, 86400.0)
    cap = _env_float("CAPTURE_ANALYSIS_LONG_RETRY_MAX_SECONDS", 1800.0, 0.0, 86400.0)
    exponent = min(max(int(long_attempt or 1) - 1, 0), 10)
    return min(cap, base * (2 ** exponent))


def _as_utc(value):
    """MongoDB devuelve fechas UTC sin zona; se normalizan para poder restarlas."""
    if value is None:
        return None
    if getattr(value, "tzinfo", None) is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _post_with_retries(url, *, headers, json_payload, timeout, provider):
    """Reintenta errores transitorios del proveedor sin bloquear al trabajador.

    Los HTTP 429/5xx suelen responderse en segundos, así que se reintentan de
    inmediato con una espera corta. Los timeouts de lectura no se reintentan
    aquí: se devuelven al reintento programado del trabajo para no retener el
    hilo hasta seis minutos por una sola captura.
    """
    attempts = _provider_http_attempts()
    base_delay = _provider_retry_seconds()
    last_error = None
    for attempt in range(1, attempts + 1):
        try:
            response = requests.post(url, headers=headers, json=json_payload, timeout=timeout)
        except requests.Timeout:
            raise
        except requests.ConnectionError as exc:
            last_error = exc
            if attempt >= attempts:
                raise
            sleep_for = base_delay * (2 ** (attempt - 1))
            logger.warning(
                "Reintento %s/%s de %s tras error de conexión: %s",
                attempt + 1, attempts, provider, exc,
            )
            if sleep_for > 0:
                time.sleep(sleep_for)
            continue
        if response.status_code in RETRYABLE_HTTP_STATUS and attempt < attempts:
            if _is_quota_exhausted(response):
                # La cuota agotada no vuelve en segundos: se devuelve la
                # respuesta para que el trabajo programe una espera larga.
                return response
            sleep_for = _retry_after_seconds(response)
            if sleep_for is None:
                sleep_for = base_delay * (2 ** (attempt - 1))
            logger.warning(
                "%s respondió HTTP %s; reintento %s/%s en %.1fs",
                provider, response.status_code, attempt + 1, attempts, sleep_for,
            )
            if sleep_for > 0:
                time.sleep(sleep_for)
            continue
        return response
    raise last_error or RuntimeError("El proveedor no respondió tras varios intentos.")

def rules():
    try:
        value=json.loads(os.getenv("SMARTWATCH_CLINICAL_RULES_JSON","{}"))
        return value if isinstance(value,dict) else {}
    except ValueError:
        logger.exception("Reglas clínicas inválidas")
        return {}

def parse_json(content):
    if isinstance(content,list):
        content="".join(p.get("text","") for p in content if isinstance(p,dict))
    value=str(content or "").strip()
    value=re.sub(r"^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$","",value,flags=re.I)
    try:
        return json.loads(value)
    except ValueError:
        match=re.search(r"\{.*\}",value,re.S)
        if not match:
            raise ValueError("El modelo no devolvió JSON interpretable.")
        return json.loads(match.group(0))

def call_provider(provider,model,image_bytes,mime):
    encoded=base64.b64encode(image_bytes).decode("ascii")
    data_url="data:"+mime+";base64,"+encoded
    user_content=[{"type":"text","text":"Extrae las mediciones visibles."},{"type":"image_url","image_url":{"url":data_url}}]
    if provider in ("openrouter","huggingface"):
        if provider=="openrouter":
            key=os.getenv("OPENROUTER_API_KEY","")
            url="https://openrouter.ai/api/v1/chat/completions"
        else:
            key=os.getenv("HF_API_TOKEN","")
            url="https://router.huggingface.co/v1/chat/completions"
        if not key:
            raise RuntimeError("Falta la credencial del proveedor "+provider+".")
        headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"}
        if provider=="openrouter":
            headers["X-Title"]="Meditrust"
        response=_post_with_retries(
            url,
            headers=headers,
            json_payload={"model":model,"temperature":0,"max_tokens":1200,"messages":[{"role":"system","content":SYSTEM_PROMPT},{"role":"user","content":user_content}]},
            timeout=(15,120),
            provider=provider,
        )
        response.raise_for_status()
        raw=response.json()
        return raw["choices"][0]["message"]["content"],raw
    if provider=="gemini":
        key=os.getenv("GEMINI_API_KEY","")
        if not key:
            raise RuntimeError("Falta GEMINI_API_KEY.")
        payload={"systemInstruction":{"parts":[{"text":SYSTEM_PROMPT}]},"contents":[{"role":"user","parts":[{"text":"Extrae las mediciones visibles."},{"inlineData":{"mimeType":mime,"data":encoded}}]}],"generationConfig":{"temperature":0,"maxOutputTokens":1200,"responseMimeType":"application/json"}}
        response=_post_with_retries(
            "https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent",
            headers={"x-goog-api-key":key,"Content-Type":"application/json"},
            json_payload=payload,
            timeout=(15,120),
            provider=provider,
        )
        response.raise_for_status()
        raw=response.json()
        return "".join(p.get("text","") for p in raw["candidates"][0]["content"]["parts"]),raw
    raise ValueError("Proveedor no permitido.")

def classify(readings,quality,uncertainties):
    if quality!="readable":
        return "analysis_failed",["La imagen no se pudo leer con claridad para extraer las mediciones."]
    if uncertainties:
        # La imagen es legible y las mediciones se extrajeron, pero el modelo
        # dejó dudas: requiere revisión médica, no es un fallo de análisis.
        reasons=[str(item).strip() for item in uncertainties if str(item).strip()]
        return "needs_review", reasons or ["La interpretación requiere revisión médica."]
    configured=rules()
    if not configured:
        return "needs_review",["No hay criterios clínicos aprobados configurados."]
    alerts=[]
    for field,bounds in configured.items():
        if not isinstance(bounds,dict) or (bounds.get("min") is None and bounds.get("max") is None):
            alerts.append("No hay umbrales clínicos válidos configurados para "+field+".")
            continue
        value=readings.get(field)
        if value is None:
            alerts.append("No se pudo extraer el dato configurado: "+field+".")
            continue
        try:
            number=float(value)
            if bounds.get("min") is not None and number<float(bounds["min"]):
                alerts.append(field+" por debajo del umbral configurado.")
            if bounds.get("max") is not None and number>float(bounds["max"]):
                alerts.append(field+" por encima del umbral configurado.")
        except (ValueError,TypeError):
            alerts.append(field+" no pudo validarse.")
    return ("needs_review",alerts) if alerts else ("no_alerts_detected",[])

def serialize(v):
    if isinstance(v,ObjectId): return str(v)
    if isinstance(v,datetime): return _as_utc(v).isoformat()
    if isinstance(v,dict): return {str(k):serialize(x) for k,x in v.items()}
    if isinstance(v,list): return [serialize(x) for x in v]
    return v

ANALYSIS_STAGE_LABELS={
    "download":"lectura de la imagen",
    "provider":"llamada al proveedor del modelo",
    "parse":"interpretación de la respuesta del modelo",
    "validate":"validación de la estructura de datos",
    "classify":"clasificación clínica",
}

def _analysis_error_code(exc):
    if isinstance(exc,requests.Timeout): return "provider_timeout"
    if isinstance(exc,requests.ConnectionError): return "provider_connection_error"
    if isinstance(exc,requests.HTTPError):
        status=getattr(getattr(exc,"response",None),"status_code",None)
        if status in (401,403): return "provider_auth_error"
        if status==404: return "provider_model_not_found"
        if status==429: return "provider_rate_limited"
        if status and status>=500: return "provider_server_error"
    if isinstance(exc,(ValueError,KeyError,TypeError)): return "model_invalid_response"
    return "analysis_error"

def _analysis_error_message(code):
    return {
        "provider_auth_error":"El proveedor del modelo rechazó la credencial configurada.",
        "provider_model_not_found":"El proveedor no reconoce el modelo configurado.",
        "provider_rate_limited":"El proveedor del modelo limitó temporalmente las solicitudes.",
        "provider_server_error":"El proveedor del modelo devolvió un error interno.",
        "provider_timeout":"El proveedor del modelo no respondió a tiempo.",
        "provider_connection_error":"No se pudo conectar con el proveedor del modelo.",
        "model_invalid_response":"El modelo respondió con datos que no se pudieron interpretar.",
        "image_read_error":"No se pudo leer la imagen guardada en el servidor.",
        "analysis_error":"El análisis de la imagen no se pudo completar.",
    }.get(code,"El análisis de la imagen no se pudo completar.")

def _analysis_error_detail(exc):
    response=getattr(exc,"response",None)
    if response is not None:
        status=getattr(response,"status_code","sin estado")
        text=str(getattr(response,"text","") or "").strip()
        return ("HTTP "+str(status)+": "+(text or str(exc)))[:1500]
    return (type(exc).__name__+": "+str(exc))[:1500]

def _analysis_refs(db,job):
    patient_id=str(job.get("patient_id") or "")
    patient_name=""
    try:
        record=db["patient_capture_records"].find_one({
            "patient_id":patient_id,
            "gridfs_id":str(job.get("gridfs_id") or ""),
        })
        patient_name=str((record or {}).get("patient_name") or "")
    except Exception:
        logger.exception("No se pudo obtener el nombre de la paciente para la incidencia de análisis.")
    user={"id":patient_id,"name":patient_name,"email":"","role":"embarazada"}
    patient={"id":patient_id,"name":patient_name}
    return user,patient

def _report_analysis_incident(
    db,
    job,
    *,
    stage,
    code,
    message,
    detail="",
    status=None,
    context=None,
    run_id=None,
    attempts=0,
    max_attempts=0,
    final=True,
):
    """Registra el fallo exacto del análisis en el centro de incidencias."""
    try:
        from services.incidents import create_incident
        user,patient=_analysis_refs(db,job)
        incident_context={
            "phase":"analysis_"+str(stage),
            "stage_label":ANALYSIS_STAGE_LABELS.get(stage,stage),
            "provider":job.get("provider"),
            "model":job.get("model"),
            "gridfs_id":str(job.get("gridfs_id") or ""),
            "filename":job.get("filename",""),
            "run_id":str(run_id or ""),
            "job_type":job.get("job_type","automatic"),
            "requested_by":str(job.get("requested_by") or ""),
            "attempts":int(attempts or 0),
            "max_attempts":int(max_attempts or 0),
            "final":bool(final),
            "page":"capture-analysis",
        }
        incident_context.update(context or {})
        create_incident(
            "patient_capture",
            "analysis_failed",
            user,
            error={
                "message":message,
                "detail":detail,
                "code":code,
                "status":status,
            },
            context=incident_context,
            patient=patient,
            source="backend-capture-analysis",
        )
    except Exception:
        logger.exception("No se pudo registrar la incidencia del análisis de la captura %s",job.get("gridfs_id"))

class CaptureAnalysisManager:
    def __init__(self):
        self.thread=None
        self.threads=[]
        self.stop_event=threading.Event()
    def start(self):
        if any(thread.is_alive() for thread in self.threads): return
        self.stop_event.clear()
        # Varios lotes de capturas pueden esperar al proveedor a la vez; el
        # trabajo es E/S, así que unos pocos hilos reducen la espera en cola.
        concurrency=_env_int("CAPTURE_ANALYSIS_CONCURRENCY", 2, 1, 4)
        self.threads=[]
        for index in range(concurrency):
            thread=threading.Thread(target=self.loop,name=f"capture-analysis-worker-{index+1}",daemon=True)
            self.threads.append(thread)
            thread.start()
        self.thread=self.threads[0]
    def enqueue(self,patient_id,gridfs_id,filename,provider=None,model=None,actor_id=None,job_type="automatic"):
        # El proveedor automático es configurable por entorno. Los reanálisis
        # manuales conservan el proveedor/modelo explícitos enviados por el médico.
        provider=(provider or os.getenv("CAPTURE_DEFAULT_PROVIDER","gemini")).strip().lower()
        if provider not in {"openrouter","gemini","huggingface"}:
            raise ValueError("CAPTURE_DEFAULT_PROVIDER debe ser openrouter, gemini o huggingface.")
        model_env={
            "openrouter": ("OPENROUTER_DEFAULT_MODEL","openrouter/free"),
            "gemini": ("GEMINI_DEFAULT_MODEL","gemini-3.5-flash"),
            "huggingface": ("HF_DEFAULT_MODEL","Qwen/Qwen2.5-VL-7B-Instruct"),
        }
        model_variable,default_model=model_env[provider]
        model=model or os.getenv(model_variable,default_model)
        db=get_db(); stamp=now()
        result=db.capture_analysis_jobs.insert_one({"patient_id":patient_id,"gridfs_id":gridfs_id,"filename":filename,"provider":provider,"model":model,"status":"queued","attempts":0,"max_attempts":_max_attempts(),"created_at":stamp,"updated_at":stamp,"next_attempt_at":stamp,"requested_by":actor_id,"job_type":job_type})
        db.patient_capture_records.update_one({"patient_id":patient_id,"gridfs_id":gridfs_id},{"$set":{"analysis_status":"queued","analysis_updated_at":stamp}})
        return str(result.inserted_id)
    def requeue_failed_transient(self,within_hours=None):
        """Reencola análisis que fallaron definitivamente por un error transitorio.

        Versiones anteriores marcaban como fallidas las capturas tras agotar
        los intentos rápidos aunque el proveedor estuviera limitado por cuota.
        Si aún están dentro de la ventana de gracia se les da otra oportunidad
        con la misma espera larga que usa el trabajador.
        """
        db=get_db(); stamp=now()
        hours=_long_retry_max_hours() if within_hours is None else float(within_hours)
        if hours<=0:
            return 0
        cutoff=stamp-timedelta(hours=hours)
        requeued=0
        jobs=db.capture_analysis_jobs.find({
            "status":"failed",
            "last_error_code":{"$in":sorted(TRANSIENT_ERROR_CODES)},
            "created_at":{"$gte":cutoff},
        })
        for job in jobs:
            record=db.patient_capture_records.find_one(
                {"patient_id":job.get("patient_id"),"gridfs_id":job.get("gridfs_id")},
                {"analysis_status":1},
            )
            if not record or record.get("analysis_status")!="analysis_failed":
                continue
            active=db.capture_analysis_jobs.find_one({
                "patient_id":job.get("patient_id"),
                "gridfs_id":job.get("gridfs_id"),
                "status":{"$in":["queued","retry","processing"]},
            })
            if active:
                # Ya hay otro intento programado o en curso para esta captura.
                continue
            quota=job.get("last_error_code")=="provider_rate_limited"
            next_at=stamp+timedelta(seconds=_long_retry_delay_seconds(1,quota=quota))
            result=db.capture_analysis_jobs.update_one(
                {"_id":job["_id"],"status":"failed"},
                {"$set":{"status":"retry","next_attempt_at":next_at,"updated_at":stamp}},
            )
            if not result.modified_count:
                continue
            requeued+=1
            db.patient_capture_records.update_one(
                {"patient_id":job.get("patient_id"),"gridfs_id":job.get("gridfs_id"),"analysis_status":"analysis_failed"},
                {"$set":{"analysis_status":"retrying","analysis_updated_at":stamp}},
            )
        return requeued

    def claim(self):
        db=get_db(); stamp=now()
        stale=stamp-timedelta(minutes=int(os.getenv("CAPTURE_ANALYSIS_LEASE_MINUTES","10")))
        db.capture_analysis_jobs.update_many({"status":"processing","locked_at":{"$lt":stale}},{"$set":{"status":"queued","next_attempt_at":stamp},"$unset":{"locked_at":""}})
        return db.capture_analysis_jobs.find_one_and_update({"status":{"$in":["queued","retry"]},"next_attempt_at":{"$lte":stamp}},{"$set":{"status":"processing","locked_at":stamp,"updated_at":stamp}},sort=[("created_at",1)],return_document=ReturnDocument.AFTER)
    def loop(self):
        while not self.stop_event.is_set():
            try:
                job=self.claim()
                if job:
                    self.process(job)
                else:
                    self.stop_event.wait(float(os.getenv("CAPTURE_ANALYSIS_POLL_SECONDS", "3")))
            except Exception:
                logger.exception("Error en trabajador de capturas")
                self.stop_event.wait(float(os.getenv("CAPTURE_ANALYSIS_POLL_SECONDS", "3")))
    def process(self,job):
        db=get_db(); started=now()
        run={"job_id":job["_id"],"patient_id":job["patient_id"],"gridfs_id":job["gridfs_id"],"provider":job["provider"],"model":job["model"],"prompt_version":PROMPT_VERSION,"attempt":job.get("attempts",0)+1,"status":"processing","started_at":started,"requested_by":job.get("requested_by"),"job_type":job.get("job_type","automatic")}
        run_id=db.capture_analysis_runs.insert_one(run).inserted_id
        db.patient_capture_records.update_one(
            {"patient_id":job["patient_id"],"gridfs_id":job["gridfs_id"]},
            {"$set":{"analysis_status":"processing","analysis_updated_at":started}})
        stage="download"; parsed={}; uncertainties=[]; raw={}
        try:
            bucket=GridFSBucket(db,bucket_name="patient_capture_images")
            stream=bucket.open_download_stream(ObjectId(job["gridfs_id"]))
            try:
                image=stream.read()
                mime=(stream.metadata or {}).get("content_type","image/jpeg")
            finally: stream.close()
            stage="provider"
            content,raw=call_provider(job["provider"],job["model"],image,mime)
            stage="parse"
            parsed=parse_json(content)
            stage="validate"
            readings=parsed.get("readings",{})
            if not isinstance(readings,dict): raise ValueError("Estructura de mediciones inválida.")
            uncertainties=parsed.get("uncertainties",[])
            if not isinstance(uncertainties,list): uncertainties=[str(uncertainties)]
            stage="classify"
            state,reasons=classify(readings,parsed.get("image_quality","partial"),uncertainties)
            finished=now()
            db.capture_analysis_runs.update_one({"_id":run_id},{"$set":{"status":"completed" if state!="analysis_failed" else "analysis_failed","raw_response":raw,"model_content":content,"resolved_model":raw.get("model") if isinstance(raw,dict) else None,"readings":readings,"image_quality":parsed.get("image_quality"),"uncertainties":uncertainties,"classification":state,"review_reasons":reasons,"finished_at":finished,"duration_ms":int((finished-started).total_seconds()*1000)}})
            db.patient_capture_records.update_one({"patient_id":job["patient_id"],"gridfs_id":job["gridfs_id"]},{"$set":{"analysis_status":state,"latest_run_id":str(run_id),"analysis_updated_at":finished}})
            db.capture_analysis_jobs.update_one({"_id":job["_id"]},{"$set":{"status":"completed" if state!="analysis_failed" else "failed","last_run_id":run_id,"updated_at":finished},"$unset":{"locked_at":""}})
            if state!="analysis_failed":
                try:
                    from services.incidents import auto_resolve_analysis_incidents
                    auto_resolve_analysis_incidents(job["patient_id"],job["gridfs_id"])
                except Exception:
                    logger.exception("No se pudieron cerrar las incidencias del análisis recuperado.")
            else:
                _report_analysis_incident(
                    db,
                    job,
                    stage="classify",
                    code="analysis_failed",
                    message="El análisis de la imagen no se completó.",
                    detail="; ".join(str(reason) for reason in reasons) or "El modelo no pudo interpretar la imagen.",
                    context={
                        "image_quality":parsed.get("image_quality"),
                        "uncertainties":uncertainties,
                    },
                    run_id=run_id,
                    attempts=int(job.get("attempts",0))+1,
                    max_attempts=int(job.get("max_attempts") or _max_attempts()),
                    final=True,
                )
        except Exception as exc:
            logger.exception("Falló análisis de captura %s",job.get("gridfs_id"))
            attempts=int(job.get("attempts",0))+1; finished=now()
            code=_analysis_error_code(exc)
            if stage=="download" and code=="analysis_error":
                code="image_read_error"
            response=getattr(exc,"response",None)
            response_status=getattr(response,"status_code",None)
            quota_exhausted=_is_quota_exhausted(response)
            permanent=code in {"provider_auth_error","provider_model_not_found","model_invalid_response"}
            max_attempts=int(job.get("max_attempts") or _max_attempts())
            final=attempts>=max_attempts or permanent
            delay=_retry_delay_seconds(attempts)
            if final and code in TRANSIENT_ERROR_CODES and not permanent:
                # Un fallo transitorio del proveedor (cuota agotada, 503,
                # timeout, corte de conexión) no es definitivo tras los
                # intentos rápidos: se sigue reintentando con esperas largas
                # dentro de la ventana de gracia configurada.
                long_attempts=attempts-max_attempts+1
                created_at=_as_utc(job.get("created_at")) or finished
                max_hours=_long_retry_max_hours()
                within_window=max_hours>0 and (finished-created_at)<timedelta(hours=max_hours)
                if within_window and long_attempts<=_long_retry_max_attempts():
                    final=False
                    delay=_long_retry_delay_seconds(long_attempts,quota=quota_exhausted)
            detail=_analysis_error_detail(exc)
            db.capture_analysis_runs.update_one({"_id":run_id},{"$set":{"status":"provider_error","error":detail,"error_code":code,"error_stage":stage,"finished_at":finished}})
            job_update={"status":"failed" if final else "retry","attempts":attempts,"last_error":detail,"last_error_code":code,"last_error_stage":stage,"updated_at":finished}
            next_retry_at=finished+timedelta(seconds=delay)
            if not final:
                job_update["next_attempt_at"]=next_retry_at
            db.capture_analysis_jobs.update_one({"_id":job["_id"]},{"$set":job_update,"$unset":{"locked_at":""}})
            db.patient_capture_records.update_one({"patient_id":job["patient_id"],"gridfs_id":job["gridfs_id"]},{"$set":{"analysis_status":"analysis_failed" if final else "retrying","analysis_updated_at":finished}})
            _report_analysis_incident(
                db,
                job,
                stage=stage,
                code=code,
                message=_analysis_error_message(code),
                detail=detail,
                status=response_status,
                context={
                    "image_quality":parsed.get("image_quality"),
                    "uncertainties":uncertainties,
                    "next_retry_at":None if final else next_retry_at.isoformat(),
                },
                run_id=run_id,
                attempts=attempts,
                max_attempts=max_attempts,
                final=final,
            )
    def history(self,patient_id,gridfs_id=None,include_raw=False):
        query={"patient_id":patient_id}
        if gridfs_id: query["gridfs_id"]=gridfs_id
        projection=None if include_raw else {"raw_response":0,"model_content":0}
        return [serialize(x) for x in get_db().capture_analysis_runs.find(query,projection).sort("started_at",-1).limit(200)]
    def reviews(self,patient_id,gridfs_id=None):
        query={"patient_id":patient_id}
        if gridfs_id: query["gridfs_id"]=gridfs_id
        return [serialize(x) for x in get_db().capture_analysis_reviews.find(query).sort("reviewed_at",-1).limit(100)]

manager=CaptureAnalysisManager()

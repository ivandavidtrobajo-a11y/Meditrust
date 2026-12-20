import os
import socket
import time
import logging
from urllib.parse import urlparse
import requests
import ollama


HF_MODELS = [
    {
        "id": "google/gemma-3-4b-it",
        "name": "Gemma 3 4B",
        "provider": "hf",
        "size": "4B",
        "description": "Recomendado — rápido y buena calidad",
    },
    {
        "id": "Qwen/Qwen2.5-7B-Instruct",
        "name": "Qwen 2.5 7B",
        "provider": "hf",
        "size": "7B",
        "description": "Bueno para español y datos médicos",
    },
    {
        "id": "meta-llama/Llama-3.1-8B-Instruct",
        "name": "Llama 3.1 8B",
        "provider": "hf",
        "size": "8B",
        "description": "Muy capaz, requiere internet rápido",
    },
]

OLLAMA_MODELS = [
    {
        "id": "gemma3:1b",
        "name": "Gemma 3 1B",
        "provider": "ollama",
        "size": "1B",
        "description": "Rápido local, menor calidad",
    },
    {
        "id": "qwen2.5-coder:14b",
        "name": "Qwen 2.5 Coder 14B",
        "provider": "ollama",
        "size": "14B",
        "description": "Potente local, puede ser lento en CPU",
    },
]

GEMINI_MODELS = [
    {
        "id": os.getenv("GEMINI_DEFAULT_MODEL", "gemini-3.5-flash"),
        "name": "Gemini Flash",
        "provider": "gemini",
        "size": "Cloud",
        "description": "Modelo de Google mediante Gemini API",
    },
]


class HFProvider:

    def __init__(self, token=None):
        self.token = token or os.getenv("HF_API_TOKEN", "")
        self.api_url = "https://router.huggingface.co/v1/chat/completions"

    def chat(self, model_id, messages):
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": model_id,
            "messages": messages,
            "max_tokens": 512,
            "temperature": 0.3,
            "stream": False,
        }
        resp = requests.post(
            self.api_url,
            headers=headers,
            json=payload,
            timeout=120,
        )
        if not resp.ok:
            # Preserve Hugging Face's diagnostic body so the UI/logs reveal
            # whether the model, provider, or request parameters were rejected.
            try:
                error_detail = resp.json()
            except ValueError:
                error_detail = resp.text[:1500]
            logging.error(
                "Hugging Face chat request failed: status=%s model=%s response=%s",
                resp.status_code,
                model_id,
                error_detail,
            )
            raise RuntimeError(
                f"Hugging Face rechazó la solicitud (HTTP {resp.status_code}) "
                f"para el modelo '{model_id}': {error_detail}"
            )

        result = resp.json()
        try:
            content = result["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            logging.error("Respuesta inesperada de Hugging Face: %s", result)
            raise RuntimeError(
                f"Hugging Face devolvió una respuesta inesperada para '{model_id}'."
            ) from exc
        return {"message": {"content": content}}


class OllamaProvider:

    def chat(self, model_id, messages):
        return ollama.chat(model=model_id, messages=messages)


class GeminiProvider:

    RETRYABLE_STATUS_CODES = {429, 500, 502, 503, 504}
    MAX_ATTEMPTS = 3

    def __init__(self, api_key=None):
        self.api_key = api_key or os.getenv("GEMINI_API_KEY", "")
        self.api_url = "https://generativelanguage.googleapis.com/v1beta/models"

    @staticmethod
    def _max_output_tokens():
        """Deja margen para los tokens de razonamiento de los modelos Flash recientes."""
        try:
            value = int(os.getenv("GEMINI_MAX_OUTPUT_TOKENS", "2048"))
        except (TypeError, ValueError):
            return 2048
        return value if value >= 256 else 2048

    def chat(self, model_id, messages):
        if not self.api_key:
            raise RuntimeError("Gemini API no está configurada. Define GEMINI_API_KEY en el backend.")

        contents = []
        system_instruction = None
        for message in messages:
            role = message.get("role", "user")
            content = str(message.get("content", ""))
            if role == "system":
                system_instruction = {"parts": [{"text": content}]}
                continue
            contents.append({
                "role": "model" if role == "assistant" else "user",
                "parts": [{"text": content}],
            })

        if not contents:
            raise RuntimeError("Gemini necesita al menos un mensaje de usuario.")

        payload = {
            "contents": contents,
            "generationConfig": {
                "temperature": 0.3,
                "maxOutputTokens": self._max_output_tokens(),
            },
        }
        if system_instruction:
            payload["systemInstruction"] = system_instruction

        url = f"{self.api_url}/{model_id}:generateContent"
        for attempt in range(self.MAX_ATTEMPTS):
            try:
                response = requests.post(
                    url,
                    headers={
                        "x-goog-api-key": self.api_key,
                        "Content-Type": "application/json",
                    },
                    json=payload,
                    timeout=(15, 120),
                )
            except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as exc:
                logging.warning(
                    "Gemini connection attempt %s/%s failed for model %s: %s",
                    attempt + 1, self.MAX_ATTEMPTS, model_id, exc,
                )
                # Un timeout de lectura no se reintenta: el backend prefiere
                # responder con el resumen determinista antes que dejar la
                # consulta en "running" durante varios minutos.
                raise RuntimeError(
                    "Gemini no respondió dentro del tiempo máximo permitido. "
                    "Se usará el resumen calculado del dataset."
                ) from exc

            if response.status_code in self.RETRYABLE_STATUS_CODES:
                try:
                    detail = response.json()
                except ValueError:
                    detail = response.text[:1500]
                logging.warning(
                    "Gemini temporal error: status=%s model=%s attempt=%s/%s response=%s",
                    response.status_code, model_id, attempt + 1, self.MAX_ATTEMPTS, detail,
                )
                if attempt + 1 >= self.MAX_ATTEMPTS:
                    raise RuntimeError(
                        f"Gemini no está disponible temporalmente (HTTP {response.status_code}) "
                        f"después de {self.MAX_ATTEMPTS} intentos: {detail}"
                    )
                import time
                time.sleep(2 ** attempt)
                continue

            if not response.ok:
                try:
                    detail = response.json()
                except ValueError:
                    detail = response.text[:1500]
                logging.error(
                    "Gemini chat request failed: status=%s model=%s response=%s",
                    response.status_code, model_id, detail,
                )
                raise RuntimeError(
                    f"Gemini rechazó la solicitud (HTTP {response.status_code}) "
                    f"para el modelo '{model_id}': {detail}"
                )

            result = response.json()
            try:
                candidate = result["candidates"][0]
                parts = candidate["content"]["parts"]
                content = "".join(part.get("text", "") for part in parts)
            except (KeyError, IndexError, TypeError) as exc:
                logging.error("Respuesta inesperada de Gemini: %s", result)
                raise RuntimeError(f"Gemini devolvió una respuesta inesperada para '{model_id}'.") from exc
            if candidate.get("finishReason") == "MAX_TOKENS":
                logging.warning(
                    "Gemini alcanzó el límite de tokens para %s; la respuesta puede estar incompleta.",
                    model_id,
                )

            return {"message": {"content": content}}

        raise RuntimeError("Gemini no pudo completar la solicitud.")


class LLMService:

    def __init__(self):
        self.hf = HFProvider()
        self.ollama = OllamaProvider()
        self.gemini = GeminiProvider()
        self._ollama_cache = (0.0, False)

    def _ollama_available(self):
        """Comprueba si Ollama responde; evita anunciar modelos locales inexistentes."""
        flag = os.getenv("OLLAMA_ENABLED", "").strip().lower()
        if flag in {"1", "true", "yes", "on"}:
            return True
        if flag in {"0", "false", "no", "off"}:
            return False
        now = time.monotonic()
        cached_at, cached_value = self._ollama_cache
        try:
            ttl = float(os.getenv("OLLAMA_AVAILABILITY_CACHE_SECONDS", "30"))
        except ValueError:
            ttl = 30.0
        if cached_at and now - cached_at < ttl:
            return cached_value
        host = (os.getenv("OLLAMA_HOST") or "http://127.0.0.1:11434").strip()
        if "://" not in host:
            host = "http://" + host
        parsed = urlparse(host)
        hostname = parsed.hostname or "127.0.0.1"
        port = parsed.port or (443 if parsed.scheme == "https" else 11434)
        try:
            timeout = float(os.getenv("OLLAMA_PROBE_TIMEOUT_SECONDS", "0.3"))
        except ValueError:
            timeout = 0.3
        available = False
        try:
            with socket.create_connection((hostname, port), timeout=timeout):
                available = True
        except OSError:
            available = False
        self._ollama_cache = (now, available)
        return available

    def get_available_models(self):
        """Solo expone proveedores realmente configurados/disponibles."""
        return {
            "hf": list(HF_MODELS) if self.hf.token else [],
            "ollama": list(OLLAMA_MODELS) if self._ollama_available() else [],
            "gemini": list(GEMINI_MODELS) if self.gemini.api_key else [],
        }

    def is_model_available(self, model_id):
        if not isinstance(model_id, str) or not model_id.strip():
            return False
        return model_id == self.get_default_model() or any(
            model["id"] == model_id
            for provider_models in self.get_available_models().values()
            for model in provider_models
        )

    def get_default_model(self):
        if self.gemini.api_key:
            return os.getenv("GEMINI_DEFAULT_MODEL", GEMINI_MODELS[0]["id"])
        if self.hf.token:
            return os.getenv("HF_DEFAULT_MODEL", "google/gemma-3-4b-it")
        if self._ollama_available():
            return os.getenv("OLLAMA_DEFAULT_MODEL", "gemma3:1b")
        return None

    def _resolve_provider(self, model_id):
        for m in HF_MODELS:
            if m["id"] == model_id:
                return "hf"
        for m in OLLAMA_MODELS:
            if m["id"] == model_id:
                return "ollama"
        for m in self.get_available_models()["gemini"]:
            if m["id"] == model_id:
                return "gemini"
        # Permite conservar modelos predeterminados personalizados configurados por entorno.
        if model_id == self.get_default_model():
            if model_id.startswith("gemini-") and self.gemini.api_key:
                return "gemini"
            return "hf" if "/" in model_id else "ollama"
        raise ValueError(f"Modelo no disponible o no configurado: {model_id}")

    def chat(self, model_id, messages):
        provider = self._resolve_provider(model_id)
        if provider == "hf":
            return self.hf.chat(model_id, messages)
        if provider == "gemini":
            return self.gemini.chat(model_id, messages)
        return self.ollama.chat(model_id, messages)

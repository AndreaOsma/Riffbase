# Studio API (Flask + Gunicorn). Canonical build context: backend/
FROM python:3.12-slim-bookworm

WORKDIR /app

COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

ARG INSTALL_TRANSCRIPTION=1
COPY requirements-transcription.txt ./requirements-transcription.txt
RUN if [ "$INSTALL_TRANSCRIPTION" = "1" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends ffmpeg \
      && rm -rf /var/lib/apt/lists/* \
      && pip install --no-cache-dir -r requirements-transcription.txt \
      && pip install --no-cache-dir --no-deps basic-pitch==0.4.0; \
    fi

COPY . .

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    STUDIO_DB_PATH=/data/studio.db

EXPOSE 8080

# init_db() runs on import (see app.py)
CMD ["gunicorn", "--bind", "0.0.0.0:8080", "--workers", "2", "--threads", "4", "--timeout", "120", "app:app"]

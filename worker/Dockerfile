FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY entrypoint.sh .
RUN chmod +x entrypoint.sh && useradd -m -u 1000 worker && mkdir -p /models && chown worker /models /srv

USER worker
# HF_HUB_DISABLE_XET: der neue Xet-Download von Hugging Face bleibt in Containern oft hängen,
# der klassische HTTP-Download ist zuverlässig. Timeout, damit ein Hänger als Fehler sichtbar wird.
ENV PYTHONUNBUFFERED=1 \
    HF_HOME=/models \
    HF_HUB_DISABLE_XET=1 \
    HF_HUB_DOWNLOAD_TIMEOUT=60 \
    HF_HUB_DISABLE_TELEMETRY=1 \
    PATH="/home/worker/.local/bin:${PATH}"

HEALTHCHECK --interval=60s --timeout=5s --start-period=120s \
  CMD python -c "import os,sys,time; sys.exit(0 if time.time()-os.path.getmtime('/tmp/worker-heartbeat')<600 else 1)"

ENTRYPOINT ["./entrypoint.sh"]
CMD ["python", "-m", "app.main"]

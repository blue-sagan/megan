FROM python:3.12-slim

ARG OPENJARVIS_COMMIT=bffb8bbc1cfc7496887df7485c36c2f089e22411
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/opt/openjarvis/src:/app \
    PORT=8080 \
    SSL_CERT_FILE=/etc/cloudflare/certs/cloudflare-containers-ca.crt

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && git init /opt/openjarvis \
    && git -C /opt/openjarvis remote add origin https://github.com/open-jarvis/OpenJarvis.git \
    && git -C /opt/openjarvis fetch --depth=1 origin "${OPENJARVIS_COMMIT}" \
    && git -C /opt/openjarvis checkout --detach FETCH_HEAD

RUN pip install --no-cache-dir "httpx==0.28.1"

WORKDIR /app
COPY openjarvis/server.py /app/server.py
COPY openjarvis/test_server.py /app/test_server.py

# Validate the pinned upstream imports and Megan's adapter during the image build.
RUN python -m unittest -v test_server

EXPOSE 8080
USER 65532:65532
CMD ["python", "/app/server.py"]

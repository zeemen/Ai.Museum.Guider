# Build records must retain the resolved base-image digest; deployment requires an immutable application digest.
ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/services/museum-agent:/app/services/museum-context:/app/services/museum-knowledge:/app/services/museum-tool-gateway:/app/services/museum-cms:/app/services/museum-ops:/app/services/museum-realtime
WORKDIR /app
COPY infra/requirements.lock /tmp/requirements.lock
RUN pip install --no-cache-dir -r /tmp/requirements.lock && useradd --uid 10001 --create-home museum
COPY services /app/services
COPY contracts /app/contracts
COPY config /app/config
COPY pyproject.toml /app/pyproject.toml
USER 10001:10001
CMD ["python", "-m", "museum_agent"]

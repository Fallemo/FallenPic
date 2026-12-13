FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends build-essential libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir numpy==1.26.4 onnxruntime==1.18.1 opencv-python-headless==4.9.0.80 insightface==0.7.3
WORKDIR /app
COPY worker.py .
CMD ["nice", "-n", "19", "python", "-u", "worker.py"]

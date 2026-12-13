FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir numpy==1.26.4 onnxruntime==1.18.1 opencv-python-headless==4.9.0.80 tokenizers
WORKDIR /app
COPY worker.py .
CMD ["nice", "-n", "19", "python", "-u", "worker.py"]

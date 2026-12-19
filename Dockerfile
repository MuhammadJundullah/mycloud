FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=7860
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd -m -u 1000 cloud
COPY *.py ./
COPY static ./static
USER cloud
EXPOSE 7860
CMD ["python","main.py"]

#!/bin/bash
# ================================================
# LPR System - Kubernetes Deployment Script
# ================================================
# Buildează imaginile în Docker-ul Minikube și
# deployază totul în Kubernetes.
# AI server-ul rulează separat pe host cu GPU.
# ================================================

set -e

echo "🚀 Deploying LPR System to Kubernetes..."
echo ""

# ── Verificări ──────────────────────────────────
if ! command -v kubectl &> /dev/null; then
    echo "❌ kubectl not found."
    exit 1
fi

if ! command -v minikube &> /dev/null; then
    echo "❌ minikube not found."
    exit 1
fi

if ! kubectl cluster-info &> /dev/null; then
    echo "❌ Cannot connect to Kubernetes cluster."
    exit 1
fi

echo "✅ Connected to Kubernetes cluster"
echo ""

# ── Build imagini în Docker-ul Minikube ─────────
echo "🔧 Configurez Docker să folosească Minikube..."
eval $(minikube docker-env)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

echo "🏗️  Building lpr-signaling..."
docker build -t bogdy03/lpr-signaling:latest "$ROOT_DIR/lpr-signaling"

echo "🏗️  Building lpr-frontend..."
docker build -t bogdy03/lpr-frontend:latest "$ROOT_DIR/lpr-frontend"

echo "✅ Imagini buildate în Docker-ul Minikube"
echo ""

# ── Deploy K8s resources ────────────────────────
echo "📦 Creating namespace..."
kubectl apply -f 00-namespace.yaml

echo "📦 Creating ConfigMap..."
kubectl apply -f 01-configmap.yaml

echo "🔐 Creating Secrets..."
kubectl apply -f 02-secrets.yaml

echo "🗄️  Deploying PostgreSQL..."
kubectl apply -f 03-postgres.yaml

echo "⏳ Waiting for PostgreSQL to be ready..."
kubectl wait --for=condition=ready pod -l app=postgres -n lpr-system --timeout=120s

echo "🖥️  Deploying Signaling Server..."
kubectl apply -f 04-signaling-server.yaml

echo "♻️  Restarting Signaling pods (pick up new image)..."
kubectl rollout restart deployment/signaling-server -n lpr-system

echo "⏳ Waiting for Signaling Server to be ready..."
kubectl wait --for=condition=ready pod -l app=signaling-server -n lpr-system --timeout=120s

echo "🌐 Deploying Frontend..."
kubectl apply -f 05-frontend.yaml

echo "♻️  Restarting Frontend pods (pick up new image)..."
kubectl rollout restart deployment/lpr-frontend -n lpr-system

echo "⏳ Waiting for Frontend to be ready..."
kubectl wait --for=condition=ready pod -l app=lpr-frontend -n lpr-system --timeout=120s

echo "🔗 Creating Ingress..."
kubectl apply -f 06-ingress.yaml

# Revenim la Docker-ul host (nu Minikube)
eval $(minikube docker-env -u)

echo ""
echo "================================================"
echo "✅ LPR System deployed successfully!"
echo "================================================"
echo ""
echo "📊 Status:"
echo "   kubectl get pods -n lpr-system"
echo ""
echo "🔧 Port forward:"
echo "   kubectl port-forward svc/frontend-service 3000:80 -n lpr-system &"
echo "   kubectl port-forward svc/signaling-service 8080:8080 -n lpr-system &"
echo "   ssh -L 8001:localhost:8001 bogdan.gruia@10.13.0.102  # LPSR API"
echo ""
echo "📝 Logs:"
echo "   kubectl logs -f deployment/signaling-server -n lpr-system"
echo "   kubectl logs -f deployment/lpr-frontend -n lpr-system"
echo ""

#!/bin/bash
# ================================================
# LPR System - Kubernetes Deployment Script
# ================================================

set -e

echo "🚀 Deploying LPR System to Kubernetes..."
echo ""

# Check kubectl
if ! command -v kubectl &> /dev/null; then
    echo "❌ kubectl not found. Please install kubectl first."
    exit 1
fi

# Check cluster connection
if ! kubectl cluster-info &> /dev/null; then
    echo "❌ Cannot connect to Kubernetes cluster."
    echo "   Make sure your kubeconfig is set correctly."
    exit 1
fi

echo "✅ Connected to Kubernetes cluster"
echo ""

# Deploy in order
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

echo "⏳ Waiting for Signaling Server to be ready..."
kubectl wait --for=condition=ready pod -l app=signaling-server -n lpr-system --timeout=120s

echo "🌐 Deploying Frontend..."
kubectl apply -f 05-frontend.yaml

echo "⏳ Waiting for Frontend to be ready..."
kubectl wait --for=condition=ready pod -l app=lpr-frontend -n lpr-system --timeout=120s

echo "🤖 Deploying AI Server..."
kubectl apply -f 07-ai-server.yaml

echo "⏳ Waiting for AI Server to be ready..."
kubectl wait --for=condition=ready pod -l app=ai-server -n lpr-system --timeout=180s

echo "🔗 Creating Ingress..."
kubectl apply -f 06-ingress.yaml

echo ""
echo "================================================"
echo "✅ LPR System deployed successfully!"
echo "================================================"
echo ""
echo "📊 Check status:"
echo "   kubectl get pods -n lpr-system"
echo "   kubectl get svc -n lpr-system"
echo ""
echo "📝 View logs:"
echo "   kubectl logs -f deployment/signaling-server -n lpr-system"
echo "   kubectl logs -f deployment/lpr-frontend -n lpr-system"
echo "   kubectl logs -f deployment/ai-server -n lpr-system"
echo "   kubectl logs -f deployment/postgres -n lpr-system"
echo ""
echo "🔧 Port forward (local access):"
echo "   kubectl port-forward svc/frontend-service 3000:80 -n lpr-system"
echo "   kubectl port-forward svc/signaling-service 8080:8080 -n lpr-system"
echo ""

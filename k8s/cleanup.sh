#!/bin/bash
# ================================================
# LPR System - Kubernetes Cleanup Script
# ================================================

set -e

echo "🗑️  Removing LPR System from Kubernetes..."
echo ""

read -p "Are you sure you want to delete all LPR resources? (y/N) " -n 1 -r
echo
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "Cancelled."
    exit 0
fi

echo "Deleting Ingress..."
kubectl delete -f 06-ingress.yaml --ignore-not-found=true

echo "Deleting Frontend..."
kubectl delete -f 05-frontend.yaml --ignore-not-found=true

echo "Deleting Signaling Server..."
kubectl delete -f 04-signaling-server.yaml --ignore-not-found=true

echo "Deleting PostgreSQL..."
kubectl delete -f 03-postgres.yaml --ignore-not-found=true

echo "Deleting Secrets..."
kubectl delete -f 02-secrets.yaml --ignore-not-found=true

echo "Deleting ConfigMap..."
kubectl delete -f 01-configmap.yaml --ignore-not-found=true

read -p "Delete namespace and PVC (data will be lost)? (y/N) " -n 1 -r
echo
if [[ $REPLY =~ ^[Yy]$ ]]; then
    echo "Deleting namespace..."
    kubectl delete -f 00-namespace.yaml --ignore-not-found=true
fi

echo ""
echo "✅ LPR System removed from Kubernetes."

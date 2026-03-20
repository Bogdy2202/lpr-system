"use client";
import React, { useState, useEffect } from 'react';

export default function AnimatedBackground() {
  const [particles, setParticles] = useState<any[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const newParticles = Array.from({ length: 50 }).map((_, i) => ({
      id: i.toString(),
      left: `${Math.random() * 100}%`,
      top: `${Math.random() * 100}%`,
      width: `${Math.random() * 2 + 1}px`,
      height: `${Math.random() * 2 + 1}px`,
      color: Math.random() > 0.5 ? '#93c5fd' : '#ffffff',
      animationDelay: `${Math.random() * 10}s`,
      animationDuration: `${Math.random() * 5 + 5}s`,
    }));
    const newLines = Array.from({ length: 5 }).map((_, i) => ({
      id: `line-${i}`,
      top: `${20 + i * 15}%`,
      animationDelay: `${i * 2}s`,
    }));
    setParticles([...newParticles, ...newLines]);
    setIsLoaded(true);
  }, []);

  if (!isLoaded) {
    return null;
  }

  return (
    <div className="absolute inset-0 -z-10 bg-black overflow-hidden">
      <div className="absolute inset-0">
        {particles.map((particle) => {
          if (typeof particle.id === 'string' && particle.id.startsWith('line-')) {
            return (
              <div
                key={particle.id}
                className="absolute w-full h-px bg-blue-400/50 animate-line"
                style={{
                  top: particle.top,
                  animationDelay: particle.animationDelay,
                }}
              />
            );
          }
          return (
            <div
              key={particle.id}
              className="absolute animate-particle"
              style={{
                left: particle.left,
                top: particle.top,
                width: particle.width,
                height: particle.height,
                background: particle.color,
                animationDelay: particle.animationDelay,
                animationDuration: particle.animationDuration,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}
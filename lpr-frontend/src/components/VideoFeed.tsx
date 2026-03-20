'use client';
import React from 'react';

interface VideoFeedProps {
  url: string;
}

export default function VideoFeed({ url }: VideoFeedProps) {
  // Generăm ID-ul doar pe client → nu mai e hydration error
  const [randomId] = React.useState(() => Math.floor(Math.random() * 1000));

  return (
    <div className="bg-black/70 backdrop-blur-md p-4 rounded-xl shadow-[0_0_15px_rgba(59,130,246,0.2)] border border-blue-600/20">
      <video
        src={url}
        controls
        className="w-full h-64 object-cover rounded-lg"
        autoPlay
        muted
        loop
      >
        Your browser does not support the video tag.
      </video>
      <p className="text-center text-gray-300 mt-2">Camera Feed {randomId}</p>
    </div>
  );
}
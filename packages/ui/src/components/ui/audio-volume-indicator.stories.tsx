import type { Meta, StoryObj } from '@storybook/react';
import * as React from 'react';
import { useState, useEffect } from 'react';
import { AudioVolumeIndicator } from './audio-volume-indicator';

const meta = {
  title: 'Audio / VolumeIndicator',
  component: AudioVolumeIndicator,
  parameters: {
    layout: 'centered',
  },
  tags: ['autodocs'],
} satisfies Meta<typeof AudioVolumeIndicator>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Static: Story = {
  args: {
    volume: 0.6,
    visible: true,
  },
};

export const Silent: Story = {
  args: {
    volume: 0,
    visible: true,
  },
};

export const Loud: Story = {
  args: {
    volume: 1,
    visible: true,
  },
};

export const Animated = () => {
  const [volume, setVolume] = useState(0);

  useEffect(() => {
    let t = 0;
    const interval = setInterval(() => {
      t += 0.02;
      // Simulate realistic voice activity: consonants and vowels
      const voicePattern = (Math.sin(t * 0.6) + Math.sin(t * 1.3)) / 2;
      const base = (voicePattern + 1) / 2;
      const micNoise = Math.random() * 0.2;
      setVolume(Math.max(0, Math.min(1, base + micNoise * 0.15)));
    }, 16); // 60fps
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <AudioVolumeIndicator volume={volume} />
        <span className="text-sm text-muted-foreground">
          Volume: {(volume * 100).toFixed(0)}%
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Simulates realistic voice activity with dynamic waveform.
      </p>
    </div>
  );
};

export const Hidden: Story = {
  args: {
    volume: 0.6,
    visible: false,
  },
};

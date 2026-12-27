'use client';

import * as React from 'react';
interface ThemedLogoProps {
  lightSrc?: string;
  darkSrc?: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  priority?: boolean;
}

export function ThemedLogo({
  lightSrc = '/headways-logo-dark.png',
  darkSrc = '/headways-logo.png',
  alt,
  width,
  height,
  className = '',
  priority = false,
}: ThemedLogoProps) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={darkSrc}
        alt={alt}
        width={width}
        height={height}
        className={`hidden dark:block ${className}`}
        {...(priority ? { fetchPriority: 'high' } : {})}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={lightSrc}
        alt={alt}
        width={width}
        height={height}
        className={`block dark:hidden ${className}`}
        {...(priority ? { fetchPriority: 'high' } : {})}
      />
    </>
  );
}

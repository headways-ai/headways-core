import { NextResponse } from 'next/server';
import { buildSearchRecords } from '@/lib/search/records';

/** Serve the search index built from the content bundled at build time. */
export function GET() {
  return NextResponse.json(buildSearchRecords(), {
    headers: { 'Cache-Control': 'public, max-age=300' },
  });
}

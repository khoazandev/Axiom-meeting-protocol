import { NextResponse } from 'next/server';

/**
 * Override Next.js dev server's Linux container `/app` workspace path response
 * so Chrome DevTools on Windows does not log `Can't add file system: <illegal path>`.
 */
export async function GET() {
  return NextResponse.json({});
}

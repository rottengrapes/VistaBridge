// ============================================================================
// Logout API Route (/api/auth/logout)
//
// Terminates the user's active session:
// 1. Sends a logout request to GeoServer to destroy the backend Spring session
// 2. Deletes all authentication cookies (`refresh_token`, `geoserver_auth`,
//    `geoserver_url`, and `GEOSERVER_JSESSIONID`)
// ============================================================================

import { NextResponse } from 'next/server';
import { resolveInternalGeoServerUrl } from '@/lib/geoserver';

export async function POST(request: Request) {
  try {
    const cookiesHeader = request.headers.get('cookie') || '';
    const cookieMatch = cookiesHeader.match(/geoserver_url=([^;]+)/);
    const geoserverUrl = cookieMatch ? decodeURIComponent(cookieMatch[1]) : (process.env.NEXT_PUBLIC_GEOSERVER_URL || 'http://localhost:8080/geoserver');
    const cleanUrl = resolveInternalGeoServerUrl(geoserverUrl).replace(/\/+$/, '');

    let clientCookies = cookiesHeader;
    if (clientCookies.includes('GEOSERVER_JSESSIONID=')) {
      clientCookies = clientCookies.replace(/GEOSERVER_JSESSIONID=/g, 'JSESSIONID=');
    }

    try {
      await fetch(`${cleanUrl}/logout`, {
        method: 'GET',
        headers: {
          'Cookie': clientCookies,
        },
        signal: AbortSignal.timeout(1500),
      });
    } catch (err) {
      console.error('GeoServer session logout failed:', err);
    }

    const isProduction = process.env.NODE_ENV === 'production';
    const proto = request.headers.get('x-forwarded-proto');
    const isHttps = proto === 'https' || request.url.startsWith('https://');
    const secureAttr = (isProduction || isHttps) ? '; Secure' : '';

    const res = NextResponse.json(
      { success: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );

    // Use res.headers.append('Set-Cookie', ...) instead of res.cookies.set(...) because
    // NextResponse.cookies is a Map keyed by cookie name — calling cookies.set twice for the
    // same cookie name with different paths (e.g. '/api/auth/token' and '/') overwrites the first!
    // Keeping the list minimal (7 headers, ~600 bytes) also stays well within Nginx's header buffer.
    const cookiesToClear: Array<{ name: string; path: string; httpOnly?: boolean }> = [
      { name: 'refresh_token', path: '/api/auth/token', httpOnly: true },
      { name: 'refresh_token', path: '/', httpOnly: true },
      { name: 'geoserver_auth', path: '/', httpOnly: true },
      { name: 'geoserver_username', path: '/' },
      { name: 'geoserver_url', path: '/' },
      { name: 'GEOSERVER_JSESSIONID', path: '/' },
      { name: 'JSESSIONID', path: '/' },
    ];

    for (const { name, path, httpOnly } of cookiesToClear) {
      const httpOnlyAttr = httpOnly ? '; HttpOnly' : '';
      res.headers.append(
        'Set-Cookie',
        `${name}=; Path=${path}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${httpOnlyAttr}; SameSite=Lax${secureAttr}`
      );
    }

    return res;
  } catch (error) {
    return NextResponse.json({ success: false }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return POST(request);
}

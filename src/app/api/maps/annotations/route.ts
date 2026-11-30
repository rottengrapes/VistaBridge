// ============================================================================
// Map Annotations API Route (/api/maps/annotations)
//
// Users can draw custom markers, text notes, and shapes directly on the map.
// This route saves and retrieves those annotations in SQLite so they persist
// when the user re-opens their map workspace.
//
// Methods:
// - GET: Retrieves all annotations linked to a given map_id
// - POST: Saves a new user-drawn annotation (pin, text, or polygon markup)
// ============================================================================

import { NextResponse } from 'next/server';
import { pool, initDb } from '@/lib/db';

let dbInitialized = false;
async function ensureDb() {
  if (!dbInitialized) {
    await initDb();
    dbInitialized = true;
  }
}

export async function GET(request: Request) {
  try {
    await ensureDb();
    const { searchParams } = new URL(request.url);
    const mapId = searchParams.get('map_id');

    if (!mapId || mapId === 'quick-map') {
      return NextResponse.json([]);
    }

    const mapCheck = await pool.query('SELECT id FROM map_workspaces WHERE id = $1 OR LOWER(slug) = LOWER($1)', [mapId]);
    const resolvedMapId = mapCheck.rows.length > 0 ? mapCheck.rows[0].id : mapId;

    const result = await pool.query(
      'SELECT id, map_id, geometry, label, type, created_at FROM map_annotations WHERE map_id = $1 ORDER BY created_at ASC',
      [resolvedMapId]
    );

    // Map database keys to frontend keys if needed (map_id -> map)
    const annotations = result.rows.map(row => ({
      id: row.id,
      map: row.map_id,
      geometry: row.geometry,
      label: row.label,
      type: row.type,
      created_at: row.created_at,
    }));

    return NextResponse.json(annotations);
  } catch (err) {
    console.error('Failed to get map annotations:', err);
    return NextResponse.json(
      { detail: 'Internal server error retrieving annotations.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    await ensureDb();
    const body = await request.json();
    const { id, map, geometry, label, type } = body;

    if (!id || !map || !geometry || !type) {
      return NextResponse.json(
        { detail: 'Missing required fields: id, map, geometry, type.' },
        { status: 400 }
      );
    }

    if (map === 'quick-map') {
      return NextResponse.json({ success: true, ephemeral: true }, { status: 200 });
    }

    const mapCheck = await pool.query('SELECT id FROM map_workspaces WHERE id = $1 OR LOWER(slug) = LOWER($1)', [map]);
    const resolvedMapId = mapCheck.rows.length > 0 ? mapCheck.rows[0].id : map;

    // Insert or update on conflict
    await pool.query(
      `INSERT INTO map_annotations (id, map_id, geometry, label, type)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) 
       DO UPDATE SET geometry = $3, label = $4, type = $5`,
      [id, resolvedMapId, JSON.stringify(geometry), label || '', type]
    );

    return NextResponse.json({ success: true }, { status: 201 });
  } catch (err) {
    console.error('Failed to save map annotation:', err);
    return NextResponse.json(
      { detail: 'Internal server error saving annotation.' },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    await ensureDb();
    const body = await request.json();
    const { mapId, activeIds } = body;

    if (!mapId) {
      return NextResponse.json(
        { detail: 'mapId is required.' },
        { status: 400 }
      );
    }

    if (mapId === 'quick-map') {
      return NextResponse.json({ success: true, ephemeral: true });
    }

    const mapCheck = await pool.query(
      'SELECT id FROM map_workspaces WHERE id = $1 OR LOWER(slug) = LOWER($1)',
      [mapId]
    );
    const resolvedMapId = mapCheck.rows.length > 0 ? mapCheck.rows[0].id : mapId;

    if (!Array.isArray(activeIds) || activeIds.length === 0) {
      // Reconcile: all annotations were removed
      await pool.query(
        'DELETE FROM map_annotations WHERE map_id = $1 OR map_id = $2',
        [resolvedMapId, mapId]
      );
    } else {
      // Reconcile: delete any annotations belonging to this workspace that are not in activeIds
      const placeholders = activeIds.map((_, i) => `$${i + 3}`).join(', ');
      await pool.query(
        `DELETE FROM map_annotations 
         WHERE (map_id = $1 OR map_id = $2) AND id NOT IN (${placeholders})`,
        [resolvedMapId, mapId, ...activeIds]
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Failed to reconcile map annotations:', err);
    return NextResponse.json(
      { detail: 'Internal server error reconciling annotations.' },
      { status: 500 }
    );
  }
}

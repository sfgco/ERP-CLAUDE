import { post } from '@/lib/api';
import type { AttendanceDayRow, PunchRow } from '../hr/_attendance';

/**
 * The punch [HR §3.4 ثالثاً], shared by the attendance tab and the home page's quick action (DECISIONS §40 Q17). The
 * location is read only when a button is pressed (the spec's privacy note) and the server stamps the time.
 */
export interface Verdict {
  reason: 'ok' | 'outside' | 'no_location' | 'inaccurate' | 'no_site';
  siteName?: string;
  distanceM?: number;
  radiusM?: number;
  within: boolean | null;
}
export type Geo = { lat: number; lng: number; accuracyM?: number };
export type PunchResult = { punch: PunchRow; day: AttendanceDayRow; verdict: Verdict; duplicate: boolean };

export function readLocation(): Promise<{ location?: Geo; error?: 'denied' | 'unavailable' | 'timeout' }> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve({ error: 'unavailable' });
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          location: {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyM: Math.round(pos.coords.accuracy),
          },
        }),
      (err) => resolve({ error: err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable' }),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  });
}
export const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Sends one punch with the location just read (or the reason it could not be read). */
export const sendPunch = (type: 'in' | 'out', loc: { location?: Geo; error?: string }) =>
  post<PunchResult>('/hr/attendance/me/punch', {
    type,
    location: loc.location ?? null,
    locationError: loc.error,
    idempotencyKey: newKey(),
    source: /Mobi|Android/i.test(navigator.userAgent) ? 'mobile' : 'web',
  });

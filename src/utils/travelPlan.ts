/**
 * When to leave for a match.
 *
 * THE OWNER'S CORRECTION IS WHAT MAKES THIS CORRECT. A departure time is not
 * kick-off minus the drive: you have to BE at the ground a fixed time before
 * kick-off, for warm-up, the lineup and changing. So it is
 *
 *     departure = kickoff - arrivalBuffer - travelTime
 *
 * Omit the buffer and you produce a time that is confidently and uselessly
 * late, which is worse than showing nothing.
 *
 * NO ROUTING API, DELIBERATELY. Checked 2026-09-17: the OSRM demo server is
 * "not intended for production use", capped at one request per second, and may
 * be withdrawn "at any time and without giving a reason"; the Valhalla/FOSSGIS
 * demo carries the same fair-use terms. A shipped product cannot lean on
 * either. So the distance is a haversine between two points - exact, offline,
 * nobody's terms - and the time is derived from it.
 *
 * AND THE DERIVED TIME IS AN ESTIMATE, SAID PLAINLY. Straight-line distance
 * times a detour factor, over speeds assumed per stretch of the drive (see
 * SPEED_TIERS), is a guess about roads it has never seen. It is useful and
 * it must never be dressed as a promise; callers carry `isEstimate` for
 * exactly that reason. A time the coach has confirmed
 * from actually driving it replaces the guess and is not an estimate at all.
 *
 * @module travelPlan
 */

/** Mean radius of the Earth in kilometres. */
const EARTH_RADIUS_KM = 6371;

/**
 * Roads are longer than straight lines. 1.3 is the usual planning figure for
 * road networks and is about right for Finnish regional driving, where the lake
 * geography bends routes more than the flat-country average.
 */
const DETOUR_FACTOR = 1.3;

/**
 * Average speeds over successive stretches of the ROAD distance, in km/h - not
 * speed limits. A drive is slow at the ends (streets, junctions, finding the
 * car park) and fast in the middle (main roads), so one flat speed is wrong at
 * both ends: the old flat 60 km/h made 39 km as the crow flies (about 51 km of
 * road) 51 minutes when the map route said 36 (owner, real match, December
 * 2026).
 *
 *   first 5 km    40 km/h  town streets, junctions, parking
 *   5 - 20 km     70 km/h  regional roads, still some junctions
 *   beyond 20 km  90 km/h  main roads (80-100 limits, the odd village)
 *
 * Calibration, straight-line distance -> estimate (previous flat model):
 *   3 km -> 6 min (5) · 10 km -> 14 (13) · 39 km -> 41 (51; the owner's route,
 *   Google 36) · 80 km -> 76 (104) · 120 km -> 111 (156).
 * Deliberately a little slower than a route planner on the long end: a
 * departure that is a few minutes early is fine, one that is late is not.
 */
const SPEED_TIERS: ReadonlyArray<{ uptoRoadKm: number; kmh: number }> = [
  { uptoRoadKm: 5, kmh: 40 },
  { uptoRoadKm: 20, kmh: 70 },
  { uptoRoadKm: Infinity, kmh: 90 },
];

/**
 * Minutes to be AT the ground before kick-off: warm-up, the lineup, changing.
 * A DEFAULT, NOT A CONSTANT. Thirty minutes is the usual figure, but a cup tie
 * or a tournament may ask for an hour - so this is only the starting value, and
 * both the settings and an individual match can override it.
 */
export const DEFAULT_ARRIVAL_BUFFER_MINUTES = 30;

/** Below this, the drive is dominated by parking and walking, not distance. */
const MINIMUM_TRAVEL_MINUTES = 5;

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/**
 * Great-circle distance in kilometres. Exact, offline, and honest as long as
 * it is described as the crow flies.
 */
export function distanceKm(from: Coordinates, to: Coordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(to.latitude - from.latitude);
  const dLon = toRad(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Minutes of driving for a straight-line distance: the road distance (times
 * DETOUR_FACTOR) driven through SPEED_TIERS. Never less than the walk.
 * Separate from the coordinates so the calibration can be checked directly.
 */
export function estimateTravelMinutesForKm(straightLineKm: number): number {
  const roadKm = Math.max(0, straightLineKm) * DETOUR_FACTOR;
  let minutes = 0;
  let covered = 0;
  for (const { uptoRoadKm, kmh } of SPEED_TIERS) {
    const stretch = Math.min(roadKm, uptoRoadKm) - covered;
    if (stretch <= 0) break;
    minutes += (stretch / kmh) * 60;
    covered += stretch;
  }
  return Math.max(MINIMUM_TRAVEL_MINUTES, Math.round(minutes));
}

/** Minutes of driving, guessed from the distance. Never less than the walk. */
export function estimateTravelMinutes(from: Coordinates, to: Coordinates): number {
  return estimateTravelMinutesForKm(distanceKm(from, to));
}

export interface TravelPlan {
  /** "HH:MM" - when to set off. */
  departure: string;
  /** "HH:MM" - when to be at the ground. */
  arriveBy: string;
  travelMinutes: number;
  /** The buffer actually used, so the UI can show which figure is in force. */
  arrivalBufferMinutes: number;
  /** True when travelMinutes was guessed rather than confirmed by the coach. */
  isEstimate: boolean;
  /** As the crow flies, for anything that wants to show the distance. */
  distanceKm: number;
  /** The departure is the day BEFORE the match - a very long drive. */
  departsPreviousDay: boolean;
}

const toMinutes = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
};

const toClock = (minutes: number): string => {
  // Wrap into the day, so a departure before midnight reads as a time rather
  // than as a negative number.
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

/**
 * Work out when to leave, or null when anything needed is missing.
 *
 * RETURNS NULL RATHER THAN GUESSING. No kick-off time, no pinned venue, no
 * starting point - each of those makes the answer fiction, and a confident
 * wrong departure time is the one output nobody wants.
 *
 * @param kickoff "HH:MM"
 * @param confirmedTravelMinutes what the coach measured last time, if they have
 */
export function planDeparture(opts: {
  kickoff?: string | null;
  from?: Coordinates | null;
  to?: Coordinates | null;
  arrivalBufferMinutes: number;
  confirmedTravelMinutes?: number | null;
}): TravelPlan | null {
  const { kickoff, from, to, arrivalBufferMinutes, confirmedTravelMinutes } = opts;
  if (!kickoff) return null;
  const kickoffMinutes = toMinutes(kickoff);
  if (kickoffMinutes === null) return null;

  const confirmed =
    typeof confirmedTravelMinutes === 'number' && confirmedTravelMinutes >= 0
      ? Math.round(confirmedTravelMinutes)
      : null;

  // Without both ends there is no distance, and without a confirmed time there
  // is nothing to fall back on.
  if (!from || !to) {
    if (confirmed === null) return null;
  }

  const distance = from && to ? distanceKm(from, to) : 0;
  const travelMinutes = confirmed ?? estimateTravelMinutes(from as Coordinates, to as Coordinates);

  const buffer = Math.max(0, Math.round(arrivalBufferMinutes));
  const arriveByMinutes = kickoffMinutes - buffer;
  const departureMinutes = arriveByMinutes - travelMinutes;

  return {
    departure: toClock(departureMinutes),
    arriveBy: toClock(arriveByMinutes),
    travelMinutes,
    arrivalBufferMinutes: buffer,
    isEstimate: confirmed === null,
    distanceKm: Math.round(distance * 10) / 10,
    departsPreviousDay: departureMinutes < 0,
  };
}

export default planDeparture;

/**
 * The starting point as a measurable position, or null.
 *
 * A saved starting point always has a NAME - that is what the coach typed -
 * but only a PINNED one has coordinates, and only coordinates can be measured
 * from. Keeping the two apart is what lets the settings field hold a half-typed
 * name without the departure time quietly becoming fiction.
 */
export function asCoordinates(
  point?: { latitude?: number; longitude?: number } | null,
): Coordinates | null {
  if (typeof point?.latitude !== 'number' || typeof point?.longitude !== 'number') return null;
  return { latitude: point.latitude, longitude: point.longitude };
}

/**
 * A drive as a coach would say it: "2 t 12 min", not "132 min".
 *
 * Anything over an hour stops being countable in minutes - 132 has to be
 * divided in the head before it means anything, and the head is busy. Under an
 * hour, minutes are how people already talk, so the hours part is dropped
 * rather than shown as a zero.
 *
 * @param hour the localised hour abbreviation ("h", "t")
 */
export function formatDriveTime(minutes: number, hour: string): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} ${hour}` : `${h} ${hour} ${m} min`;
}

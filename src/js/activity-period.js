// Account activity aggregates only, never track identities. Calendar days use Krasnoyarsk.
const DAY = 86400000, OFFSET = 7 * 3600000;
export const activityDay = (at = Date.now()) => new Date(at + OFFSET).toISOString().slice(0, 10);
export const periodKeys = (count, at = Date.now()) => Array.from({length: count}, (_, i) => activityDay(at - i * DAY));
export function addInterval(days, field, seconds, end = Date.now()) {
  if (!(seconds > 0) || !Number.isFinite(seconds) || !Number.isFinite(end)) return;
  let from = end - seconds * 1000;
  while (from < end) {
    const key = activityDay(from);
    const next = Math.min(end, Date.parse(key + 'T00:00:00Z') + DAY - OFFSET);
    const d = days[key] ||= {};
    d[field] = (d[field] || 0) + (next - from) / 1000;
    from = next;
  }
}
const n = v => Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0;
export function periodTotals(days, keys) {
  const total = { active: 0, listened: 0, plays: 0, visitAt: 0, activeDays: 0, measuredDays: 0, days: 0 };
  for (const key of keys) {
    const v = days?.[key];
    if (!v) continue;
    const at = n(v.at ?? (typeof v === 'number' ? v : 0));
    total.visitAt = Math.max(total.visitAt, at);
    if (at) total.activeDays++;
    if (at || v.listened > 0 || v.plays > 0) total.days++;
    total.active += n(v.active);
    if (typeof v.listened === 'number' && typeof v.plays === 'number') {
      total.measuredDays++;
      total.listened += n(v.listened); total.plays += n(v.plays);
    }
  }
  return total;
}
export function mergeActivity(old, delta, keys) {
  const result = {};
  for (const k of keys) {
    const prior = old?.[k], add = delta[k];
    if (!prior && !add) continue;
    const v = typeof prior === 'number' ? {at:prior} : {...prior};
    if (add) {
      v.at = Math.max(n(v.at), n(add.at));
      v.active = Math.min(86400, n(v.active) + n(add.active));
      v.listened = Math.min(86400, n(v.listened) + n(add.listened));
      v.plays = n(v.plays) + n(add.plays);
    }
    result[k] = v;
  }
  return result;
}

// Count real media progress rather than an optimistic UI clock. Seek/resume resets the anchor.
export function createListeningMeter(){
  let anchor=null;
  return {
    reset(){anchor=null;},
    sample({key,position,now,rate,playing}){
      if(!playing||!Number.isFinite(position)||!Number.isFinite(now)||!(rate>0)){anchor=null;return 0;}
      if(!anchor||anchor.key!==key||anchor.rate!==rate||position<anchor.position){anchor={key,position,now,rate};return 0;}
      const media=(position-anchor.position)/rate,elapsed=(now-anchor.now)/1000;
      if(media<.015)return 0;
      anchor={key,position,now,rate};
      if(elapsed<=0||media>elapsed+1.5)return 0;
      return Math.min(90,elapsed,media);
    }
  };
}

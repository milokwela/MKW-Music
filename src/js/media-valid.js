// A clock belonging to a wake-up clip or a failed media element must never
// become the clock for a recording. Do not treat missing metadata as failure.
export function validRecordingDuration(actual, expected, full=true) {
  const d=Number(actual),e=Number(expected);
  if(!Number.isFinite(d)||d<=0)return true;
  if(!full)return true;
  if(e>=40&&Math.abs(d-30)<=1.5)return false;
  if(e>=15&&d<Math.max(5,e*.35))return false;
  if(e>=30&&d>e*1.65+8)return false;
  if(!e&&d<2)return false;
  return true;
}
export function isRecordingElement(binding, el, key) {
  if(!binding||binding.el!==el||binding.key!==key||el.loop)return false;
  const src=el.getAttribute?.('src')||el.src||'';
  return Boolean(src&&(src===binding.url||el.src===binding.url));
}

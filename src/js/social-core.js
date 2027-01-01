// Small deterministic helpers shared by UI, recording and regression tests.
export const isReferralSurveyText = text => /^Опрос MKW Music\nОткуда пользователь узнал о приложении: (TikTok|От друга|От разработчика|Другое)\.(?:\nДополнение: [\s\S]*)?$/.test(String(text||''));
export const circleDuration = seconds => Math.max(0.1,Math.min(60,Math.round((Number(seconds)||0)*10)/10));
export function validCircleParts(parts,expected){
  return Number.isInteger(Number(expected))&&Number(expected)>0&&Number(expected)<=40&&parts.length===Number(expected)&&parts.every((p,i)=>p.i===i&&typeof p.s==='string'&&p.s.length>0&&p.s.length%4===0);
}
export const shouldCloseDrawer = (dx,width,elapsed,cancel=false) => !cancel&&(dx>width*.28||(dx>55&&dx/Math.max(1,elapsed)>.55));
export const lyricWidgetProgress = value => value==null?-1:Math.max(0,Math.min(100,Math.round(value*10)*10));

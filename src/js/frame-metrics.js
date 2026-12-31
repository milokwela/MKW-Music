// Measure rAF delivery during visible scrolling. A hidden/suspended sample is invalid.
export function frameMetrics(ds,total) {
  if(!ds.length||!Number.isFinite(total)||total<500)return null;
  const values=ds.filter(d=>Number.isFinite(d)&&d>0);
  if(!values.length)return null;
  const sorted=values.slice().sort((a,b)=>a-b);
  const median=sorted[sorted.length>>1];
  // Use a lower percentile as the observed cadence; do not assume the display runs at max Hz.
  const base=Math.max(4,Math.min(16.67,sorted[Math.floor(sorted.length*.2)]));
  const lost=Math.min(1,values.reduce((sum,d)=>sum+(d>base*1.6?d-base:0),0)/total);
  return {median,lost,bad:values.length<8||median>24||lost>.22};
}

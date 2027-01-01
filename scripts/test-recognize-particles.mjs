import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeParticles,particleBudget,particleTarget} from '../src/js/recognize-particles.js';
test('particle budget respects MKW graphics and reduced motion',()=>{
  const counts=[0,1,2,3].map(q=>particleBudget(q).count);
  assert.deepEqual(counts,[180,340,580,780]);
  assert.equal(particleBudget(3,true).fps,0);
  assert.ok(particleBudget(1).dpr<=1.25);
});
test('idle constellation has bounded, distinct morphing positions',()=>{
  const points=makeParticles();
  assert.equal(points.length,780);
  assert.deepEqual(points,makeParticles());
  for(const t of [0,4.7,5.8,11.6,17.4,26]){
    for(const p of points){
      const o=particleTarget(p,t);
      assert.ok([o.x,o.y,o.z].every(Number.isFinite));
      assert.ok(Math.abs(o.x)<1.2&&Math.abs(o.y)<1.2);
    }
  }
  const moving=points.filter(p=>!p.ambient);
  const a=particleTarget(moving[40],1),b=particleTarget(moving[40],6);
  assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>.05);
});
test('every particle including background stars converges to the microphone',()=>{
  for(const p of makeParticles()){
    for(const mode of ['permission','listen','search']){
      const collapsed=particleTarget(p,5,mode,.56);
      assert.ok(Math.hypot(collapsed.x,collapsed.y)<.075);
      const halo=particleTarget(p,6,mode,1.3);
      assert.ok(Math.hypot(halo.x,halo.y)<.5);
    }
  }
});

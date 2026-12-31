import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImport,rankImport} from '../src/js/import-format.js';

test('CSV understands Exportify, quoted titles, Russian columns and tabs',()=>{
  assert.deepEqual(parseImport('Track Name,Artist Name(s)\n"Track, one","Artist, feat"').tracks,[{title:'Track, one',artist:'Artist, feat'}]);
  assert.deepEqual(parseImport('Исполнитель;Название\nТест;Песня').tracks,[{title:'Песня',artist:'Тест'}]);
  assert.deepEqual(parseImport('Title\tArtist\nSong\tArtist').tracks,[{title:'Song',artist:'Artist'}]);
});
test('supports title-first, Spotify JSON and M3U, deduplicates',()=>{
  assert.deepEqual(parseImport('Песня — Артист','title-first').tracks,[{title:'Песня',artist:'Артист'}]);
  assert.deepEqual(parseImport('[{"master_metadata_track_name":"Song","master_metadata_album_artist_name":"Artist"}]').tracks,[{title:'Song',artist:'Artist'}]);
  assert.equal(parseImport('#EXTM3U\n#EXTINF:120,A - B\nhttps://example.test/item\nA — B').tracks.length,1);
});
test('links and invalid JSON cannot be mistaken for track names',()=>{
  assert.equal(parseImport('https://open.spotify.com/playlist/xxx').issue,'link');
  assert.equal(parseImport('{not JSON}').issue,'json');
});
test('limit is visible rather than silently losing tracks',()=>{
  const res=parseImport(Array.from({length:301},(_,i)=>'Artist — Track '+i).join('\n'));
  assert.equal(res.total,301);assert.equal(res.tracks.length,300);
});
test('only high-confidence title and artist are auto-selected',()=>{
  const matches=rankImport({title:'Song',artist:'Artist'},[{id:'1',title:'Song',artist:'Artist'},{id:'2',title:'Song (Remix)',artist:'Different'}]);
  assert.equal(matches[0].track.id,'1');assert.equal(matches[0].safe,true);
  assert.equal(matches[1]?.safe??false,false);
});

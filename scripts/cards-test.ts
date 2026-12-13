/** Renders only a cover and an ending with custom colours, sizes and a picture. Usage: tsx scripts/cards-test.ts <media dir> <output dir> <picture> */
import { join } from 'node:path';
import { PREVIEW_QUALITY, newProject, renderProject } from '../src/engine/index.js';

const [media, out, picture] = process.argv.slice(2);
if (!media || !out) throw new Error('usage: cards-test <media dir> <output dir> [picture]');

const p = newProject('Card Test');
p.clips = [{ path: join(media, 'video_01.mp4'), text: '', position: 'bottom' }];
p.cover = { ...p.cover, title: 'My Big Colourful Title', subtitle: 'Summer 2026', bgColor: '#2E7D32', textColor: '#FFEB3B', titleSize: 96, subtitleSize: 48, durationSec: 3 };
p.ending = { ...p.ending, lines: ['The End', 'Thanks for watching', 'Created by Tester'], bgColor: '#4A148C', textColor: '#FFFFFF', fontSize: 64 };
const plain = structuredClone(p);
const pic = structuredClone(p);
if (picture) {
  pic.cover.bgImage = picture;
  pic.ending.bgImage = picture;
  pic.ending.textColor = '#FFFFFF';
}
for (const [name, project] of [['colours', plain], ['picture', pic]] as const) {
  await renderProject({ project, options: PREVIEW_QUALITY, outFile: join(out, `${name}.mp4`), onProgress: () => {} });
  console.log('rendered', name);
}

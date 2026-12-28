// Build gate: the hidden audio player must keep a constant videoId. A changing one makes
// react-youtube destroy and re-create the player, which crashed the site ("Something went wrong").
import { readFileSync } from 'node:fs';

const source = readFileSync(process.argv[2] ?? 'src/contexts/PlayerContext.tsx', 'utf8');
if (!/<YouTube\s+videoId=""/.test(source)) {
  console.error('check-player: <YouTube> in PlayerContext must stay videoId="" (load songs with loadVideoById).');
  process.exit(1);
}
console.log('check-player: ok');

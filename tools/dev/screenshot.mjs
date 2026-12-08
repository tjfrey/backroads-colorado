// Dev-only: drives the real Electron app (main + preload + renderer) and
// saves screenshots of key screens. Run via tools/dev/run-headless.sh.
// BACKROADS_OFFSCREEN makes the window render offscreen (no display server).
import { app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT = process.env.SHOT_DIR;
const steps = JSON.parse(process.env.SHOT_STEPS || '[]');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

process.env.BACKROADS_OFFSCREEN = '1';

app.on('browser-window-created', (_e, win) => {
  let frame = null;
  win.webContents.on('paint', (_ev, _dirty, image) => { frame = image; });
  win.webContents.setFrameRate(15);
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error' || e.level === 'warning') console.log(`[renderer ${e.level}] ${e.message}`);
  });
  win.webContents.once('did-finish-load', async () => {
    try {
      await sleep(Number(process.env.SHOT_WAIT || 6000));
      for (const step of steps) {
        if (step.js) {
          const r = await win.webContents.executeJavaScript(step.js, true);
          if (r !== undefined) console.log(`[step] ${step.name ?? ''} =>`, JSON.stringify(r).slice(0, 600));
        }
        await sleep(step.wait ?? 1500);
        if (step.shot) {
          win.webContents.invalidate();
          await sleep(300);
          await fs.writeFile(path.join(OUT, `${step.shot}.png`), frame.toPNG());
          console.log(`[shot] ${step.shot} ${JSON.stringify(frame.getSize())}`);
        }
      }
    } catch (err) {
      console.log('[screenshot error]', err.stack || err.message);
    }
    app.exit(0);
  });
});

await import('../../main/main.js');

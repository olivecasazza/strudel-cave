// Records the demo: Playwright drives the real adapter and panel in the Strudel web build in headless
// Chromium, the page's audio output is tapped, and ffmpeg joins picture and sound.
// Needs ffmpeg, and PLAYWRIGHT_CORE and PLAYWRIGHT_BROWSERS_PATH from one nixpkgs playwright-driver.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
if (process.env.PLAYWRIGHT_CORE === undefined) throw new Error('set PLAYWRIGHT_CORE to the playwright-driver path');
const { chromium } = await import(process.env.PLAYWRIGHT_CORE);

const port = process.env.DEMO_PORT ?? '4402';
const outDir = mkdtempSync(join(tmpdir(), 'strudel-cave-demo-'));
const output = process.env.DEMO_OUT ?? join(process.cwd(), 'strudel-cave-demo.mp4');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = spawn(process.execPath, [join(import.meta.dirname, 'server.mjs')], {
  env: { ...process.env, DEMO_PORT: port },
  stdio: ['ignore', 'pipe', 'inherit'],
});
process.on('exit', () => server.kill('SIGTERM'));
await new Promise((resolve, reject) => {
  server.stdout.on('data', (chunk) => String(chunk).includes('demo ready') && resolve());
  server.on('exit', (code) => reject(new Error(`demo server exited with ${code}`)));
});

// Runs before the page's scripts: copies everything wired to the speakers into a recorder.
function installAudioTap() {
  const state = { chunks: [], startedAt: 0, recorder: null };
  window.__tap = state;
  const connect = AudioNode.prototype.connect;
  const taps = new WeakMap();
  AudioNode.prototype.connect = function (destination, ...rest) {
    if (destination instanceof AudioDestinationNode) {
      let tap = taps.get(destination.context);
      if (tap === undefined) {
        tap = destination.context.createMediaStreamDestination();
        state.recorder = new MediaRecorder(tap.stream, { mimeType: 'audio/webm;codecs=opus' });
        state.recorder.ondataavailable = (event) => state.chunks.push(event.data);
        state.recorder.start(200);
        state.startedAt = Date.now();
        taps.set(destination.context, tap);
      }
      connect.call(this, tap);
    }
    return connect.call(this, destination, ...rest);
  };
}

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
});
await context.addInitScript(installAudioTap);
const page = await context.newPage();
// The video starts with the page; audio timestamps are measured against this.
const startedAt = Date.now();
page.on('pageerror', (error) => console.error('page error:', error.message));

const caption = (text) =>
  page.evaluate((value) => void (document.getElementById('caption').innerHTML = value === '' ? '' : `<span>${value}</span>`), text);
const run = (code) => page.evaluate((value) => window.demoRun(value), code);
const click = (name) => page.getByRole('button', { name, exact: true }).click();
const status = () => page.getByRole('status').textContent();

await page.goto(`http://127.0.0.1:${port}/`);
await caption('strudel-cave: procedural caves and ray-traced reverb for the Strudel REPL.');
await pause(4000);

await caption('Start audio. The page loads Strudel and the cave plugin.');
await click('Start audio');
await page.waitForFunction(() => window.ready === true, undefined, { timeout: 120_000 });

await caption('A dry pattern.');
await run('$: s("bd*2, ~ cp")');
await pause(5000);

await caption('cave() traces a generated cave once, so later sections reuse it without a trace gap.');
await run('globalThis.c7 = await cave({ seed: 7 })');
await pause(1500);

await caption('Vocal demo: spoken words from dirt-samples, one each cycle, through the cave.');
await run('globalThis.c = globalThis.c7\n$: s("speech").n("<0 1 2 3 4 5>").slow(8).cave(globalThis.c)');
await pause(14000);

await caption('Back to the drum pattern in cave 7.');
await run('$: s("bd*2, ~ cp").cave(await cave({ seed: 7 }))');
await pause(5000);
await caption('The same pattern in cave 7.');
await pause(8000);

await caption('c.edit() opens the cave: draw it while it plays.');
await pause(2000);

await caption('A counting voice through the carved cave.');
await run('globalThis.c = globalThis.c7\nglobalThis.c.edit()\n$: s("speakspell").n(run(12)).slow(8).cave(globalThis.c)');
await pause(16000);

await caption('Back to drums with the edited cave.');
await run('$: s("bd*2, ~ cp").cave(await cave({ seed: 7 }))');
await pause(5000);
await page.locator('canvas[aria-label^="Floor plan"]').waitFor();
await pause(2500);

const plan = page.locator('canvas[aria-label^="Floor plan"]');
await caption('Rays: sound spreading from the source S.');
await click('Rays');
await pause(6000);
await caption('Energy: loudness at 1 kHz, dark to white.');
await click('Energy');
await pause(6000);
await click('Energy');

const box = await plan.boundingBox();
const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
async function stroke(from, to, steps = 24) {
  await page.mouse.move(...at(...from));
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(...at(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps));
    await pause(30);
  }
  await page.mouse.up();
}

await caption('Drag to carve. The panel shows the new decay time and the pattern follows.');
await stroke([0.2, 0.5], [0.8, 0.5]);
await stroke([0.5, 0.25], [0.5, 0.75]);
await pause(7000);
console.log('after carving:', await status());

await caption('Clear: rock everywhere except a small gallery around S and R.');
await click('Clear');
await pause(7000);
console.log('after clear:', await status());

await caption('Reset undoes every edit.');
await click('Reset');
await pause(6000);

await caption('Randomize: another cave, another seed, another sound.');
await click('Randomize');
await pause(7000);
console.log('after randomize:', await status());

await caption('strudel-cave: github.com/olivecasazza/strudel-cave');
await pause(4000);

const audioDone = await page.evaluate(async () => {
  const { recorder, chunks, startedAt: tapStart } = window.__tap;
  if (recorder === null) return null;
  await new Promise((resolve) => {
    recorder.onstop = resolve;
    recorder.stop();
  });
  const bytes = new Uint8Array(await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(binary), startedAt: tapStart };
});
if (audioDone === null) throw new Error('no audio reached the speakers');

const videoPath = await page.video().path();
await context.close();
await browser.close();
server.kill('SIGTERM');

const audioPath = join(outDir, 'audio.webm');
writeFileSync(audioPath, Buffer.from(audioDone.base64, 'base64'));
const offset = ((audioDone.startedAt - startedAt) / 1000).toFixed(3);
mkdirSync(join(output, '..'), { recursive: true });
execFileSync(
  'ffmpeg',
  ['-y', '-loglevel', 'error', '-i', videoPath, '-itsoffset', offset, '-i', audioPath, '-map', '0:v', '-map', '1:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-shortest', output],
  { stdio: 'inherit' },
);
console.log(`wrote ${output} (audio offset ${offset}s)`);

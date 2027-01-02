// The microphone opens when the user dictates, not before: refreshSttEngine() (public/app.js) opened it for a minute
// at launch and each time the window came back, and the system showed a microphone in use by an app nobody was talking to.
// Run: node test/mic-on-demand.js
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const cut = (from, to) => {
  const a = app.indexOf(from);
  assert.ok(a >= 0, from + " not found in app.js");
  return app.slice(a, app.indexOf(to, a) + to.length);
};

// The page's own functions, with a microphone that counts how often it is opened and closed.
const page = (provider) => {
  const mic = { opened: 0, closed: 0 };
  const timers = [];
  const ctx = {
    mic, timers, listenMode: null, sttEngine: "chrome", sttFallback: false,
    document: { hidden: false }, whenVisible: (f) => f(), dictatingToApp: () => false, relayLevel() {}, encodeWav: () => null,
    setTimeout: (f, ms) => { if (ms < 1000) return setTimeout(f, 0); timers.push(f); return timers.length; },
    clearTimeout: (id) => { if (typeof id === "number" && id) timers[id - 1] = null; },
    URL: { createObjectURL: () => "blob:", revokeObjectURL() {} }, Blob: class {},
    fetch: async (url) => ({ ok: true, json: async () => (url === "/api/ai" ? { chains: { dictation: [{ provider, ready: true }] } } : { dictation: { engine: provider } }) }),
    navigator: { mediaDevices: { getUserMedia: async () => {
      mic.opened++;
      const track = { stop() { mic.closed++; } };
      return { active: true, getTracks: () => [track], getAudioTracks: () => [track] };
    } } },
    AudioContext: class {
      constructor() { this.state = "running"; this.sampleRate = 16000; this.audioWorklet = { addModule: async () => {} }; }
      createMediaStreamSource() { return { connect() {} }; }
      close() { return Promise.resolve(); }
    },
    AudioWorkletNode: class { constructor() { this.port = { postMessage() {} }; } },
  };
  vm.createContext(ctx);
  vm.runInContext(cut("async function refreshSttEngine() {", "\n}\n") + cut("const CLIP_RATE =", "\n") + cut("const CLIP_IDLE_MS =", "\n")
    + cut("const clipRec = {", "\n};\n") + "this.clipRec = clipRec;", ctx);
  return ctx;
};
const settled = () => new Promise((r) => setTimeout(r, 20));

(async () => {
  for (const provider of ["local", "gemini", "apple", "windows", "chrome"]) {
    const p = page(provider);
    await p.refreshSttEngine();   // at launch
    await p.refreshSttEngine();   // the window comes back
    await settled();
    assert.strictEqual(p.sttEngine, provider);
    assert.strictEqual(p.mic.opened, 0, provider + ": the microphone opened with nobody dictating");
  }

  // a dictation opens it, keeps it for the next one, and closes it after a while without use
  const p = page("local");
  await p.refreshSttEngine();
  await p.clipRec.start();
  assert.strictEqual(p.mic.opened, 1);
  await p.clipRec.stop();
  await p.clipRec.start();
  await p.clipRec.stop();
  assert.strictEqual(p.mic.opened, 1, "two dictations in a row share the microphone");
  assert.strictEqual(p.mic.closed, 0);
  p.timers.filter(Boolean).forEach((f) => f());
  assert.strictEqual(p.mic.closed, 1, "the microphone closes once idle");
  console.log("mic-on-demand: ok");
})().catch((e) => { console.error(e); process.exit(1); });

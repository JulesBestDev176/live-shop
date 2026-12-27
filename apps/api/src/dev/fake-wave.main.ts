import { FAKE_WAVE_KEY_PREFIX, FakeWave } from './fake-wave.js';

const port = await new FakeWave().start(4300);
console.log(
  `Fake Wave on http://localhost:${port}. Use a key starting with ${FAKE_WAVE_KEY_PREFIX}`,
);

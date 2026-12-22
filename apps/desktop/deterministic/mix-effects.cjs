// Web Audio shelf slope 1, peaking Q 1. State persists across PCM blocks.
function biquad(type, freq, db, rate) {
  const a = 10 ** (db / 40),
    w = (2 * Math.PI * freq) / rate,
    c = Math.cos(w),
    s = Math.sin(w),
    k = Math.sqrt(2 * a) * s;
  let num, den;
  if (type === 'peak') {
    num = [1 + (s * a) / 2, -2 * c, 1 - (s * a) / 2];
    den = [1 + s / (2 * a), -2 * c, 1 - s / (2 * a)];
  } else if (type === 'low') {
    num = [
      a * (a + 1 - (a - 1) * c + k),
      2 * a * (a - 1 - (a + 1) * c),
      a * (a + 1 - (a - 1) * c - k),
    ];
    den = [
      a + 1 + (a - 1) * c + k,
      -2 * (a - 1 + (a + 1) * c),
      a + 1 + (a - 1) * c - k,
    ];
  } else {
    num = [
      a * (a + 1 + (a - 1) * c + k),
      -2 * a * (a - 1 + (a + 1) * c),
      a * (a + 1 + (a - 1) * c - k),
    ];
    den = [
      a + 1 - (a - 1) * c + k,
      2 * (a - 1 - (a + 1) * c),
      a + 1 - (a - 1) * c - k,
    ];
  }
  const [b0, b1, b2] = num.map((v) => v / den[0]),
    a1 = den[1] / den[0],
    a2 = den[2] / den[0];
  const z1 = [0, 0],
    z2 = [0, 0];
  return (x, ch) => {
    const y = b0 * x + z1[ch];
    z1[ch] = b1 * x - a1 * y + z2[ch];
    z2[ch] = b2 * x - a2 * y;
    return y;
  };
}
function mixEffects(mix = {}, rate = 48000) {
  const filters = mix.eqEnabled
    ? [
        biquad('low', 200, mix.body, rate),
        biquad('peak', 3500, mix.clarity, rate),
        biquad('high', 6000, mix.deEss, rate),
      ]
    : [];
  const reduced = 10 ** (-12 / 20),
    threshold = 10 ** (-30 / 20),
    decay = Math.exp(-1 / (0.025 * rate));
  let envelope = 0,
    gain = 1;
  return (out, voice, music, master) => {
    for (let i = 0; i < out.length; i += 2) {
      for (let c = 0; c < 2; c++)
        for (const filter of filters) voice[i + c] = filter(voice[i + c], c);
      if (mix.ducking && mix.voiceTrackId !== mix.musicTrackId) {
        envelope = Math.max(
          Math.abs(voice[i]),
          Math.abs(voice[i + 1]),
          envelope * decay,
        );
        gain =
          envelope >= threshold
            ? Math.max(reduced, gain - (1 - reduced) / (0.035 * rate))
            : Math.min(1, gain + (1 - reduced) / (0.4 * rate));
      }
      for (let c = 0; c < 2; c++)
        out[i + c] = (out[i + c] + voice[i + c] + gain * music[i + c]) * master;
    }
  };
}
module.exports = { mixEffects };

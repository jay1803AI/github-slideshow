export const vertex = `#version 300 es
in vec2 aPosition;
out vec2 vScreen;
void main() {
  vScreen = vec2(aPosition.x * 0.5 + 0.5, 0.5 - aPosition.y * 0.5);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`

/**
 * Every visible pixel is read from the photo. Rings turn because each circular band samples
 * the photo at a rotated position about the true centre, so nothing is left behind or doubled.
 */
export const fragment = `#version 300 es
precision highp float;
in vec2 vScreen;
out vec4 color;
uniform sampler2D uPhoto;
uniform sampler2D uGlowMap;
uniform vec4 uView;       // left, top, width, height of the visible area, in photo pixels
uniform vec2 uSize;
uniform vec2 uCenter;
uniform vec3 uBackdrop;
uniform float uTime;
uniform float uEdges[7];
uniform float uAngles[7];
uniform float uSpectrum[8];
uniform vec4 uPanel;
uniform vec4 uStatus;
uniform vec4 uFocus;
uniform vec2 uParallax;
uniform float uCoreGain, uGlow, uRingGain, uPulse, uVoice, uMic, uSweep, uFocusGain, uFlicker, uDim, uGlitch, uBoot;

float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float inside(vec4 r, vec2 p, float soft) {
  vec2 a = smoothstep(r.xy - soft, r.xy + soft, p) * (1.0 - smoothstep(r.xy + r.zw - soft, r.xy + r.zw + soft, p));
  return a.x * a.y;
}
vec3 light(vec2 p) {
  vec2 uv = clamp(p / uSize, 0.0005, 0.9995);
  return texture(uPhoto, uv).rgb + texture(uGlowMap, uv).rgb * uGlow;
}
float spectrumAt(float turn) {
  float x = abs(fract(turn) * 2.0 - 1.0) * 7.0;
  int i = int(floor(x));
  return mix(uSpectrum[i], uSpectrum[min(i + 1, 7)], smoothstep(0.0, 1.0, fract(x)));
}
void main() {
  vec2 p = uView.xy + vScreen * uView.zw;
  float line = floor(p.y / 9.0);
  p.x += uGlitch * (hash(line + floor(uTime * 24.0)) - 0.5) * 46.0 * step(0.62, hash(line * 3.1 + floor(uTime * 17.0)));

  vec2 d = p - uCenter;
  float r = length(d);
  float reach = uEdges[6];
  // Depth: the core shifts most, the rings less, the background not at all.
  d -= uParallax * (1.0 - smoothstep(uEdges[0], reach * 1.25, r) * 0.55) * (1.0 - smoothstep(reach, reach * 1.35, r));
  r = length(d);

  vec3 c;
  float boot = uBoot * 6.0;
  if (r < reach + 6.0) {
    float turn = atan(d.y, d.x) / 6.2831853;
    float bars = spectrumAt(turn);
    vec3 sum = vec3(0.0);
    float inner = 0.0;
    for (int i = 0; i < 7; i++) {
      float outer = uEdges[i];
      float w = (i == 0 ? 1.0 : smoothstep(inner - 3.0, inner + 3.0, r)) * (1.0 - smoothstep(outer - 3.0, outer + 3.0, r));
      if (w > 0.0) {
        float s = sin(uAngles[i]), k = cos(uAngles[i]);
        vec2 q = vec2(k * d.x + s * d.y, -s * d.x + k * d.y);
        if (i == 0) q *= 1.0 - uPulse * 0.16 * (1.0 - smoothstep(uEdges[0] * 0.55, uEdges[0], r));
        vec3 v = light(uCenter + q);
        float gain = i == 0 ? uCoreGain * (1.0 + uPulse * 0.55) : uRingGain * (1.0 + uVoice * bars * 1.5 + uMic * (0.25 + 0.14 * float(i)));
        gain = mix(gain, 1.0, smoothstep(reach * 0.92, reach, r)); // meets the background without a visible rim
        v *= gain * smoothstep(0.0, 1.0, boot - float(i) * 0.42);
        sum += v * w;
      }
      inner = outer;
    }
    float edge = smoothstep(reach - 6.0, reach + 6.0, r);
    c = sum + light(p) * edge * smoothstep(0.0, 1.0, boot - 2.6);
  } else {
    c = light(p) * smoothstep(0.0, 1.0, boot - 2.6);
  }

  // Panels: scan lines, shimmer, flicker, and the thinking sweep, only where the photo has panels.
  float panel = inside(uPanel, p, 2.0);
  float status = inside(uStatus, p, 2.0);
  if (panel + status > 0.0) {
    float scan = 0.94 + 0.06 * sin(p.y * 2.1 - uTime * 5.0);
    float shimmer = 1.0 + 0.10 * sin(p.x * 0.045 + uTime * 1.7) * sin(p.y * 0.11 - uTime * 0.9);
    float travel = fract(uTime * 0.55);
    float sx = mix(uPanel.x - 60.0, uPanel.x + uPanel.z + 60.0, travel);
    float band = panel * exp(-pow((p.x - sx + (p.y - uPanel.y) * 0.25) / 26.0, 2.0));
    c *= mix(1.0, scan * shimmer * (1.0 - uFlicker), panel);
    c *= smoothstep(0.0, 1.0, boot - 3.6 * panel - 4.4 * status);
    c += (c * 1.8 + texture(uGlowMap, p / uSize).rgb) * band * uSweep;
  }
  c *= 1.0 + uFocusGain * inside(uFocus, p, 8.0) * (1.1 + 0.25 * sin(uTime * 6.0));

  // Leftover screen space continues the photo's edge into its background colour.
  vec2 over = max(max(-p, p - uSize), 0.0);
  c = mix(c, uBackdrop * smoothstep(0.0, 1.0, boot - 2.6), smoothstep(0.0, 140.0, length(over)));
  color = vec4(c * uDim, 1.0);
}`

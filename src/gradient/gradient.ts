import dotsFrag from "./dots.frag?raw";
import blurFrag from "./blur.frag?raw";
import compositeFrag from "./composite.frag?raw";

/** Knobs worth playing with. */
const SETTINGS = {
  bloom: 1, // 0 = off, 1 = as designed, 1.6 = heavy
  speed: 0.32, // how fast the bands flow
  cell: { wide: 7, narrow: 5 }, // dot spacing in CSS px
  lens: { wide: 190, narrow: 120 }, // reach of the pointer glow in CSS px
  introSeconds: 1.5, // the beam that switches the picture on
  wideFrom: 800, // matches the 800px breakpoint in the CSS
};

const VERTEX = "attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }";

type Program = {
  program: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
};
type Target = { texture: WebGLTexture; buffer: WebGLFramebuffer; w: number; h: number };

/** Reads a hex color token such as --ink as three 0..1 numbers. */
function token(name: string): number[] {
  const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const digits = hex.replace("#", "");
  const full = digits.length === 3 ? digits.replace(/./g, "$&$&") : digits;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
}

/**
 * Draws the gradient into `canvas` and returns a function that stops it.
 * The light stays below `text`. Throws if WebGL is missing, so the caller can fall back to CSS.
 */
export function startGradient(
  host: HTMLElement,
  canvas: HTMLCanvasElement,
  text: HTMLElement,
  onLost: () => void,
): () => void {
  const context = canvas.getContext("webgl", { alpha: false, antialias: false });
  if (!context) throw new Error("WebGL is not available");
  const gl = context;

  const abort = new AbortController();
  const on = { signal: abort.signal };
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const BG = token("--bg");
  const INK = token("--ink");
  const BLUE = token("--blue");

  function createProgram(fragment: string): Program {
    const program = gl.createProgram()!;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader) ?? "Shader failed to compile");
      }
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      u(name) {
        if (!cache.has(name)) cache.set(name, gl.getUniformLocation(program, name));
        return cache.get(name)!;
      },
    };
  }

  function createTarget(width: number, height: number): Target {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const buffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, w, h };
  }

  const dots = createProgram(dotsFrag);
  const blur = createProgram(blurFrag);
  const composite = createProgram(compositeFrag);

  // One triangle that covers the whole canvas
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  let ratio = 1;
  let visible = true;
  let frame = 0;
  let last = 0;
  let time = 0;
  let intro = calm.matches ? 1 : 0;
  let nextTap = 0;
  let leaveTimer = 0;
  let targets: Target[] = [];
  let fade = [0, 1];
  let unit = 1;
  let cell = 1;
  let lens = 1;
  const pointer = { x: 0, y: 0, toX: 0, toY: 0, on: 0, toOn: 0 };
  const taps = [0, 1, 2].map(() => ({ x: 0, y: 0, age: -1 }));

  function resize() {
    const W = host.clientWidth;
    const H = host.clientHeight;
    if (!W || !H) return;
    const wide = W >= SETTINGS.wideFrom;
    const size = wide ? "wide" : "narrow";
    ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);

    for (const t of targets) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.buffer);
    }
    // Full size, then two sizes of blur that look the same on any pixel density
    targets = [
      createTarget(canvas.width, canvas.height),
      createTarget(W / 3, H / 3),
      createTarget(W / 3, H / 3),
      createTarget(W / 12, H / 12),
      createTarget(W / 12, H / 12),
    ];

    const box = host.getBoundingClientRect();
    const words = text.getBoundingClientRect();
    const below = words.bottom - box.top;
    fade = [(below - 10) * ratio, (below + (H - below) * 0.4) * ratio];
    // Size of the bands: smaller spreads the light across, larger is calmer
    unit = (wide ? Math.max(235, H * 0.28) : 235) * ratio;
    cell = Math.round(SETTINGS.cell[size] * ratio);
    lens = SETTINGS.lens[size] * ratio;
    wake();
  }

  function bind(slot: number, texture: WebGLTexture) {
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  function blurPass(from: Target, to: Target, dx: number, dy: number) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.buffer);
    gl.viewport(0, 0, to.w, to.h);
    bind(0, from.texture);
    gl.uniform2f(blur.u("uSize"), to.w, to.h);
    gl.uniform2f(blur.u("uDir"), dx / to.w, dy / to.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function draw(now: number) {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const still = calm.matches;
    const ease = (a: number, b: number, rate: number) =>
      still ? b : a + (b - a) * (1 - Math.exp(-dt * rate));

    if (!still) time += dt;
    intro = still ? 1 : Math.min(1, intro + dt / SETTINGS.introSeconds);
    pointer.x = ease(pointer.x, pointer.toX, 9);
    pointer.y = ease(pointer.y, pointer.toY, 9);
    pointer.on = ease(pointer.on, pointer.toOn, pointer.toOn ? 6 : 2.5);
    for (const tap of taps) {
      if (tap.age >= 0 && (tap.age += dt) > 4) tap.age = -1;
    }

    const [full, nearA, near, farA, far] = targets;

    // 1. The dots
    let u = dots.u;
    gl.useProgram(dots.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, full.buffer);
    gl.viewport(0, 0, full.w, full.h);
    gl.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl.uniform2fv(u("uFade"), fade);
    gl.uniform1f(u("uUnit"), unit);
    gl.uniform1f(u("uCell"), cell);
    gl.uniform1f(u("uLens"), lens);
    gl.uniform1f(u("uTime"), time);
    gl.uniform1f(u("uSpeed"), SETTINGS.speed);
    gl.uniform1f(u("uIn"), intro);
    gl.uniform3f(u("uPtr"), pointer.x * ratio, pointer.y * ratio, pointer.on);
    gl.uniform3fv(
      u("uTap"),
      taps.flatMap((t) => [t.x * ratio, t.y * ratio, t.age]),
    );
    gl.uniform3fv(u("uInk"), INK);
    gl.uniform3fv(u("uBlue"), BLUE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. A tight halo, then a wide haze
    gl.useProgram(blur.program);
    gl.uniform1i(blur.u("uTex"), 0);
    blurPass(full, nearA, 1, 0);
    blurPass(nearA, near, 0, 1);
    blurPass(near, farA, 1, 0);
    blurPass(farA, far, 0, 1);

    // 3. Everything together, onto the page
    u = composite.u;
    gl.useProgram(composite.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    bind(0, full.texture);
    bind(1, near.texture);
    bind(2, far.texture);
    gl.uniform1i(u("uTex"), 0);
    gl.uniform1i(u("uNear"), 1);
    gl.uniform1i(u("uFar"), 2);
    gl.uniform2f(u("uRes"), canvas.width, canvas.height);
    gl.uniform1f(u("uPx"), ratio);
    gl.uniform1f(u("uBloom"), SETTINGS.bloom);
    gl.uniform3fv(u("uBg"), BG);
    gl.uniform3fv(u("uBlue"), BLUE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (!still) wake();
  }

  /** Draws only while the gradient is on screen and the tab is visible. */
  function wake() {
    if (!frame && visible && targets.length && !document.hidden && !abort.signal.aborted) {
      frame = requestAnimationFrame(draw);
    }
  }

  function follow(e: PointerEvent) {
    clearTimeout(leaveTimer);
    const box = canvas.getBoundingClientRect();
    pointer.toX = e.clientX - box.left;
    pointer.toY = e.clientY - box.top;
    if (pointer.on < 0.02) {
      pointer.x = pointer.toX;
      pointer.y = pointer.toY;
    }
    pointer.toOn = 1;
    wake();
  }

  function leaveAfter(ms: number) {
    clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => {
      pointer.toOn = 0;
      wake();
    }, ms);
  }

  canvas.addEventListener("pointermove", follow, on);
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      follow(e);
      if (!calm.matches) taps[nextTap++ % 3] = { x: pointer.toX, y: pointer.toY, age: 0 };
    },
    on,
  );
  canvas.addEventListener("pointerup", (e) => e.pointerType !== "mouse" && leaveAfter(500), on);
  canvas.addEventListener("pointercancel", () => leaveAfter(200), on);
  canvas.addEventListener("pointerleave", (e) => leaveAfter(e.pointerType === "mouse" ? 0 : 500), on);
  canvas.addEventListener("webglcontextlost", () => !abort.signal.aborted && onLost(), on);
  calm.addEventListener("change", wake, on);
  document.addEventListener("visibilitychange", wake, on);

  const seen = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    wake();
  });
  seen.observe(host);
  const sized = new ResizeObserver(resize);
  sized.observe(host);
  sized.observe(text);

  return () => {
    abort.abort();
    cancelAnimationFrame(frame);
    clearTimeout(leaveTimer);
    seen.disconnect();
    sized.disconnect();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
}

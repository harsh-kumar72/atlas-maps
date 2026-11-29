/**
 * Interactive 360° Equirectangular Sphere + Planar Street Photo Viewer.
 * Pure WebGL 1.0 rectilinear spherical projection (zero external dependencies)
 * with graceful 2D Canvas pan/zoom fallback for standard photos or software GPUs.
 */

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
varying vec2 vNdc;
uniform sampler2D uTex;
uniform float uYaw;
uniform float uPitch;
uniform float uTanHalfFov;
uniform float uAspect;

const float PI = 3.14159265359;

void main() {
  vec3 dir = normalize(vec3(
    vNdc.x * uAspect * uTanHalfFov,
    vNdc.y * uTanHalfFov,
    -1.0
  ));

  float cp = cos(uPitch);
  float sp = sin(uPitch);
  vec3 dirPitch = vec3(
    dir.x,
    dir.y * cp - dir.z * sp,
    dir.y * sp + dir.z * cp
  );

  float cy = cos(uYaw);
  float sy = sin(uYaw);
  vec3 world = normalize(vec3(
    dirPitch.x * cy - dirPitch.z * sy,
    dirPitch.y,
    dirPitch.x * sy + dirPitch.z * cy
  ));

  float u = fract(atan(world.x, -world.z) / (2.0 * PI) + 0.5);
  float v = clamp(0.5 - asin(clamp(world.y, -0.9999, 0.9999)) / PI, 0.001, 0.999);
  gl_FragColor = texture2D(uTex, vec2(u, v));
}
`;

export function compassLabel(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const norm = ((Number(deg) || 0) % 360 + 360) % 360;
  return `${Math.round(norm)}° ${dirs[Math.round(norm / 45) % 8]}`;
}

export class Panorama360Viewer {
  constructor(containerEl, callbacks = {}) {
    this.container = containerEl;
    this.callbacks = callbacks;
    this.is360 = false;
    this.baseAzimuth = 0;
    this.yawDeg = 0;
    this.pitchDeg = 0;
    this.fovDeg = 76;
    this.zoomFactor = 1;
    this.panX = 0;
    this.panY = 0;
    this.autoRotate = false;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.rafId = null;
    this.lastTick = 0;
    this.loadSeq = 0;
    this.destroyed = false;

    this.gl = null;
    this.program = null;
    this.texture = null;
    this.posBuffer = null;
    this.posLoc = -1;
    this.uniforms = null;
    this.webglActive = false;
    this.canvas = null;
    this.imgEl = null;
    this.loadingEl = null;
    this.currentImage = null;
    this._viewW = 0;
    this._viewH = 0;
    this._renderRaf = null;
    this._lastHudKey = "";

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onWheel = this._handleWheel.bind(this);
    this._onResize = () => {
      this._measureContainer();
      this._scheduleRender();
    };

    this._buildDom();
  }

  _buildDom() {
    this.container.innerHTML = "";
    this.canvas = document.createElement("canvas");
    this.canvas.className = "pano-canvas";
    this.container.appendChild(this.canvas);

    this.imgEl = document.createElement("img");
    this.imgEl.className = "pano-fallback-img hidden";
    this.imgEl.alt = "Street-level photograph";
    this.container.appendChild(this.imgEl);

    this.loadingEl = document.createElement("div");
    this.loadingEl.className = "pano-loading hidden";
    this.loadingEl.textContent = "Loading 360° view…";
    this.container.appendChild(this.loadingEl);

    this.container.addEventListener("pointerdown", this._onPointerDown);
    window.addEventListener("pointermove", this._onPointerMove);
    window.addEventListener("pointerup", this._onPointerUp);
    window.addEventListener("pointercancel", this._onPointerUp);
    this.container.addEventListener("wheel", this._onWheel, { passive: false });
    window.addEventListener("resize", this._onResize);

    this._measureContainer();
    this._initWebGL();
  }

  _measureContainer() {
    const rect = this.container.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this._viewW = Math.max(2, Math.floor(rect.width * dpr));
    this._viewH = Math.max(2, Math.floor(rect.height * dpr));
  }

  _scheduleRender() {
    if (this.destroyed || this._renderRaf) return;
    this._renderRaf = requestAnimationFrame(() => {
      this._renderRaf = null;
      this._render();
    });
  }

  _initWebGL() {
    const gl =
      this.canvas.getContext("webgl", { antialias: true, preserveDrawingBuffer: true }) ||
      this.canvas.getContext("experimental-webgl", { preserveDrawingBuffer: true });
    if (!gl) return;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const loc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.gl = gl;
    this.program = prog;
    this.texture = tex;
    this.posBuffer = buf;
    this.posLoc = loc;
    this.uniforms = {
      uTex: gl.getUniformLocation(prog, "uTex"),
      uYaw: gl.getUniformLocation(prog, "uYaw"),
      uPitch: gl.getUniformLocation(prog, "uPitch"),
      uTanHalfFov: gl.getUniformLocation(prog, "uTanHalfFov"),
      uAspect: gl.getUniformLocation(prog, "uAspect"),
    };
  }

  _uploadTexture(img) {
    if (!this.gl || !this.texture) return false;
    const gl = this.gl;
    try {
      const gpuMax = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
      const maxDim = Math.min(gpuMax, 4096);
      let source = img;
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      if (natW > maxDim || natH > maxDim) {
        const scale = Math.min(maxDim / natW, maxDim / natH);
        const off = document.createElement("canvas");
        off.width = Math.max(2, Math.round(natW * scale));
        off.height = Math.max(2, Math.round(natH * scale));
        off.getContext("2d").drawImage(img, 0, 0, off.width, off.height);
        source = off;
      }
      gl.getError();
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      return gl.getError() === gl.NO_ERROR;
    } catch {
      return false;
    }
  }

  loadScene(scene) {
    if (this.destroyed || !scene) return;
    const seq = ++this.loadSeq;
    this.is360 = Boolean(scene.is360);
    this.baseAzimuth = Number.isFinite(Number(scene.azimuth)) ? Number(scene.azimuth) : 0;
    this.yawDeg = 0;
    this.pitchDeg = 0;
    this.fovDeg = 76;
    this.zoomFactor = 1;
    this.panX = 0;
    this.panY = 0;
    this.currentImage = null;
    this.setAutoRotate(this.is360);
    this._emitHud();

    const loadImg = (url, useCors) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        if (useCors) img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Failed to load street imagery"));
        img.src = url;
      });

    const primaryUrl = scene.url || scene.fullUrl;
    this.loadingEl?.classList.remove("hidden");
    loadImg(primaryUrl, true)
      .catch(() => loadImg(primaryUrl, false))
      .then((img) => {
        if (this.destroyed || seq !== this.loadSeq) return;
        this.loadingEl?.classList.add("hidden");
        this.currentImage = img;
        if (!this.is360 && img.naturalWidth >= img.naturalHeight * 1.92 && /panoram|360|equirectangular/i.test(scene.caption || "")) {
          this.is360 = true;
        }
        const canWebGL = this.is360 && this.gl && this._uploadTexture(img);
        this.webglActive = Boolean(canWebGL);
        if (this.webglActive) {
          this.canvas.classList.remove("hidden");
          this.imgEl.classList.add("hidden");
        } else {
          this.canvas.classList.add("hidden");
          this.imgEl.classList.remove("hidden");
          this.imgEl.src = img.src;
        }
        this.callbacks.onLoaded?.({ is360: this.is360, webgl: this.webglActive });
        this._emitHud();
        this._render();

        if (scene.fullUrl && scene.fullUrl !== primaryUrl && this.is360 && this.webglActive) {
          loadImg(scene.fullUrl, true)
            .then((hdImg) => {
              if (this.destroyed || seq !== this.loadSeq) return;
              if (this._uploadTexture(hdImg)) {
                this.currentImage = hdImg;
                this._render();
              }
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (this.destroyed || seq !== this.loadSeq) return;
        this.loadingEl?.classList.add("hidden");
        this.callbacks.onError?.(err);
      });
  }

  _handlePointerDown(e) {
    if (e.target.closest("button")) return;
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (this.autoRotate) this.setAutoRotate(false);
    this.container.classList.add("grabbing");
  }

  _handlePointerMove(e) {
    if (!this.dragging || this.destroyed) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;

    if (this.is360 && this.webglActive) {
      const sens = (this.fovDeg / 76) * 0.24;
      this.yawDeg = (this.yawDeg - dx * sens + 360) % 360;
      this.pitchDeg = Math.max(-82, Math.min(82, this.pitchDeg + dy * sens));
      this._emitHud();
      this._scheduleRender();
    } else {
      this.panX = Math.max(-280, Math.min(280, this.panX + dx));
      this.panY = Math.max(-220, Math.min(220, this.panY + dy));
      this._scheduleRender();
    }
  }

  _handlePointerUp() {
    this.dragging = false;
    this.container.classList.remove("grabbing");
  }

  _handleWheel(e) {
    e.preventDefault();
    this.zoomBy(e.deltaY > 0 ? 6 : -6);
  }

  stepYaw(deltaDeg) {
    if (!this.is360) return;
    this.yawDeg = (this.yawDeg + deltaDeg + 360) % 360;
    this._emitHud();
    this._render();
  }

  zoomBy(deltaFov) {
    if (this.is360 && this.webglActive) {
      this.fovDeg = Math.max(32, Math.min(104, this.fovDeg + deltaFov));
    } else {
      const step = deltaFov < 0 ? 0.22 : -0.22;
      this.zoomFactor = Math.max(1, Math.min(3.5, this.zoomFactor + step));
      if (this.zoomFactor <= 1.01) {
        this.panX = 0;
        this.panY = 0;
      }
    }
    this._emitHud();
    this._render();
  }

  resetView() {
    this.yawDeg = 0;
    this.pitchDeg = 0;
    this.fovDeg = 76;
    this.zoomFactor = 1;
    this.panX = 0;
    this.panY = 0;
    this._emitHud();
    this._render();
  }

  setAutoRotate(enabled) {
    this.autoRotate = Boolean(enabled) && this.is360;
    this.callbacks.onAutoRotateChange?.(this.autoRotate);
    if (this.autoRotate && !this.rafId) {
      this.lastTick = performance.now();
      const loop = (now) => {
        if (this.destroyed || !this.autoRotate) {
          this.rafId = null;
          return;
        }
        const dt = Math.min(0.08, (now - this.lastTick) / 1000);
        this.lastTick = now;
        if (!this.dragging) {
          this.yawDeg = (this.yawDeg + dt * 11) % 360;
          this._emitHud();
          this._render();
        }
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    } else if (!this.autoRotate && this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _emitHud() {
    const heading = (this.baseAzimuth + this.yawDeg + 360) % 360;
    const headingText = this.is360 ? compassLabel(heading) : "Geotagged View";
    const fovRound = Math.round(this.fovDeg);
    const zoomNum = Number(this.zoomFactor.toFixed(2));
    const key = `${this.is360}|${headingText}|${fovRound}|${zoomNum}`;
    if (key === this._lastHudKey) return;
    this._lastHudKey = key;
    this.callbacks.onHudUpdate?.({
      is360: this.is360,
      headingDeg: heading,
      headingText,
      fovDeg: fovRound,
      zoomFactor: zoomNum,
    });
  }

  _render() {
    if (this.destroyed) return;
    if (!this._viewW || !this._viewH) {
      this._measureContainer();
    }
    const w = this._viewW;
    const h = this._viewH;

    if (!this.is360 || !this.webglActive) {
      this.imgEl.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoomFactor})`;
      return;
    }

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    if (this.gl && this.program && this.currentImage && this.uniforms) {
      const gl = this.gl;
      gl.viewport(0, 0, w, h);
      gl.useProgram(this.program);
      if (this.posBuffer && this.posLoc >= 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
        gl.enableVertexAttribArray(this.posLoc);
        gl.vertexAttribPointer(this.posLoc, 2, gl.FLOAT, false, 0, 0);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.uniform1i(this.uniforms.uTex, 0);
      gl.uniform1f(this.uniforms.uYaw, (this.yawDeg * Math.PI) / 180);
      gl.uniform1f(this.uniforms.uPitch, (this.pitchDeg * Math.PI) / 180);
      gl.uniform1f(this.uniforms.uTanHalfFov, Math.tan(((this.fovDeg * 0.5) * Math.PI) / 180));
      gl.uniform1f(this.uniforms.uAspect, w / Math.max(1, h));
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  destroy() {
    this.destroyed = true;
    this.setAutoRotate(false);
    if (this._renderRaf) {
      cancelAnimationFrame(this._renderRaf);
      this._renderRaf = null;
    }
    this.container.removeEventListener("pointerdown", this._onPointerDown);
    window.removeEventListener("pointermove", this._onPointerMove);
    window.removeEventListener("pointerup", this._onPointerUp);
    window.removeEventListener("pointercancel", this._onPointerUp);
    this.container.removeEventListener("wheel", this._onWheel);
    window.removeEventListener("resize", this._onResize);
    if (this.gl && this.texture) {
      this.gl.deleteTexture(this.texture);
    }
  }
}
